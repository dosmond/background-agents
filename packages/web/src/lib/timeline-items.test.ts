import { describe, expect, it } from "vitest";
import type { SandboxEvent } from "@/types/session";
import {
  buildSessionTimelineItems,
  buildTimelineItems,
  isCanvasCard,
  type ToolCallEvent,
} from "./timeline-items";

function saveBoard(callId: string, overrides: Partial<ToolCallEvent> = {}): ToolCallEvent {
  return {
    type: "tool_call",
    tool: "save-canvas-board",
    args: { path: `/tmp/canvas/${callId}.html`, name: `Board ${callId}` },
    callId,
    messageId: "message-1",
    sandboxId: "sandbox-1",
    status: "completed",
    output: `Saved board ${callId} (version 1): Board ${callId}`,
    timestamp: 110,
    ...overrides,
  };
}

function readFile(callId: string): ToolCallEvent {
  return {
    type: "tool_call",
    tool: "Read",
    args: { filePath: "/workspace/package.json" },
    callId,
    messageId: "message-1",
    sandboxId: "sandbox-1",
    timestamp: 105,
  };
}

describe("isCanvasCard", () => {
  it("takes a board being drawn and a board that was saved", () => {
    expect(isCanvasCard(saveBoard("a", { status: "running", output: undefined }))).toBe(true);
    expect(isCanvasCard(saveBoard("a"))).toBe(true);
  });

  it("leaves a failed save, and one inside a subagent, as tool rows", () => {
    expect(isCanvasCard(saveBoard("a", { status: "error", output: "No board file" }))).toBe(false);
    expect(isCanvasCard(saveBoard("a", { isSubtask: true }))).toBe(false);
  });

  it("is not any other canvas tool", () => {
    expect(isCanvasCard({ ...saveBoard("a"), tool: "get-canvas" })).toBe(false);
  });
});

describe("canvas cards in the timeline", () => {
  it("keeps each saved board its own row instead of one run of calls", () => {
    const items = buildTimelineItems([saveBoard("a"), saveBoard("b"), saveBoard("c")]);

    expect(items).toHaveLength(3);
    expect(items.every((item) => item.type === "tool_group" && item.events.length === 1)).toBe(
      true
    );
  });

  it("does not fold a failed save into the card before it", () => {
    const items = buildTimelineItems([saveBoard("a"), saveBoard("b", { status: "error" })]);

    expect(items).toHaveLength(2);
  });

  it("still folds other calls of one tool into a run", () => {
    const items = buildTimelineItems([readFile("r1"), readFile("r2")]);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ type: "tool_group" });
  });

  it("keeps the boards of a finished turn in view below the reply", () => {
    const events: SandboxEvent[] = [
      {
        type: "user_message",
        content: "Mock up the settings page",
        messageId: "message-1",
        timestamp: 100,
      },
      readFile("r1"),
      saveBoard("a"),
      {
        type: "token",
        messageId: "message-1",
        content: "I drew the settings page.",
        sandboxId: "sandbox-1",
        timestamp: 180,
      },
      {
        type: "execution_complete",
        messageId: "message-1",
        success: true,
        sandboxId: "sandbox-1",
        timestamp: 181,
      },
    ];

    const items = buildSessionTimelineItems(events);

    const work = items.find((item) => item.type === "work_group");
    expect(work?.type === "work_group" && work.activity).toHaveLength(1);
    const reply = items.findIndex((item) => item.type === "single" && item.event.type === "token");
    const card = items.findIndex(
      (item) => item.type === "tool_group" && item.events[0].tool === "save-canvas-board"
    );
    expect(card).toBeGreaterThan(reply);
  });
});
