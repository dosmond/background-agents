/**
 * Messages between sessions: one session's agent (or a person, through the API) sends a short
 * text to another ongoing session, and it is queued into that session's prompt queue the way an
 * owned child's result is. It waits while the recipient is mid-turn and starts a turn when it is
 * idle.
 *
 * The sender is always the authenticated caller: a sandbox token names its own session, and a
 * person's token names the person. Nothing in a request body says who sent it.
 */
import { z } from "zod";

/** The most a message body may hold, in UTF-8 bytes, after control characters are removed. */
export const MAX_SESSION_MESSAGE_BYTES = 16 * 1024;

/**
 * How many messages one session's agent may deliver automatically to one other session within
 * `SESSION_MESSAGE_LOOP_WINDOW_MS`. Counted per sender and recipient, in the recipient. Messages
 * a person sends do not count.
 */
export const MAX_SESSION_MESSAGES_PER_PAIR = 10;
export const SESSION_MESSAGE_LOOP_WINDOW_MS = 60 * 60 * 1000;

/** The longest sender title a message header quotes. */
export const MAX_SESSION_MESSAGE_SENDER_TITLE_CHARS = 120;

/** Error codes a refused send answers with, so tools can explain each one. */
export const SESSION_MESSAGE_ERROR_CODES = {
  selfSend: "session_message_self",
  invalid: "session_message_invalid",
  tooLarge: "session_message_too_large",
  empty: "session_message_empty",
  recipientClosed: "session_message_recipient_closed",
  ownedChildToParent: "session_message_owned_child_to_parent",
  messagesOff: "session_messages_off",
  loopLimit: "session_message_loop_limit",
  recipientUnavailable: "session_message_recipient_unavailable",
} as const;

/** Who sent a message: another session's agent, or a person. */
export const sessionMessageSenderSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("session"),
    sessionId: z.string().min(1),
    title: z.string().nullable(),
  }),
  z.object({
    kind: z.literal("person"),
    userId: z.string().min(1),
  }),
]);
export type SessionMessageSender = z.infer<typeof sessionMessageSenderSchema>;

/**
 * What a `session_message` message is about, kept beside its text so clients render it as a
 * message from another session rather than as a prompt someone typed into this one.
 */
export const sessionMessageOriginSchema = z.object({
  kind: z.literal("session_message"),
  /** The sender's id for this message; one delivery per sender and id. */
  messageId: z.string().min(1),
  sender: sessionMessageSenderSchema,
  /** Sent with `urgent` by an owned child to its own parent. */
  urgent: z.boolean().optional(),
});
export type SessionMessageOrigin = z.infer<typeof sessionMessageOriginSchema>;

/** A message id a caller may choose: short and free of separators. */
export const sessionMessageIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/, "messageId may hold only letters, digits, '-' and '_'");

/** Names the session that spawned the sender, which a child is never told the id of. */
export const PARENT_SESSION_TARGET = "parent";

/** Body of `POST /sessions/:id/send-message`, where `:id` is the sending session. */
export const sendSessionMessageRequestSchema = z.object({
  /** The recipient's session id, or PARENT_SESSION_TARGET. */
  targetSessionId: z.string().min(1),
  content: z.string(),
  /** Retries with the same id deliver once. A missing id gets a fresh one. */
  messageId: sessionMessageIdSchema.optional(),
  /** An owned child messaging its own parent; refused without it. */
  urgent: z.boolean().optional(),
});
export type SendSessionMessageRequest = z.infer<typeof sendSessionMessageRequestSchema>;

/** Body of `POST /sessions/:id/session-messages`, a person messaging session `:id`. */
export const personSessionMessageRequestSchema = z.object({
  content: z.string(),
  messageId: sessionMessageIdSchema.optional(),
});
export type PersonSessionMessageRequest = z.infer<typeof personSessionMessageRequestSchema>;

/**
 * - `started`: the recipient was idle, so the message started its next turn.
 * - `queued`: the recipient is busy; the message runs when the work ahead of it is done.
 */
export const sessionMessageDeliverySchema = z.enum(["started", "queued"]);
export type SessionMessageDelivery = z.infer<typeof sessionMessageDeliverySchema>;

export const sendSessionMessageResponseSchema = z.object({
  messageId: z.string(),
  delivery: sessionMessageDeliverySchema,
  /** True when this id was delivered before; nothing new was queued. */
  deduplicated: z.boolean(),
  recipient: z.object({ id: z.string(), title: z.string().nullable() }),
});
export type SendSessionMessageResponse = z.infer<typeof sendSessionMessageResponseSchema>;

/**
 * Whether agents may message sessions other than their own parent and children.
 * - `automatic`: messages are delivered into the recipient's queue on their own.
 * - `off`: agents may message only their own children and parent.
 */
export const SESSION_MESSAGE_MODES = ["automatic", "off"] as const;
export const sessionMessageModeSchema = z.enum(SESSION_MESSAGE_MODES);
export type SessionMessageMode = z.infer<typeof sessionMessageModeSchema>;
export const DEFAULT_SESSION_MESSAGE_MODE: SessionMessageMode = "automatic";

export const sessionMessagePreferencesSchema = z.strictObject({ mode: sessionMessageModeSchema });
export type SessionMessagePreferences = z.infer<typeof sessionMessagePreferencesSchema>;

/** The idempotency key a message is queued under in its recipient: one per sender and id. */
export function sessionMessageRequestId(sender: SessionMessageSender, messageId: string): string {
  const from = sender.kind === "session" ? `session:${sender.sessionId}` : `user:${sender.userId}`;
  return `session-message:${from}:${messageId}`;
}

// Matching control characters is the point of these expressions.
// ESC-introduced sequences: CSI (ESC [ ... final), OSC (ESC ] ... BEL or ESC \), and two-byte escapes.
// eslint-disable-next-line no-control-regex
const CSI_SEQUENCE = /\u001b\[[0-?]*[ -/]*[@-~]/g;
// eslint-disable-next-line no-control-regex
const OSC_SEQUENCE = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g;
// eslint-disable-next-line no-control-regex
const OTHER_ESCAPE = /\u001b[@-Z\\-_]?/g;
// C0 controls except tab and newline, DEL, C1 controls, and bidirectional overrides and isolates,
// which can make text read differently from what it says.
const CONTROL_CHARACTERS =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000b-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g;

/**
 * A message body as it is delivered: line endings normalized, escape sequences and control
 * characters removed, and surrounding blank space trimmed. Tabs and newlines are kept.
 */
export function sanitizeSessionMessageText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(OSC_SEQUENCE, "")
    .replace(CSI_SEQUENCE, "")
    .replace(OTHER_ESCAPE, "")
    .replace(CONTROL_CHARACTERS, "")
    .trim();
}

/** A sender title on one line, without control characters, at most `maxChars` long. */
export function oneLineSessionTitle(
  title: string | null | undefined,
  maxChars = MAX_SESSION_MESSAGE_SENDER_TITLE_CHARS
): string | null {
  if (!title) return null;
  const line = sanitizeSessionMessageText(title).replace(/\s+/g, " ").trim();
  if (!line) return null;
  return line.length > maxChars ? `${line.slice(0, maxChars - 1)}…` : line;
}

export type SessionMessageBodyCheck =
  | { ok: true; content: string }
  | { ok: false; code: "session_message_empty" | "session_message_too_large"; error: string };

/** Sanitize a body and check it is neither empty nor over `MAX_SESSION_MESSAGE_BYTES`. */
export function checkSessionMessageBody(raw: string): SessionMessageBodyCheck {
  const content = sanitizeSessionMessageText(raw);
  if (!content) {
    return {
      ok: false,
      code: SESSION_MESSAGE_ERROR_CODES.empty,
      error: "The message is empty",
    };
  }
  const bytes = new TextEncoder().encode(content).length;
  if (bytes > MAX_SESSION_MESSAGE_BYTES) {
    return {
      ok: false,
      code: SESSION_MESSAGE_ERROR_CODES.tooLarge,
      error:
        `The message is ${bytes} bytes; at most ${MAX_SESSION_MESSAGE_BYTES} are allowed. ` +
        "Send a shorter summary, and point to where the details are.",
    };
  }
  return { ok: true, content };
}
