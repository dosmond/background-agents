import { describe, expect, it } from "vitest";

import type { SessionListItem } from "./api-types";
import { groupSessions, needsAttention, pullRequestState } from "./session-groups";

const NOW = new Date(2026, 5, 16, 15, 0, 0).getTime();
const HOUR = 3_600_000;

function session(id: string, overrides: Partial<SessionListItem> = {}): SessionListItem {
  return {
    id,
    title: id,
    repoOwner: "acme",
    repoName: "web",
    baseBranch: "main",
    status: "completed",
    parentSessionId: null,
    createdAt: NOW - HOUR,
    updatedAt: NOW - HOUR,
    ...overrides,
  };
}

describe("groupSessions", () => {
  it("orders the sections needs you, working, today, earlier and leaves out empty ones", () => {
    const groups = groupSessions(
      [
        session("old", { updatedAt: NOW - 30 * HOUR }),
        session("running", { status: "active" }),
        session("failed", { status: "failed" }),
        session("today"),
      ],
      NOW
    );
    expect(groups.map((group) => [group.id, group.data.map((item) => item.id)])).toEqual([
      ["needs-you", ["failed"]],
      ["working", ["running"]],
      ["today", ["today"]],
      ["earlier", ["old"]],
    ]);
    expect(groupSessions([session("today")], NOW).map((group) => group.title)).toEqual(["Today"]);
  });

  it("puts a finished unread session under needs you, but never a running one", () => {
    const groups = groupSessions(
      [
        session("unread", { readState: { unread: true } }),
        session("running-unread", { status: "active", readState: { unread: true } }),
      ],
      NOW
    );
    expect(groups.map((group) => group.id)).toEqual(["needs-you", "working"]);
  });

  it("sorts each section newest first", () => {
    const [today] = groupSessions(
      [session("a", { updatedAt: NOW - 3 * HOUR }), session("b", { updatedAt: NOW - HOUR })],
      NOW
    );
    expect(today.data.map((item) => item.id)).toEqual(["b", "a"]);
  });
});

describe("needsAttention", () => {
  it("is false for a plain finished or stopped session", () => {
    expect(needsAttention(session("done"))).toBe(false);
    expect(needsAttention(session("stopped", { status: "cancelled" }))).toBe(false);
  });
});

describe("pullRequestState", () => {
  it("prefers open over draft over merged over closed", () => {
    const summary = { total: 4, open: 1, draft: 1, merged: 1, closed: 1 };
    expect(pullRequestState(session("a", { pullRequestSummary: summary }))).toBe("open");
    expect(pullRequestState(session("b", { pullRequestSummary: { ...summary, open: 0 } }))).toBe(
      "draft"
    );
    expect(
      pullRequestState(session("c", { pullRequestSummary: { ...summary, open: 0, draft: 0 } }))
    ).toBe("merged");
  });

  it("falls back to the PR count from servers without a summary", () => {
    expect(pullRequestState(session("a", { prCount: 2 }))).toBe("open");
    expect(pullRequestState(session("b"))).toBeNull();
  });
});
