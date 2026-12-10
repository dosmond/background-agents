import { describe, expect, it } from "vitest";

import type { TimelineEnvelope } from "./api-types";
import { buildTimeline, summarizeToolArgs } from "./timeline";

let sequence = 0;
function envelope(event: Record<string, unknown>): TimelineEnvelope {
  sequence += 1;
  return {
    eventId: `e${sequence}`,
    timelineSequence: sequence,
    event: { timestamp: sequence * 1000, ...event } as TimelineEnvelope["event"],
  };
}

describe("buildTimeline", () => {
  it("keeps only the latest cumulative text of a message part, where it started", () => {
    const items = buildTimeline([
      envelope({ type: "user_message", messageId: "m1", content: "Fix the bug" }),
      envelope({ type: "token", messageId: "m1", content: "Look" }),
      envelope({
        type: "tool_call",
        messageId: "m1",
        callId: "c1",
        tool: "bash",
        args: { command: "npm test" },
      }),
      envelope({ type: "token", messageId: "m1", content: "Looking at it" }),
    ]);
    expect(items.map((item) => item.kind)).toEqual(["user", "assistant", "tool"]);
    expect(items[1]).toMatchObject({ kind: "assistant", text: "Looking at it" });
  });

  it("updates a tool call in place as it progresses and attaches its result", () => {
    const items = buildTimeline([
      envelope({
        type: "tool_call",
        messageId: "m1",
        callId: "c1",
        tool: "bash",
        args: { command: "ls" },
        status: "running",
      }),
      envelope({
        type: "tool_call",
        messageId: "m1",
        callId: "c1",
        tool: "bash",
        args: { command: "ls" },
        status: "completed",
      }),
      envelope({ type: "tool_result", messageId: "m1", callId: "c1", result: "README.md" }),
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: "tool",
      status: "done",
      output: "README.md",
      summary: "ls",
    });
  });

  it("orders by timeline sequence, not arrival order", () => {
    const first = envelope({ type: "user_message", messageId: "m1", content: "one" });
    const second = envelope({ type: "user_message", messageId: "m2", content: "two" });
    const items = buildTimeline([second, first]);
    expect(items.map((item) => (item.kind === "user" ? item.content : ""))).toEqual(["one", "two"]);
  });

  it("drops lifecycle chatter and subtask detail", () => {
    const items = buildTimeline([
      envelope({ type: "heartbeat" }),
      envelope({ type: "boot_progress", phase: "clone", status: "started" }),
      envelope({ type: "step_start", messageId: "m1" }),
      envelope({
        type: "tool_call",
        messageId: "m1",
        callId: "c9",
        tool: "read",
        args: {},
        isSubtask: true,
      }),
    ]);
    expect(items).toEqual([]);
  });

  it("surfaces failures and pushes", () => {
    const items = buildTimeline([
      envelope({
        type: "execution_complete",
        messageId: "m1",
        success: false,
        error: "Rate limited",
      }),
      envelope({ type: "push_complete", branchName: "agent/fix" }),
    ]);
    expect(items).toMatchObject([
      { kind: "error", message: "Rate limited" },
      { kind: "notice", message: "Pushed to agent/fix", tone: "success" },
    ]);
  });
});

describe("summarizeToolArgs", () => {
  it("prefers descriptive fields and keeps the first line", () => {
    expect(summarizeToolArgs({ command: "npm test\n--watch=false" })).toBe("npm test");
    expect(summarizeToolArgs({ filePath: "src/a.ts", other: "x" })).toBe("src/a.ts");
    expect(summarizeToolArgs({})).toBe("");
  });

  it("shows the agent's screenshots and videos, captioned", () => {
    const items = buildTimeline([
      envelope({
        type: "artifact",
        artifactType: "screenshot",
        artifactId: "a1",
        url: "sessions/s/media/a1.png",
        metadata: { caption: "The new settings page" },
      }),
      envelope({
        type: "artifact",
        artifactType: "video",
        artifactId: "a2",
        url: "sessions/s/media/a2.mp4",
      }),
      // Without an id there is nothing to load.
      envelope({ type: "artifact", artifactType: "screenshot", url: "sessions/s/media/a3.png" }),
    ]);
    expect(items).toMatchObject([
      {
        kind: "media",
        artifactId: "a1",
        mediaType: "screenshot",
        caption: "The new settings page",
      },
      { kind: "media", artifactId: "a2", mediaType: "video", caption: "Video recording" },
    ]);
  });
});
