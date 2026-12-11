import { describe, expect, it } from "vitest";
import type { SandboxEvent } from "@/types/session";
import { deriveSubagents, formatSubagentElapsed } from "./subagents";

type SubagentEvent = Extract<SandboxEvent, { type: "subagent" }>;
type ToolCallEvent = Extract<SandboxEvent, { type: "tool_call" }>;

function report(taskCallId: string, overrides: Partial<SubagentEvent> = {}): SubagentEvent {
  return {
    type: "subagent",
    sandboxId: "sandbox-1",
    messageId: "message-1",
    taskCallId,
    phase: "started",
    status: "running",
    startedAtMs: 1_000,
    timestamp: 1,
    ...overrides,
  };
}

function taskCall(callId: string, overrides: Partial<ToolCallEvent> = {}): ToolCallEvent {
  return {
    type: "tool_call",
    sandboxId: "sandbox-1",
    messageId: "message-1",
    tool: "task",
    callId,
    args: { description: `call ${callId}`, subagent_type: "Explore" },
    status: "running",
    timestamp: 5,
    ...overrides,
  };
}

describe("deriveSubagents", () => {
  it("keeps the latest report per task call and fills gaps from the call's arguments", () => {
    const entries = deriveSubagents(
      [
        taskCall("a"),
        report("a"),
        report("a", { phase: "progress", toolUses: 2, lastToolName: "Read", timestamp: 2 }),
      ],
      { isProcessing: true }
    );
    expect(entries).toEqual([
      expect.objectContaining({
        taskCallId: "a",
        status: "running",
        description: "call a",
        subagentType: "Explore",
        toolUses: 2,
        lastToolName: "Read",
      }),
    ]);
  });

  it("lists running subagents first, oldest first, then finished ones, newest first", () => {
    const entries = deriveSubagents(
      [
        report("old-done", { status: "completed", phase: "finished", startedAtMs: 1 }),
        report("late-run", { startedAtMs: 30 }),
        report("new-done", { status: "failed", phase: "finished", startedAtMs: 20 }),
        report("early-run", { startedAtMs: 10 }),
      ],
      { isProcessing: true }
    );
    expect(entries.map((entry) => entry.taskCallId)).toEqual([
      "early-run",
      "late-run",
      "new-done",
      "old-done",
    ]);
  });

  it("falls back to task calls for runtimes that send no reports", () => {
    const entries = deriveSubagents(
      [
        taskCall("running"),
        taskCall("done", { status: "completed", timestamp: 3 }),
        taskCall("broke", { status: "error", timestamp: 4 }),
        // Nested subtask calls are activity, not subagents.
        taskCall("nested", { isSubtask: true, taskCallId: "running" }),
      ],
      { isProcessing: true }
    );
    expect(
      entries.map(({ taskCallId, status, startedAtMs }) => [taskCallId, status, startedAtMs])
    ).toEqual([
      ["running", "running", 5_000],
      ["broke", "failed", 4_000],
      ["done", "completed", 3_000],
    ]);
  });

  it("shows a foreground subagent still running after the session stopped as stopped", () => {
    const entries = deriveSubagents(
      [report("fore"), report("back", { background: true }), taskCall("call-only")],
      { isProcessing: false }
    );
    expect(Object.fromEntries(entries.map((entry) => [entry.taskCallId, entry.status]))).toEqual({
      fore: "stopped",
      back: "running",
      "call-only": "stopped",
    });
  });

  it("keeps the same call id in different messages apart", () => {
    const entries = deriveSubagents(
      [report("a"), report("a", { messageId: "message-2", startedAtMs: 2_000 })],
      { isProcessing: true }
    );
    expect(entries.map((entry) => entry.messageId)).toEqual(["message-1", "message-2"]);
  });
});

describe("formatSubagentElapsed", () => {
  it.each([
    [0, "0s"],
    [42_900, "42s"],
    [185_000, "3m 05s"],
    [3_720_000, "1h 02m"],
    [-5, "0s"],
  ])("formats %i ms as %s", (ms, label) => {
    expect(formatSubagentElapsed(ms)).toBe(label);
  });
});
