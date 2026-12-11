/**
 * Parent side of child results: queues an owned child's finished run into this session, so the
 * parent's agent receives it as its next input without polling.
 *
 * Forwarding never fails the child or this session. Anything that stops a result (the child was
 * handed to the person, this session is closed or out of budget, its queue is full) is logged and
 * dropped; the child's work stays readable through get-child-status.
 *
 * Each result is queued under `childResultRequestId(child, terminal message)`, which the message
 * queue already deduplicates on: a status update delivered twice, or a child that restarts and
 * reports the same run again, finds the message queued the first time. The marker is this
 * session's own message row, so deduplication costs no index write.
 */
import {
  childResultRequestId,
  type ChildResultOrigin,
} from "@open-inspect/shared/types/child-results";
import type { SessionIndexStore } from "../db/session-index";
import type { Logger } from "../logger";
import { formatChildResultMessage, shouldForwardRun, type ChildRunReport } from "./child-result";
import {
  BudgetExhaustedError,
  PromptQueueFullError,
  PromptRequestConflictError,
  SandboxPromptBlockedError,
  SessionNotPromptableError,
  LocalSessionPromptRefusedError,
  type SessionMessageQueue,
} from "./message-queue";

export type ChildResultForwardOutcome =
  | { kind: "forwarded"; messageId: string }
  | { kind: "duplicate"; messageId: string | null }
  | {
      kind: "skipped";
      reason:
        | "empty_reply"
        | "not_child"
        | "not_owned"
        | "parent_closed"
        | "parent_unavailable"
        | "budget_exhausted"
        | "queue_full";
    };

export interface ChildResultUpdate {
  childSessionId: string;
  title: string | null;
  result: ChildRunReport;
}

export class ChildResultForwarder {
  constructor(
    private readonly deps: {
      /** This session's public id, as its children record it as their parent. */
      getSessionId: () => string | null;
      sessionIndex: Pick<SessionIndexStore, "get">;
      messageQueue: Pick<SessionMessageQueue, "enqueueChildResult">;
      log: Logger;
    }
  ) {}

  async forward(update: ChildResultUpdate): Promise<ChildResultForwardOutcome> {
    const outcome = await this.tryForward(update);
    this.deps.log.info("child_result.forward", {
      event: "child_result.forward",
      child_id: update.childSessionId,
      terminal_message_id: update.result.terminalMessageId,
      run_outcome: update.result.outcome,
      outcome: outcome.kind,
      ...(outcome.kind === "skipped" ? { reason: outcome.reason } : {}),
      ...(outcome.kind !== "skipped" && outcome.messageId ? { message_id: outcome.messageId } : {}),
    });
    return outcome;
  }

  private async tryForward(update: ChildResultUpdate): Promise<ChildResultForwardOutcome> {
    const { result } = update;
    if (!shouldForwardRun(result)) return { kind: "skipped", reason: "empty_reply" };

    // The index, not the child, decides: a take-over or release is recorded there.
    const child = await this.deps.sessionIndex.get(update.childSessionId);
    const sessionId = this.deps.getSessionId();
    if (!child || !sessionId || child.parentSessionId !== sessionId) {
      return { kind: "skipped", reason: "not_child" };
    }
    if (child.childKind === "handoff") return { kind: "skipped", reason: "not_owned" };

    const childTitle = update.title ?? child.title ?? null;
    const origin: ChildResultOrigin = {
      kind: "child_result",
      childSessionId: update.childSessionId,
      childTitle,
      terminalMessageId: result.terminalMessageId,
      outcome: result.outcome,
      personPrompted: result.personPrompted,
      truncated: result.replyLength > result.reply.length,
    };
    try {
      const enqueued = await this.deps.messageQueue.enqueueChildResult({
        content: formatChildResultMessage({
          childSessionId: update.childSessionId,
          childTitle,
          report: result,
        }),
        origin,
        clientRequestId: childResultRequestId(update.childSessionId, result.terminalMessageId),
        authorUserId: result.authorUserId,
      });
      return enqueued.deduplicated
        ? { kind: "duplicate", messageId: enqueued.messageId }
        : { kind: "forwarded", messageId: enqueued.messageId };
    } catch (error) {
      // The same request id with different text: this run was already delivered.
      if (error instanceof PromptRequestConflictError)
        return { kind: "duplicate", messageId: null };
      if (error instanceof SessionNotPromptableError) {
        return { kind: "skipped", reason: "parent_closed" };
      }
      if (
        error instanceof SandboxPromptBlockedError ||
        error instanceof LocalSessionPromptRefusedError
      ) {
        return { kind: "skipped", reason: "parent_unavailable" };
      }
      if (error instanceof BudgetExhaustedError) {
        return { kind: "skipped", reason: "budget_exhausted" };
      }
      if (error instanceof PromptQueueFullError) return { kind: "skipped", reason: "queue_full" };
      throw error;
    }
  }
}
