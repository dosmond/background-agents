import { MAX_CHILD_RESULT_REPLY_CHARS } from "@open-inspect/shared/types/child-results";
import { describe, expect, it } from "vitest";
import {
  childRunReportSchema,
  describeLatestRun,
  formatChildResultMessage,
  latestRun,
  runOutcome,
  shouldForwardRun,
  type ChildRunReport,
} from "./child-result";
import { EXECUTION_STOPPED_REASON } from "./execution-stop-coordinator";
import type { EventRow, MessageRow, ParticipantRow } from "./types";

function message(
  id: string,
  overrides: Partial<MessageRow> & Pick<MessageRow, "created_at" | "completed_at">
): MessageRow {
  return {
    id,
    author_id: "participant-1",
    content: "prompt",
    source: "agent",
    model: null,
    reasoning_effort: null,
    attachments: null,
    callback_context: null,
    client_request_id: null,
    request_fingerprint: null,
    autofix_feedback_key: null,
    autofix_pr_key: null,
    origin_context: null,
    status: "completed",
    error_message: null,
    stop_confirmation_deadline: null,
    reported_cost_usd: 0,
    started_at: overrides.created_at,
    ...overrides,
  };
}

const report: ChildRunReport = {
  terminalMessageId: "msg-2",
  outcome: "completed",
  reply: "All tests pass.",
  replyLength: 15,
  failureReason: null,
  personPrompted: false,
  authorUserId: "user-1",
};

describe("latestRun", () => {
  it("groups messages queued while the run was still working", () => {
    // Newest first: msg-3 was queued while msg-2 ran, msg-2 after msg-1 had finished.
    const messages = [
      message("msg-3", { created_at: 250, completed_at: 400 }),
      message("msg-2", { created_at: 200, completed_at: 300 }),
      message("msg-1", { created_at: 100, completed_at: 150 }),
    ];
    expect(latestRun(messages).map(({ id }) => id)).toEqual(["msg-3", "msg-2"]);
  });

  it("is empty before anything finished", () => {
    expect(latestRun([])).toEqual([]);
  });
});

describe("runOutcome", () => {
  it("tells a stop from a failure", () => {
    expect(runOutcome({ status: "completed", error_message: null })).toBe("completed");
    expect(runOutcome({ status: "failed", error_message: EXECUTION_STOPPED_REASON })).toBe(
      "stopped"
    );
    expect(runOutcome({ status: "failed", error_message: "Sandbox crashed" })).toBe("failed");
  });
});

describe("describeLatestRun", () => {
  const owner = { user_id: "user-1", role: "owner" } as ParticipantRow;

  function tokenEvent(messageId: string, content: string): EventRow {
    return {
      id: `token:${messageId}`,
      type: "token",
      data: JSON.stringify({ type: "token", content, messageId }),
      message_id: messageId,
      created_at: 10,
    } as EventRow;
  }

  function describe_(messages: MessageRow[], events: EventRow[]) {
    return describeLatestRun({
      messageRepository: { listRecentTerminalMessages: () => messages },
      eventRepository: {
        listEventPage: ({ messageId }: { messageId?: string }) => ({
          events: events.filter((event) => event.message_id === messageId),
          hasMore: false,
          nextCursor: null,
        }),
      } as never,
      participantRepository: { listParticipants: () => [owner] },
    });
  }

  it("reports the final reply of the newest finished message", () => {
    const result = describe_(
      [message("msg-2", { created_at: 200, completed_at: 300 })],
      [tokenEvent("msg-2", "  Done: fixed 3 tests.  ")]
    );
    expect(result).toEqual({
      terminalMessageId: "msg-2",
      outcome: "completed",
      reply: "Done: fixed 3 tests.",
      replyLength: 20,
      failureReason: null,
      personPrompted: false,
      authorUserId: "user-1",
    });
    expect(childRunReportSchema.safeParse(result).success).toBe(true);
  });

  it("caps a long reply and keeps its full length", () => {
    const long = "x".repeat(MAX_CHILD_RESULT_REPLY_CHARS + 500);
    const result = describe_(
      [message("msg-1", { created_at: 1, completed_at: 2 })],
      [tokenEvent("msg-1", long)]
    );
    expect(result?.reply).toHaveLength(MAX_CHILD_RESULT_REPLY_CHARS);
    expect(result?.replyLength).toBe(long.length);
  });

  it("notices a person prompting the child during the run, but not before it", () => {
    const fromPerson = describe_(
      [
        message("msg-2", { created_at: 120, completed_at: 300 }),
        message("msg-1", { created_at: 100, completed_at: 200, source: "web" }),
      ],
      []
    );
    expect(fromPerson?.personPrompted).toBe(true);

    const earlierRun = describe_(
      [
        message("msg-2", { created_at: 250, completed_at: 300 }),
        message("msg-1", { created_at: 100, completed_at: 200, source: "web" }),
      ],
      []
    );
    expect(earlierRun?.personPrompted).toBe(false);
  });

  it("gives a one-line reason for a failed or stopped run", () => {
    const failed = describe_(
      [
        message("msg-1", {
          created_at: 1,
          completed_at: 2,
          status: "failed",
          error_message: "Sandbox\ncrashed   hard",
        }),
      ],
      []
    );
    expect(failed).toMatchObject({ outcome: "failed", failureReason: "Sandbox crashed hard" });
  });

  it("has nothing to report before a message finished", () => {
    expect(describe_([], [])).toBeNull();
  });
});

describe("shouldForwardRun", () => {
  it("skips a completed run with an empty reply but never a failure", () => {
    expect(shouldForwardRun(report)).toBe(true);
    expect(shouldForwardRun({ ...report, reply: "   " })).toBe(false);
    expect(shouldForwardRun({ outcome: "failed", reply: "" })).toBe(true);
    expect(shouldForwardRun({ outcome: "stopped", reply: "" })).toBe(true);
  });
});

describe("formatChildResultMessage", () => {
  it("names the child and quotes its reply", () => {
    const text = formatChildResultMessage({
      childSessionId: "child-1",
      childTitle: "Fix tests",
      report,
    });
    expect(text).toContain('[Child session result] "Fix tests" (child-1) finished.');
    expect(text).toContain("Final reply:\nAll tests pass.");
    expect(text).not.toContain("A person");
    expect(text).not.toContain("Reply cut");
  });

  it("points to the rest of a cut reply and flags a person's prompt", () => {
    const text = formatChildResultMessage({
      childSessionId: "child-1",
      childTitle: null,
      report: { ...report, personPrompted: true, replyLength: 40_000 },
    });
    expect(text).toContain('"Untitled child session"');
    expect(text).toContain("A person (not you) also sent this child a message");
    expect(text).toContain("get-child-status (childId: child-1, includeResponse: true)");
  });

  it("states a stop and its reason", () => {
    const text = formatChildResultMessage({
      childSessionId: "child-1",
      childTitle: "Fix tests",
      report: {
        ...report,
        outcome: "stopped",
        reply: "",
        replyLength: 0,
        failureReason: EXECUTION_STOPPED_REASON,
      },
    });
    expect(text).toContain("(child-1) was stopped.");
    expect(text).toContain(`Reason: ${EXECUTION_STOPPED_REASON}`);
    expect(text).not.toContain("Final reply");
  });
});
