/**
 * Recipient side of messages between sessions: queues a message another session's agent (or a
 * person) sent into this session's prompt queue, so the agent here receives it as its next input.
 *
 * The router has already authenticated the sender, checked access, and cleaned the body. This
 * side owns what needs the recipient's own storage:
 *
 * - Deduplication: each message is queued under `sessionMessageRequestId(sender, id)`, which the
 *   message queue already deduplicates on, so a retried send finds the message queued the first
 *   time.
 * - The loop guard: an agent may deliver at most `MAX_SESSION_MESSAGES_PER_PAIR` messages here
 *   per `SESSION_MESSAGE_LOOP_WINDOW_MS`. The count is read off the messages already queued here,
 *   so it costs no writes of its own. A person's messages do not count.
 */
import {
  MAX_SESSION_MESSAGES_PER_PAIR,
  SESSION_MESSAGE_ERROR_CODES,
  SESSION_MESSAGE_LOOP_WINDOW_MS,
  sessionMessageIdSchema,
  sessionMessageRequestId,
  sessionMessageSenderSchema,
  type SessionMessageDelivery,
  type SessionMessageOrigin,
  type SessionMessageSender,
} from "@open-inspect/shared/types/session-messages";
import { z } from "zod";
import type { Logger } from "../logger";
import {
  BudgetExhaustedError,
  LocalSessionPromptRefusedError,
  PromptQueueFullError,
  PromptRequestConflictError,
  SandboxPromptBlockedError,
  SessionNotPromptableError,
  type SessionMessageQueue,
} from "./message-queue";
import type { MessageRepository } from "./message-repository";

/** Body of the recipient's internal session-message route; the router builds it. */
export const sessionMessageDeliveryRequestSchema = z.object({
  messageId: sessionMessageIdSchema,
  /** Already cleaned and size-checked by the router. */
  content: z.string().min(1),
  sender: sessionMessageSenderSchema,
  urgent: z.boolean().optional(),
});
export type SessionMessageDeliveryRequest = z.infer<typeof sessionMessageDeliveryRequestSchema>;

/** The recipient's answer to a delivered message. */
export interface SessionMessageDeliveryResult {
  messageId: string;
  delivery: SessionMessageDelivery;
  deduplicated: boolean;
}

/** The text the recipient's agent receives for a message. */
export function formatSessionMessage(input: {
  sender: SessionMessageSender;
  content: string;
  urgent?: boolean;
}): string {
  const { sender, content } = input;
  const lines: string[] = [];
  if (sender.kind === "session") {
    const title = sender.title?.trim() || "Untitled session";
    lines.push(
      `[Message from another session] "${title}" (session id: ${sender.sessionId}) sent you this` +
        `${input.urgent ? " urgent" : ""} message.`,
      `To reply, call send-message with sessionId "${sender.sessionId}".`
    );
  } else {
    lines.push(
      "[Message from a person] Someone with access to this session sent you this message from " +
        "outside its chat. You cannot reply with send-message; answer in your normal response."
    );
  }
  lines.push("", content, "");
  lines.push(
    sender.kind === "session"
      ? "[End of message. A reply is optional: the sender is not waiting for one and has carried " +
          "on with its own work. It was delivered automatically; no one typed it here.]"
      : "[End of message.]"
  );
  return lines.join("\n");
}

export class SessionMessageInbox {
  constructor(
    private readonly deps: {
      messageQueue: Pick<SessionMessageQueue, "enqueueSessionMessage">;
      messageRepository: Pick<
        MessageRepository,
        "countSessionMessagesFrom" | "getMessageByClientRequestId"
      >;
      log: Logger;
      nowMs?: () => number;
    }
  ) {}

  async receive(request: Request): Promise<Response> {
    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      return invalid("Invalid session message body");
    }
    const parsed = sessionMessageDeliveryRequestSchema.safeParse(raw);
    if (!parsed.success) {
      return invalid(parsed.error.issues[0]?.message ?? "Invalid session message body");
    }
    const outcome = await this.deliver(parsed.data);
    this.deps.log.info("session_message.receive", {
      event: "session_message.receive",
      sender_kind: parsed.data.sender.kind,
      ...(parsed.data.sender.kind === "session"
        ? { sender_session_id: parsed.data.sender.sessionId }
        : {}),
      outcome: outcome.ok
        ? outcome.result.deduplicated
          ? "duplicate"
          : outcome.result.delivery
        : outcome.code,
      ...(outcome.ok ? { message_id: outcome.result.messageId } : {}),
    });
    return outcome.ok
      ? Response.json(outcome.result)
      : Response.json({ error: outcome.error, code: outcome.code }, { status: outcome.status });
  }

  private async deliver(
    data: SessionMessageDeliveryRequest
  ): Promise<
    | { ok: true; result: SessionMessageDeliveryResult }
    | { ok: false; status: number; code: string; error: string }
  > {
    const { sender } = data;
    const clientRequestId = sessionMessageRequestId(sender, data.messageId);

    // A retry of a message already here is answered before the loop guard: it is not a new hop.
    const existing = this.deps.messageRepository.getMessageByClientRequestId(clientRequestId);
    if (!existing && sender.kind === "session") {
      const since = (this.deps.nowMs ?? Date.now)() - SESSION_MESSAGE_LOOP_WINDOW_MS;
      const recent = this.deps.messageRepository.countSessionMessagesFrom(sender.sessionId, since);
      if (recent >= MAX_SESSION_MESSAGES_PER_PAIR) {
        return {
          ok: false,
          status: 429,
          code: SESSION_MESSAGE_ERROR_CODES.loopLimit,
          error:
            `Session ${sender.sessionId} has already sent this session ` +
            `${MAX_SESSION_MESSAGES_PER_PAIR} messages in the last hour, the most allowed. Stop ` +
            "messaging it, finish your own work, and ask the person if more back-and-forth is needed.",
        };
      }
    }

    const origin: SessionMessageOrigin = {
      kind: "session_message",
      messageId: data.messageId,
      sender,
      ...(data.urgent ? { urgent: true } : {}),
    };
    try {
      const enqueued = await this.deps.messageQueue.enqueueSessionMessage({
        content: formatSessionMessage({ sender, content: data.content, urgent: data.urgent }),
        origin,
        clientRequestId,
        person:
          sender.kind === "person"
            ? { userId: sender.userId, canonicalUserId: sender.userId }
            : null,
      });
      return {
        ok: true,
        result: {
          messageId: enqueued.messageId,
          // Nothing ahead of it: the message is the turn running now (or already finished).
          delivery: enqueued.position === null || enqueued.position <= 1 ? "started" : "queued",
          deduplicated: enqueued.deduplicated,
        },
      };
    } catch (error) {
      if (error instanceof PromptRequestConflictError) {
        return {
          ok: false,
          status: 409,
          code: SESSION_MESSAGE_ERROR_CODES.invalid,
          error: "This messageId was already used for a different message; use a new one.",
        };
      }
      if (error instanceof SessionNotPromptableError) {
        return {
          ok: false,
          status: 409,
          code: SESSION_MESSAGE_ERROR_CODES.recipientClosed,
          error: `The recipient session is ${error.sessionStatus} and takes no more messages.`,
        };
      }
      if (
        error instanceof SandboxPromptBlockedError ||
        error instanceof LocalSessionPromptRefusedError ||
        error instanceof BudgetExhaustedError
      ) {
        return {
          ok: false,
          status: 409,
          code: SESSION_MESSAGE_ERROR_CODES.recipientUnavailable,
          error: `The recipient session cannot take messages right now: ${error.message}`,
        };
      }
      if (error instanceof PromptQueueFullError) {
        return {
          ok: false,
          status: 429,
          code: SESSION_MESSAGE_ERROR_CODES.recipientUnavailable,
          error: `The recipient session's queue is full: ${error.message}. Try again later.`,
        };
      }
      throw error;
    }
  }
}

function invalid(message: string): Response {
  return Response.json(
    { error: message, code: SESSION_MESSAGE_ERROR_CODES.invalid },
    { status: 400 }
  );
}
