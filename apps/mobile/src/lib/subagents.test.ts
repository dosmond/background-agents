import { describe, expect, it } from "vitest";

import {
  deriveSubagents,
  formatSubagentElapsed,
  subagentElapsedMs,
  subagentFeed,
  subagentKey,
  subagentResult,
  subagentSummary,
} from "./subagents";

function report(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: "subagent",
    sandboxId: "sb1",
    timestamp: 100,
    messageId: "m1",
    taskCallId: "t1",
    phase: "progress",
    status: "running",
    description: "Explore the repo",
    subagentType: "Explore",
    startedAtMs: 1_000,
    toolUses: 3,
    lastToolName: "Read",
    ...overrides,
  };
}

function toolCall(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: "tool_call",
    messageId: "m1",
    callId: "c1",
    tool: "Read",
    args: { file_path: "src/app.ts" },
    status: "completed",
    timestamp: 10,
    ...overrides,
  };
}

describe("deriveSubagents", () => {
  it("builds one entry per subagent from its report", () => {
    const [entry] = deriveSubagents([report()], { working: true });
    expect(entry).toEqual({
      key: subagentKey("m1", "t1"),
      messageId: "m1",
      taskCallId: "t1",
      status: "running",
      description: "Explore the repo",
      subagentType: "Explore",
      background: false,
      startedAtMs: 1_000,
      durationMs: null,
      toolUses: 3,
      lastToolName: "Read",
    });
  });

  it("keeps the newest report when the timeline and the events list disagree", () => {
    const entries = deriveSubagents(
      [
        report({ timestamp: 200, status: "completed", phase: "finished", durationMs: 5_000 }),
        report({ timestamp: 150, toolUses: 2 }),
      ],
      { working: true }
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].status).toBe("completed");
    expect(entries[0].durationMs).toBe(5_000);
  });

  it("shows a foreground subagent still marked running as stopped once the session is idle", () => {
    const [entry] = deriveSubagents([report()], { working: false });
    expect(entry.status).toBe("stopped");
  });

  it("keeps a background subagent running after the session goes idle", () => {
    const [entry] = deriveSubagents([report({ background: true })], { working: false });
    expect(entry.status).toBe("running");
    expect(entry.background).toBe(true);
  });

  it("lists running subagents first, longest running first, then finished, newest first", () => {
    const entries = deriveSubagents(
      [
        report({ taskCallId: "done-old", status: "completed", startedAtMs: 1_000 }),
        report({ taskCallId: "run-new", startedAtMs: 5_000 }),
        report({ taskCallId: "done-new", status: "failed", startedAtMs: 4_000 }),
        report({ taskCallId: "run-old", startedAtMs: 2_000 }),
      ],
      { working: true }
    );
    expect(entries.map((entry) => entry.taskCallId)).toEqual([
      "run-old",
      "run-new",
      "done-new",
      "done-old",
    ]);
  });

  it("fills a missing description and type from the task call", () => {
    const [entry] = deriveSubagents(
      [
        report({ description: undefined, subagentType: undefined }),
        toolCall({
          callId: "t1",
          tool: "task",
          args: { description: "Find the bug", subagent_type: "general-purpose" },
        }),
      ],
      { working: true }
    );
    expect(entry.description).toBe("Find the bug");
    expect(entry.subagentType).toBe("general-purpose");
  });

  it("falls back to top-level task calls when a runtime sends no reports", () => {
    const entries = deriveSubagents(
      [
        toolCall({
          callId: "t1",
          tool: "task",
          status: "running",
          timestamp: 50,
          args: { description: "Search" },
        }),
        toolCall({ callId: "t2", tool: "Task", status: "completed", timestamp: 40 }),
        toolCall({ callId: "t3", tool: "task", status: "error", timestamp: 30 }),
        // A subagent's own call and an ordinary call are not subagents.
        toolCall({ callId: "t4", tool: "task", isSubtask: true, taskCallId: "t1" }),
        toolCall({ callId: "c9", tool: "Read" }),
      ],
      { working: true }
    );
    expect(entries.map((entry) => [entry.taskCallId, entry.status])).toEqual([
      ["t1", "running"],
      ["t2", "completed"],
      ["t3", "failed"],
    ]);
    expect(entries[0].startedAtMs).toBe(50_000);
    expect(entries[0].description).toBe("Search");
  });

  it("shows a fallback task call still running as stopped once the session is idle", () => {
    const [entry] = deriveSubagents([toolCall({ callId: "t1", tool: "task", status: "running" })], {
      working: false,
    });
    expect(entry.status).toBe("stopped");
  });

  it("prefers the report over the task call for the same subagent", () => {
    const entries = deriveSubagents(
      [toolCall({ callId: "t1", tool: "task", status: "completed" }), report()],
      { working: true }
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].status).toBe("running");
  });

  it("ignores other events", () => {
    expect(
      deriveSubagents([{ type: "token", content: "hi", messageId: "m1" }], { working: true })
    ).toEqual([]);
  });
});

describe("subagentFeed", () => {
  const events = [
    toolCall({ callId: "t1", tool: "task", status: "completed", output: "  Found it.\n" }),
    toolCall({ callId: "a", isSubtask: true, taskCallId: "t1", timestamp: 11, status: "running" }),
    toolCall({
      callId: "b",
      isSubtask: true,
      taskCallId: "t1",
      timestamp: 12,
      tool: "Bash",
      args: { command: "npm test" },
    }),
    // The same call, finished, with its output.
    toolCall({
      callId: "a",
      isSubtask: true,
      taskCallId: "t1",
      timestamp: 13,
      output: "file contents",
    }),
    // Another subagent's call and a top-level call.
    toolCall({ callId: "x", isSubtask: true, taskCallId: "t2", timestamp: 11 }),
    toolCall({ callId: "y", timestamp: 11 }),
  ];

  it("keeps only the subagent's own calls, oldest first, each at its latest state", () => {
    const feed = subagentFeed(events, "t1");
    expect(feed.tools.map((tool) => [tool.key, tool.name, tool.label, tool.status])).toEqual([
      ["tool:a", "Read", "app.ts", "done"],
      ["tool:b", "Bash", "npm test", "done"],
    ]);
    expect(feed.tools[0].output).toBe("file contents");
    expect(feed.tools[0].timestamp).toBe(11);
  });

  it("finds the task call and its output as the result", () => {
    const feed = subagentFeed(events, "t1");
    expect(feed.taskCall?.callId).toBe("t1");
    expect(subagentResult(feed)).toBe("Found it.");
  });

  it("has no result until the task call has output", () => {
    const feed = subagentFeed([toolCall({ callId: "t1", tool: "task", status: "running" })], "t1");
    expect(subagentResult(feed)).toBeNull();
    expect(subagentResult(subagentFeed([], "t1"))).toBeNull();
  });
});

describe("subagentSummary", () => {
  it("counts subagents and child sessions, and how many run", () => {
    const subagents = deriveSubagents(
      [report({ taskCallId: "a" }), report({ taskCallId: "b", status: "completed" })],
      { working: true }
    );
    expect(subagentSummary(subagents, [{ status: "active" }])).toBe("3 subagents · 2 running");
    expect(subagentSummary(subagents.slice(1), [])).toBe("1 subagent");
  });
});

describe("elapsed time", () => {
  it("ticks from the start while running and uses the reported duration once finished", () => {
    const [running] = deriveSubagents([report({ startedAtMs: 1_000 })], { working: true });
    expect(subagentElapsedMs(running, 66_000)).toBe(65_000);
    const [done] = deriveSubagents([report({ status: "completed", durationMs: 7_000 })], {
      working: true,
    });
    expect(subagentElapsedMs(done, 66_000)).toBe(7_000);
  });

  it("formats compactly", () => {
    expect(formatSubagentElapsed(42_000)).toBe("42s");
    expect(formatSubagentElapsed(185_000)).toBe("3m 05s");
    expect(formatSubagentElapsed(3_720_000)).toBe("1h 02m");
  });
});
