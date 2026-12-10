import { describe, expect, it } from "vitest";

import type { TimelineEnvelope } from "./api";
import {
  buildTranscript,
  formatSessionList,
  formatTranscript,
  isBusy,
  lastReply,
} from "./transcript";

let seq = 0;
const env = (event: TimelineEnvelope["event"]): TimelineEnvelope => ({
  eventId: `e${++seq}`,
  timelineSequence: seq,
  event,
});

describe("buildTranscript", () => {
  it("keeps the latest cumulative text per message part, in first-seen position", () => {
    const items = buildTranscript([
      env({ type: "user_message", content: "Fix it", messageId: "u1" }),
      env({ type: "token", content: "Look", messageId: "m1", partId: "p1" }),
      env({
        type: "tool_call",
        tool: "Bash",
        args: { command: "npm test" },
        callId: "c1",
        messageId: "m1",
      }),
      env({ type: "token", content: "Looking now", messageId: "m1", partId: "p1" }),
      env({ type: "tool_result", callId: "c1", result: "ok", messageId: "m1" }),
    ]);
    expect(items.map((i) => i.kind)).toEqual(["user", "assistant", "tool"]);
    expect(items[1]).toMatchObject({ text: "Looking now" });
    expect(items[2]).toMatchObject({ tool: "Bash", summary: "npm test", status: "completed" });
  });

  it("orders by timeline sequence and leaves out subtask chatter", () => {
    const later = env({ type: "token", content: "second", messageId: "m2" });
    const earlier = env({ type: "token", content: "first", messageId: "m1" });
    earlier.timelineSequence = 0;
    const items = buildTranscript([
      later,
      earlier,
      env({
        type: "tool_call",
        tool: "Read",
        args: {},
        callId: "c9",
        messageId: "m2",
        isSubtask: true,
      }),
    ]);
    expect(items.map((i) => (i.kind === "assistant" ? i.text : i.kind))).toEqual([
      "first",
      "second",
    ]);
  });
});

describe("lastReply", () => {
  it("returns the final message's text after the last user message", () => {
    const items = buildTranscript([
      env({ type: "user_message", content: "one", messageId: "u1" }),
      env({ type: "token", content: "old answer", messageId: "a1" }),
      env({ type: "user_message", content: "two", messageId: "u2" }),
      env({ type: "token", content: "working on it", messageId: "a2" }),
      env({ type: "token", content: "Done: tests pass.", messageId: "a3", partId: "x" }),
    ]);
    expect(lastReply(items)).toBe("Done: tests pass.");
  });

  it("is null when the agent has not answered the latest message", () => {
    const items = buildTranscript([
      env({ type: "token", content: "earlier", messageId: "a1" }),
      env({ type: "user_message", content: "next", messageId: "u2" }),
    ]);
    expect(lastReply(items)).toBeNull();
  });
});

describe("formatTranscript", () => {
  it("marks people's messages, tool results and pull requests", () => {
    const text = formatTranscript(
      buildTranscript([
        env({ type: "user_message", content: "Ship it", messageId: "u1", author: { name: "Dan" } }),
        env({
          type: "tool_call",
          tool: "Bash",
          args: { command: "git push" },
          callId: "c1",
          messageId: "m",
          status: "error",
        }),
        env({ type: "artifact", artifactType: "pr", url: "https://github.com/o/r/pull/1" }),
      ])
    );
    expect(text).toContain("› Dan: Ship it");
    expect(text).toContain("✗ Bash git push");
    expect(text).toContain("Pull request: https://github.com/o/r/pull/1");
  });
});

describe("isBusy", () => {
  const session = {
    id: "s",
    title: null,
    repoOwner: null,
    repoName: null,
    branchName: null,
    status: "active" as const,
    sandboxStatus: "ready",
    harness: "claude",
  };
  it("is busy while processing or while messages wait in the queue", () => {
    expect(isBusy({ session: { ...session, isProcessing: true }, promptQueue: [] })).toBe(true);
    expect(
      isBusy({ session, promptQueue: [{ messageId: "m", content: "x", status: "pending" }] })
    ).toBe(true);
    expect(isBusy({ session, promptQueue: [] })).toBe(false);
  });
});

describe("formatSessionList", () => {
  it("shows id, status, age, repo and where it runs", () => {
    const now = Date.UTC(2026, 0, 2);
    const text = formatSessionList(
      [
        {
          id: "abc",
          title: "Fix login",
          repoOwner: "o",
          repoName: "r",
          status: "active",
          parentSessionId: null,
          createdAt: now,
          updatedAt: now - 3 * 3_600_000,
          sandboxBackend: "local",
        },
      ],
      now
    );
    expect(text).toBe("abc  active      3h  o/r (this Mac)  Fix login");
  });
});
