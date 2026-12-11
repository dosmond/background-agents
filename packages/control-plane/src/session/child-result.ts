/**
 * The result an owned child reports to its parent when a run ends, and the message the parent's
 * agent receives for it.
 *
 * The child describes its own run (it holds the messages and events) and posts the description
 * with its status update. The parent decides whether to forward it (only for an owned child of
 * its own) and queues the message; see `ChildResultForwarder`.
 */
import { buildAgentResponseFromEvents } from "@open-inspect/shared/completion/extractor";
import {
  childRunOutcomeSchema,
  MAX_CHILD_RESULT_REPLY_CHARS,
  type ChildRunOutcome,
} from "@open-inspect/shared/types/child-results";
import { eventResponseSchema } from "@open-inspect/shared/types/sandbox-events";
import type { MessageSource } from "@open-inspect/shared/types/sessions";
import { z } from "zod";
import type { EventRepository } from "./event-repository";
import { EXECUTION_STOPPED_REASON } from "./execution-stop-coordinator";
import { collectFinalResponseEventRows } from "./http/handlers/child-session-summary";
import type { MessageRepository } from "./message-repository";
import type { ParticipantRepository } from "./participant-repository";
import type { MessageRow } from "./types";

/** Finished messages a child reads back to find where its latest run began. */
const RUN_LOOKBACK_MESSAGES = 50;

/** Sources that are not a person writing to the child. */
const NON_PERSON_SOURCES: ReadonlySet<MessageSource> = new Set([
  "agent",
  "automation",
  "child_result",
  "session_message",
]);

/** The longest failure reason a result message quotes, on one line. */
const MAX_FAILURE_REASON_CHARS = 300;

/** A child's description of its latest run, posted to its parent with its status update. */
export const childRunReportSchema = z.object({
  /** The message whose completion ended the run; the parent forwards one result per message. */
  terminalMessageId: z.string().min(1),
  outcome: childRunOutcomeSchema,
  /** The final assistant reply, at most `MAX_CHILD_RESULT_REPLY_CHARS`. */
  reply: z.string().max(MAX_CHILD_RESULT_REPLY_CHARS),
  /** The reply's full length; longer than `reply` when it was cut. */
  replyLength: z.number().int().nonnegative(),
  failureReason: z.string().nullable(),
  personPrompted: z.boolean(),
  /** The participant the parent's spawning prompt came from, who also owns the child. */
  authorUserId: z.string().nullable(),
});
export type ChildRunReport = z.infer<typeof childRunReportSchema>;

/**
 * The run the newest finished message ended: it and the finished messages queued while an
 * earlier one of them was still unfinished. A message queued after the previous one finished
 * started a new run, because the session settled in between.
 */
export function latestRun(recentTerminalMessages: readonly MessageRow[]): MessageRow[] {
  const run: MessageRow[] = [];
  for (const message of recentTerminalMessages) {
    const later = run.at(-1);
    if (later) {
      const finishedAt = message.completed_at ?? message.started_at ?? message.created_at;
      if (later.created_at > finishedAt) break;
    }
    run.push(message);
  }
  return run;
}

export function runOutcome(message: Pick<MessageRow, "status" | "error_message">): ChildRunOutcome {
  if (message.status === "completed") return "completed";
  return message.error_message === EXECUTION_STOPPED_REASON ? "stopped" : "failed";
}

function oneLine(text: string, maxChars: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > maxChars ? `${line.slice(0, maxChars - 1)}…` : line;
}

/** Reads a child's latest run off its own storage; null when nothing has finished yet. */
export function describeLatestRun(deps: {
  messageRepository: Pick<MessageRepository, "listRecentTerminalMessages">;
  eventRepository: Pick<EventRepository, "listEventPage">;
  participantRepository: Pick<ParticipantRepository, "listParticipants">;
}): ChildRunReport | null {
  const run = latestRun(deps.messageRepository.listRecentTerminalMessages(RUN_LOOKBACK_MESSAGES));
  const terminal = run[0];
  if (!terminal) return null;

  const { eventRows } = collectFinalResponseEventRows(deps.eventRepository, terminal.id);
  const events = eventRows.flatMap((row) => {
    const parsed = eventResponseSchema.safeParse({
      id: row.id,
      type: row.type,
      data: safeJson(row.data),
      messageId: row.message_id,
      createdAt: row.created_at,
    });
    return parsed.success ? [parsed.data] : [];
  });
  const fullReply = buildAgentResponseFromEvents(events).textContent.trim();
  const outcome = runOutcome(terminal);
  const owner = deps.participantRepository
    .listParticipants()
    .find((participant) => participant.role === "owner");

  return {
    terminalMessageId: terminal.id,
    outcome,
    reply: fullReply.slice(0, MAX_CHILD_RESULT_REPLY_CHARS),
    replyLength: fullReply.length,
    failureReason:
      outcome === "completed"
        ? null
        : oneLine(terminal.error_message || "No reason was recorded", MAX_FAILURE_REASON_CHARS),
    personPrompted: run.some((message) => !NON_PERSON_SOURCES.has(message.source)),
    authorUserId: owner?.user_id ?? null,
  };
}

function safeJson(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : { value: parsed };
  } catch {
    return { value: raw };
  }
}

/**
 * Whether a run's result is worth a message: a completed run with nothing to say is not. A
 * failed or stopped run always is, because the reason is the news.
 */
export function shouldForwardRun(report: Pick<ChildRunReport, "outcome" | "reply">): boolean {
  return report.outcome !== "completed" || report.reply.trim().length > 0;
}

const OUTCOME_PHRASES: Record<ChildRunOutcome, string> = {
  completed: "finished",
  failed: "failed",
  stopped: "was stopped",
};

/** The text the parent's agent receives for a child's run. */
export function formatChildResultMessage(input: {
  childSessionId: string;
  childTitle: string | null;
  report: ChildRunReport;
}): string {
  const { childSessionId, report } = input;
  const title = input.childTitle?.trim() || "Untitled child session";
  const lines = [
    `[Child session result] "${title}" (${childSessionId}) ${OUTCOME_PHRASES[report.outcome]}.`,
  ];
  if (report.failureReason) lines.push(`Reason: ${report.failureReason}`);
  if (report.personPrompted) {
    lines.push(
      "A person (not you) also sent this child a message during this run, so the reply may answer them as well."
    );
  }
  if (report.reply) {
    lines.push("", "Final reply:", report.reply);
    if (report.replyLength > report.reply.length) {
      lines.push(
        "",
        `[Reply cut at ${report.reply.length} of ${report.replyLength} characters. Read the rest with ` +
          `get-child-status (childId: ${childSessionId}, includeResponse: true) or open the child session.]`
      );
    }
  }
  lines.push(
    "",
    "This message was sent automatically when the child's run ended; no one typed it."
  );
  return lines.join("\n");
}
