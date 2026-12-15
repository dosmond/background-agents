import { describe, expect, it } from "vitest";
import type { SandboxEvent } from "@/types/session";
import { buildSessionTimelineItems } from "@/lib/timeline-items";
import { buildTimelineVirtualRows } from "@/lib/timeline-virtual-rows";
import { countOccurrences, findTimelineMatches } from "./timeline-find";

function rowsFor(events: SandboxEvent[]) {
  return buildTimelineVirtualRows({
    items: buildSessionTimelineItems(events),
    isProcessing: false,
  });
}

const user = (content: string, messageId = "m1", timestamp = 1): SandboxEvent => ({
  type: "user_message",
  content,
  messageId,
  timestamp,
});
const token = (content: string, messageId = "m1", timestamp = 2): SandboxEvent => ({
  type: "token",
  content,
  messageId,
  sandboxId: "s1",
  timestamp,
});
const complete = (messageId = "m1", timestamp = 9): SandboxEvent => ({
  type: "execution_complete",
  messageId,
  success: true,
  sandboxId: "s1",
  timestamp,
});

describe("countOccurrences", () => {
  it("ignores case and does not count overlapping text twice", () => {
    expect(countOccurrences("Foo foo FOO", "foo")).toBe(3);
    expect(countOccurrences("aaaa", "aa")).toBe(2);
    expect(countOccurrences("nothing here", "foo")).toBe(0);
    expect(countOccurrences("anything", "")).toBe(0);
  });
});

describe("findTimelineMatches", () => {
  it("finds text in user and assistant messages, in reading order", () => {
    const rows = rowsFor([
      user("fix the Login bug"),
      token("The login bug is fixed. Login works."),
    ]);
    const matches = findTimelineMatches(rows, "login");

    expect(matches.map((match) => [match.rowIndex, match.occurrence])).toEqual([
      [0, 0],
      [1, 0],
      [1, 1],
    ]);
  });

  it("finds nothing for an empty or blank query", () => {
    const rows = rowsFor([user("hello there")]);
    expect(findTimelineMatches(rows, "")).toEqual([]);
    expect(findTimelineMatches(rows, "   ")).toEqual([]);
  });

  it("says which folded work group holds a match", () => {
    const rows = rowsFor([
      user("Update the dependency"),
      token("I will inspect the lockfile first."),
      { type: "context_compacted", messageId: "m1", sandboxId: "s1", timestamp: 3 },
      token("The dependency is updated.", "m1", 4),
      complete(),
    ]);

    const [folded] = findTimelineMatches(rows, "lockfile");
    expect(folded).toMatchObject({ workGroupMessageId: "m1" });

    const [shown] = findTimelineMatches(rows, "is updated");
    expect(shown.workGroupMessageId).toBeUndefined();
  });

  it("finds error text", () => {
    const rows = rowsFor([
      user("go"),
      { type: "error", error: "Sandbox exploded", messageId: "m1", sandboxId: "s1", timestamp: 2 },
    ]);
    expect(findTimelineMatches(rows, "exploded")).toHaveLength(1);
  });
});
