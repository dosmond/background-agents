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

describe("files the agent uploaded", () => {
  const base = { messageId: "message-1", sandboxId: "sandbox-1" };
  const file = (artifactId?: string): SandboxEvent => ({
    ...base,
    type: "artifact",
    artifactType: "file",
    artifactId,
    url: "sessions/s1/files/f1",
    timestamp: 104,
  });

  it("stay in view below the reply once the turn completes", () => {
    const items = buildSessionTimelineItems([
      { type: "user_message", content: "Send it", messageId: "message-1", timestamp: 100 },
      file("f1"),
      file(),
      readFile("c1"),
      { ...base, type: "token", content: "Here it is.", timestamp: 107 },
      { ...base, type: "execution_complete", success: true, timestamp: 110 },
    ]);
    expect(items.map((item) => (item.type === "single" ? item.event.type : item.type))).toEqual([
      "user_message",
      "work_group",
      "token",
      "artifact",
      "execution_complete",
    ]);
  });
});

describe("the agent's thinking and text between tool calls", () => {
  const base = { messageId: "message-1", sandboxId: "sandbox-1" };
  const prompt: SandboxEvent = {
    type: "user_message",
    content: "Fix it",
    messageId: "message-1",
    timestamp: 100,
  };
  const thought = (partId: string, content: string, timestamp: number): SandboxEvent => ({
    ...base,
    type: "reasoning",
    partId,
    content,
    timestamp,
  });
  const text = (partId: string, content: string, timestamp: number): SandboxEvent => ({
    ...base,
    type: "token",
    partId,
    content,
    timestamp,
  });
  const turn = [
    prompt,
    thought("r1", "Reading", 101),
    readFile("c1"),
    thought("r1", "Reading the config.", 106),
    text("t1", "Found it.", 107),
    readFile("c2"),
    text("t2", "Fixed.", 109),
  ];
  const labels = (events: SandboxEvent[]) =>
    buildSessionTimelineItems(events).map((item) =>
      item.type === "single" && (item.event.type === "token" || item.event.type === "reasoning")
        ? item.event.content
        : item.type
    );

  it("shows each part's latest text where it began while the turn runs", () => {
    expect(labels(turn)).toEqual([
      "single",
      "Reading the config.",
      "tool_group",
      "Found it.",
      "tool_group",
      "Fixed.",
    ]);
  });

  it("folds everything before the final reply once the turn completes", () => {
    const items = labels([
      ...turn,
      { ...base, type: "execution_complete", success: true, timestamp: 110 },
    ]);
    expect(items).toEqual(["single", "work_group", "Fixed.", "single"]);
  });
});
