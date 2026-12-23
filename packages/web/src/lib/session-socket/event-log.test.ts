import { describe, expect, it } from "vitest";
import type { SandboxEvent } from "@/types/session";
import {
  collapseReplayTokenEvents,
  ingestLiveSandboxEvent,
  type PendingAssistantText,
} from "./event-log";

const base = { messageId: "m1", sandboxId: "sb-1", timestamp: 1 };
const text = (content: string, partId?: string): SandboxEvent => ({
  ...base,
  type: "token",
  content,
  ...(partId ? { partId } : {}),
});
const tool: SandboxEvent = { ...base, type: "tool_call", tool: "Read", args: {}, callId: "c1" };
const complete: SandboxEvent = { ...base, type: "execution_complete", success: true };

/** What each event makes visible, in turn. */
function appended(events: SandboxEvent[]): SandboxEvent[][] {
  let pending: PendingAssistantText | null = null;
  return events.map((event) => {
    const step = ingestLiveSandboxEvent(pending, event);
    pending = step.pending;
    return step.append;
  });
}

describe("live assistant text", () => {
  it("shows a part as soon as the agent moves on to something else", () => {
    expect(
      appended([text("Loo", "p1"), text("Looking.", "p1"), tool, text("Done.", "p2"), complete])
    ).toEqual([[], [], [text("Looking.", "p1"), tool], [], [text("Done.", "p2"), complete]]);
  });

  it("shows a part when the next part starts", () => {
    expect(appended([text("One.", "p1"), text("Two.", "p2")])).toEqual([[], [text("One.", "p1")]]);
  });

  it("holds text without parts until the turn completes", () => {
    expect(appended([text("Looking."), tool, text("Looking. Done."), complete])).toEqual([
      [],
      [tool],
      [],
      [text("Looking. Done."), complete],
    ]);
  });
});

describe("replayed assistant text", () => {
  it("leaves parts in place", () => {
    const events = [text("Looking.", "p1"), tool, text("Done.", "p2"), complete];
    expect(collapseReplayTokenEvents(events)).toEqual(events);
  });
});
