import { describe, expect, it, vi } from "vitest";
import type { SessionEntry } from "../db/session-index";
import { createLogger } from "../logger";
import type { ChildRunReport } from "./child-result";
import { ChildResultForwarder } from "./child-result-forwarder";
import {
  BudgetExhaustedError,
  PromptRequestConflictError,
  SessionNotPromptableError,
} from "./message-queue";

const report: ChildRunReport = {
  terminalMessageId: "child-msg-1",
  outcome: "completed",
  reply: "Done.",
  replyLength: 5,
  failureReason: null,
  personPrompted: true,
  authorUserId: "user-1",
};

function childEntry(overrides: Partial<SessionEntry> = {}): SessionEntry {
  return {
    id: "child-1",
    title: "Indexed title",
    repoOwner: null,
    repoName: null,
    model: "m",
    reasoningEffort: null,
    baseBranch: null,
    status: "completed",
    ownerTeamId: null,
    visibility: "workspace",
    parentSessionId: "parent-1",
    childKind: "owned",
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function setup(child: SessionEntry | null = childEntry()) {
  const enqueueChildResult = vi.fn().mockResolvedValue({
    messageId: "parent-msg-1",
    position: 1,
    deduplicated: false,
  });
  const forwarder = new ChildResultForwarder({
    getSessionId: () => "parent-1",
    sessionIndex: { get: vi.fn().mockResolvedValue(child) },
    messageQueue: { enqueueChildResult },
    log: createLogger("test"),
  });
  return { forwarder, enqueueChildResult };
}

describe("ChildResultForwarder", () => {
  it("queues an owned child's result under its terminal message", async () => {
    const { forwarder, enqueueChildResult } = setup();

    const outcome = await forwarder.forward({
      childSessionId: "child-1",
      title: "Fix tests",
      result: report,
    });

    expect(outcome).toEqual({ kind: "forwarded", messageId: "parent-msg-1" });
    expect(enqueueChildResult).toHaveBeenCalledWith({
      content: expect.stringContaining('"Fix tests" (child-1) finished.'),
      origin: {
        kind: "child_result",
        childSessionId: "child-1",
        childTitle: "Fix tests",
        terminalMessageId: "child-msg-1",
        outcome: "completed",
        personPrompted: true,
        truncated: false,
      },
      clientRequestId: "child-result:child-1:child-msg-1",
      authorUserId: "user-1",
    });
  });

  it("reports a repeat of the same result as a duplicate", async () => {
    const { forwarder, enqueueChildResult } = setup();
    enqueueChildResult.mockResolvedValueOnce({
      messageId: "parent-msg-1",
      position: null,
      deduplicated: true,
    });
    await expect(
      forwarder.forward({ childSessionId: "child-1", title: null, result: report })
    ).resolves.toEqual({ kind: "duplicate", messageId: "parent-msg-1" });

    enqueueChildResult.mockRejectedValueOnce(new PromptRequestConflictError());
    await expect(
      forwarder.forward({ childSessionId: "child-1", title: null, result: report })
    ).resolves.toEqual({ kind: "duplicate", messageId: null });
  });

  it("skips an empty completed reply without reading the index", async () => {
    const { forwarder, enqueueChildResult } = setup();
    await expect(
      forwarder.forward({
        childSessionId: "child-1",
        title: null,
        result: { ...report, reply: "", replyLength: 0 },
      })
    ).resolves.toEqual({ kind: "skipped", reason: "empty_reply" });
    expect(enqueueChildResult).not.toHaveBeenCalled();
  });

  it.each([
    ["a handoff child", childEntry({ childKind: "handoff" }), "not_owned"],
    ["another session's child", childEntry({ parentSessionId: "other" }), "not_child"],
    ["an unknown session", null, "not_child"],
  ] as const)("does not forward for %s", async (_label, child, reason) => {
    const { forwarder, enqueueChildResult } = setup(child);
    await expect(
      forwarder.forward({ childSessionId: "child-1", title: null, result: report })
    ).resolves.toEqual({ kind: "skipped", reason });
    expect(enqueueChildResult).not.toHaveBeenCalled();
  });

  it.each([
    [new SessionNotPromptableError("archived"), "parent_closed"],
    [new BudgetExhaustedError(), "budget_exhausted"],
  ] as const)("drops a result the parent cannot take (%s)", async (error, reason) => {
    const { forwarder, enqueueChildResult } = setup();
    enqueueChildResult.mockRejectedValueOnce(error);
    await expect(
      forwarder.forward({ childSessionId: "child-1", title: null, result: report })
    ).resolves.toEqual({ kind: "skipped", reason });
  });
});
