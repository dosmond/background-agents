import { describe, expect, it } from "vitest";

import type { TimelineEnvelope } from "./api-types";
import {
  buildThread,
  buildTimeline,
  latestUserMessageId,
  workSummary,
  type ThreadRow,
  type WorkRow,
} from "./timeline";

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
  it("marks a child session's result so it renders apart from a person's prompt", () => {
    const origin = {
      kind: "child_result",
      childSessionId: "child-1",
      childTitle: null,
      terminalMessageId: "cm1",
      outcome: "failed",
      personPrompted: false,
      truncated: false,
    };
    const [result, prompt] = buildTimeline([
      envelope({ type: "user_message", messageId: "m1", content: "[Child]", childResult: origin }),
      envelope({ type: "user_message", messageId: "m2", content: "Thanks" }),
    ]);
    expect(result).toMatchObject({
      kind: "user",
      childResult: { childName: "child-1", outcome: "failed" },
    });
    expect(prompt).not.toHaveProperty("childResult");
  });

  it("carries the images a prompt attached, skipping entries without an id", () => {
    const [withImages, plain] = buildTimeline([
      envelope({
        type: "user_message",
        messageId: "m1",
        content: "Look at this",
        attachments: [
          { attachmentId: "att-1", name: "shot.png", mimeType: "image/png" },
          { attachmentId: "att-2" },
          { name: "no-id.png" },
          null,
        ],
      }),
      envelope({ type: "user_message", messageId: "m2", content: "Thanks" }),
    ]);
    expect(withImages).toMatchObject({
      attachments: [
        { attachmentId: "att-1", name: "shot.png" },
        { attachmentId: "att-2", name: "Image" },
      ],
    });
    expect(plain).not.toHaveProperty("attachments");
  });

  it("marks a message from another session, or from a person, apart from a prompt", () => {
    const fromSession = {
      kind: "session_message",
      messageId: "sm1",
      sender: { kind: "session", sessionId: "s-1", title: "Write docs" },
      urgent: true,
    };
    const fromPerson = {
      kind: "session_message",
      messageId: "sm2",
      sender: { kind: "person", userId: "u-1" },
    };
    const [session, person, prompt] = buildTimeline([
      envelope({
        type: "user_message",
        messageId: "m1",
        content: "[M]",
        sessionMessage: fromSession,
      }),
      envelope({
        type: "user_message",
        messageId: "m2",
        content: "[P]",
        sessionMessage: fromPerson,
      }),
      envelope({ type: "user_message", messageId: "m3", content: "Thanks" }),
    ]);
    expect(session).toMatchObject({
      sessionMessage: { senderName: "Write docs", senderSessionId: "s-1", urgent: true },
    });
    expect(person).toMatchObject({ sessionMessage: { senderName: "you", urgent: false } });
    expect(person).not.toHaveProperty("sessionMessage.senderSessionId");
    expect(prompt).not.toHaveProperty("sessionMessage");
  });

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
      name: "Bash",
      label: "ls",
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
      { kind: "turn_end", messageId: "m1" },
      { kind: "error", message: "Rate limited" },
      { kind: "notice", message: "Pushed to agent/fix", tone: "success" },
    ]);
  });

  it("shows a stopped turn as stopped, not as an error", () => {
    const items = buildTimeline([
      envelope({
        type: "execution_complete",
        messageId: "m1",
        success: false,
        error: "Execution was stopped",
      }),
    ]);
    expect(items).toMatchObject([
      { kind: "turn_end", messageId: "m1" },
      { kind: "notice", message: "Stopped", tone: "info" },
    ]);
    expect(items.some((item) => item.kind === "error")).toBe(false);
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

  it("shows the files the agent uploaded, and keeps them out of the folded work", () => {
    const items = buildTimeline([
      envelope({
        type: "artifact",
        artifactType: "file",
        artifactId: "f1",
        url: "sessions/s/files/f1",
        metadata: { filename: "demo.mp4", sizeBytes: 1536, caption: " The demo " },
      }),
      envelope({ type: "artifact", artifactType: "file", artifactId: "f2", url: "" }),
      envelope({ type: "artifact", artifactType: "file", url: "" }),
    ]);
    expect(items).toMatchObject([
      {
        kind: "file",
        artifactId: "f1",
        filename: "demo.mp4",
        sizeBytes: 1536,
        caption: "The demo",
      },
      { kind: "file", artifactId: "f2", filename: "File", sizeBytes: null, caption: null },
    ]);
    expect(buildThread(items, { working: false })).toEqual(items);
  });
});

/** Events carry their timestamp in seconds. */
function at(seconds: number, event: Record<string, unknown>): TimelineEnvelope {
  return envelope({ ...event, timestamp: seconds });
}

function tool(seconds: number, messageId: string, callId: string, extra: Record<string, unknown>) {
  return at(seconds, { type: "tool_call", messageId, callId, ...extra });
}

function shape(rows: ThreadRow[]): string[] {
  return rows.map((row) => {
    switch (row.kind) {
      case "user":
        return `user:${row.content}`;
      case "assistant":
        return `text:${row.text}`;
      case "thought":
        return `thought:${row.text}`;
      case "work":
        return `work:${row.tools.length}${row.running ? ":running" : ""}`;
      default:
        return row.kind;
    }
  });
}

function work(rows: ThreadRow[], index = 0): WorkRow {
  const found = rows.filter((row): row is WorkRow => row.kind === "work")[index];
  if (!found) throw new Error("no work row");
  return found;
}

describe("buildThread", () => {
  const finishedTurn = [
    at(100, { type: "user_message", messageId: "m1", content: "Fix the bug" }),
    tool(101, "m1", "c1", { tool: "Read", args: { file_path: "src/app.ts" }, status: "completed" }),
    tool(102, "m1", "c2", { tool: "Grep", args: { pattern: "TODO" }, status: "completed" }),
    at(103, { type: "token", messageId: "m1", partId: "p1", content: "Found it, fixing now." }),
    tool(104, "m1", "c3", { tool: "Edit", args: { file_path: "src/app.ts" }, status: "completed" }),
    tool(105, "m1", "c4", { tool: "Bash", args: { command: "npm test" }, status: "error" }),
    at(110, { type: "artifact", artifactType: "pr", url: "https://example.test/pr/1" }),
    at(229, { type: "token", messageId: "m1", partId: "p2", content: "Done." }),
    at(230, { type: "execution_complete", messageId: "m1", success: true }),
  ];

  it("folds a finished turn's tool calls into one row and keeps everything else visible", () => {
    const rows = buildThread(buildTimeline(finishedTurn), { working: false });
    expect(shape(rows)).toEqual([
      "user:Fix the bug",
      "work:4",
      "text:Found it, fixing now.",
      "notice",
      "text:Done.",
    ]);
    const row = work(rows);
    expect(row).toMatchObject({ running: false, finished: 4, failed: 1, durationMs: 130_000 });
    expect(row.tools.map((call) => `${call.name} ${call.label}`)).toEqual([
      "Read app.ts",
      'Grep "TODO"',
      "Edit app.ts",
      "Bash npm test",
    ]);
    expect(rows.find((item) => item.kind === "notice")).toMatchObject({
      message: "Opened a pull request",
      url: "https://example.test/pr/1",
    });
    expect(workSummary(row)).toBe("Worked for 2m 10s · 4 tools");
  });

  it("gives each turn its own row", () => {
    const rows = buildThread(
      buildTimeline([
        ...finishedTurn,
        at(300, { type: "user_message", messageId: "m2", content: "Now the docs" }),
        tool(301, "m2", "c5", { tool: "Write", args: { file_path: "README.md" }, status: "done" }),
        at(305, { type: "execution_complete", messageId: "m2", success: true }),
      ]),
      { working: false }
    );
    expect(shape(rows).slice(5)).toEqual(["user:Now the docs", "work:1"]);
    expect(workSummary(work(rows, 1))).toBe("Worked for 5s · 1 tool");
  });

  it("shows the running turn's current call and finished count, at its latest call", () => {
    const rows = buildThread(
      buildTimeline([
        at(100, { type: "user_message", messageId: "m1", content: "Go" }),
        tool(101, "m1", "c1", { tool: "Read", args: { filePath: "a.ts" }, status: "completed" }),
        at(102, { type: "token", messageId: "m1", partId: "p1", content: "Running tests." }),
        tool(103, "m1", "c2", { tool: "bash", args: { command: "npm test" }, status: "running" }),
      ]),
      { working: true }
    );
    expect(shape(rows)).toEqual(["user:Go", "text:Running tests.", "work:2:running"]);
    const row = work(rows);
    expect(row).toMatchObject({ running: true, finished: 1, durationMs: undefined });
    expect(row.current).toMatchObject({ name: "Bash", label: "npm test" });
    // The key stays put when the turn finishes, so an expanded row stays expanded.
    expect(row.key).toBe("work:tool:c1");
  });

  it("keeps thoughts in the thread while the turn runs, then folds them in order", () => {
    const turn = [
      at(100, { type: "user_message", messageId: "m1", content: "Go" }),
      at(101, { type: "reasoning", messageId: "m1", partId: "r1", content: "I'm reading" }),
      at(102, { type: "reasoning", messageId: "m1", partId: "r1", content: "I'm reading a.ts." }),
      tool(103, "m1", "c1", { tool: "Read", args: { filePath: "a.ts" }, status: "completed" }),
      at(104, { type: "reasoning", messageId: "m1", partId: "r2", content: "Now the tests." }),
    ];
    const running = buildThread(buildTimeline(turn), { working: true });
    expect(shape(running)).toEqual([
      "user:Go",
      "thought:I'm reading a.ts.",
      "work:1:running",
      "thought:Now the tests.",
    ]);

    const finished = buildThread(
      buildTimeline([
        ...turn,
        at(109, { type: "token", messageId: "m1", partId: "p1", content: "Done." }),
        at(110, { type: "execution_complete", messageId: "m1", success: true }),
      ]),
      { working: false }
    );
    expect(shape(finished)).toEqual(["user:Go", "work:1", "text:Done."]);
    expect(work(finished).steps.map((step) => step.kind)).toEqual(["thought", "tool", "thought"]);
    expect(work(finished).key).toBe(work(running).key);
  });

  it("folds the thoughts of a finished turn that called no tools", () => {
    const rows = buildThread(
      buildTimeline([
        at(100, { type: "user_message", messageId: "m1", content: "Why?" }),
        at(101, { type: "reasoning", messageId: "m1", partId: "r1", content: "Considering." }),
        at(107, { type: "token", messageId: "m1", partId: "p1", content: "Because." }),
        at(108, { type: "execution_complete", messageId: "m1", success: true }),
      ]),
      { working: false }
    );
    expect(shape(rows)).toEqual(["user:Why?", "work:0", "text:Because."]);
    expect(workSummary(work(rows))).toBe("Thought for 8s");
  });

  it("treats an unfinished turn as done once the agent has stopped", () => {
    const rows = buildThread(
      buildTimeline([
        at(100, { type: "user_message", messageId: "m1", content: "Go" }),
        tool(101, "m1", "c1", { tool: "Read", args: { filePath: "a.ts" }, status: "running" }),
      ]),
      { working: false }
    );
    expect(work(rows)).toMatchObject({ running: false, durationMs: undefined });
    expect(workSummary(work(rows))).toBe("Ran 1 tool");
  });

  it("only the last turn can be running", () => {
    const rows = buildThread(
      buildTimeline([
        at(100, { type: "user_message", messageId: "m1", content: "One" }),
        tool(101, "m1", "c1", { tool: "Read", args: {}, status: "completed" }),
        at(200, { type: "user_message", messageId: "m2", content: "Two" }),
        tool(201, "m2", "c2", { tool: "Read", args: {}, status: "running" }),
      ]),
      { working: true }
    );
    expect(shape(rows)).toEqual(["user:One", "work:1", "user:Two", "work:1:running"]);
  });

  it("does not take another prompt's completion as this turn's", () => {
    const rows = buildThread(
      buildTimeline([
        at(100, { type: "user_message", messageId: "m2", content: "Two" }),
        tool(101, "m2", "c1", { tool: "Read", args: {}, status: "completed" }),
        at(102, { type: "execution_complete", messageId: "m1", success: true }),
      ]),
      { working: true }
    );
    expect(work(rows).running).toBe(true);
  });

  it("groups tool calls that come before the first prompt in view", () => {
    const rows = buildThread(
      buildTimeline([
        tool(101, "m0", "c1", { tool: "Read", args: {}, status: "completed" }),
        tool(102, "m0", "c2", { tool: "Read", args: {}, status: "completed" }),
        at(103, { type: "execution_complete", messageId: "m0", success: true }),
        at(104, { type: "user_message", messageId: "m1", content: "Next" }),
      ]),
      { working: false }
    );
    expect(shape(rows)).toEqual(["work:2", "user:Next"]);
    expect(work(rows).durationMs).toBeUndefined();
  });

  it("leaves turns without tool calls alone and keeps errors visible", () => {
    const rows = buildThread(
      buildTimeline([
        at(100, { type: "user_message", messageId: "m1", content: "Hi" }),
        at(101, { type: "token", messageId: "m1", content: "Hello!" }),
        at(102, { type: "execution_complete", messageId: "m1", success: false, error: "Boom" }),
      ]),
      { working: false }
    );
    expect(shape(rows)).toEqual(["user:Hi", "text:Hello!", "error"]);
  });
});

describe("ask-user questions", () => {
  const questions = [
    {
      question: "Which database should the cache use?",
      options: [{ label: "Postgres" }, { label: "Redis" }],
    },
  ];
  const askedTurn = [
    at(100, { type: "user_message", messageId: "m1", content: "Add a cache" }),
    tool(101, "m1", "c1", {
      tool: "Read",
      args: { file_path: "src/cache.ts" },
      status: "completed",
    }),
    tool(102, "m1", "ask", { tool: "ask-user", args: { questions }, status: "completed" }),
    at(103, { type: "token", messageId: "m1", partId: "p1", content: "One decision first." }),
    at(104, { type: "execution_complete", messageId: "m1", success: true }),
  ];

  it("shows the questions as their own row instead of folding them into the work", () => {
    const rows = buildThread(buildTimeline(askedTurn), { working: false });
    expect(rows.map((row) => row.kind)).toEqual(["user", "work", "question", "assistant"]);
    expect(work(rows).tools).toHaveLength(1);
    expect(rows[2]).toMatchObject({ kind: "question", messageId: "m1", questions });
  });

  it("keeps a call that failed or can't be shown as an ordinary tool", () => {
    const rows = buildThread(
      buildTimeline([
        at(100, { type: "user_message", messageId: "m1", content: "Add a cache" }),
        tool(101, "m1", "a1", { tool: "ask-user", args: { questions }, status: "error" }),
        tool(102, "m1", "a2", { tool: "ask-user", args: { questions: [] }, status: "completed" }),
      ]),
      { working: false }
    );
    expect(rows.map((row) => row.kind)).toEqual(["user", "work"]);
    expect(work(rows).tools).toHaveLength(2);
  });

  it("turns a question whose call later fails back into a tool row, in place", () => {
    const items = buildTimeline([
      at(100, { type: "user_message", messageId: "m1", content: "Add a cache" }),
      tool(101, "m1", "ask", { tool: "ask-user", args: { questions }, status: "running" }),
      tool(102, "m1", "ask", { tool: "ask-user", args: { questions }, status: "error" }),
    ]);
    expect(items.map((item) => item.kind)).toEqual(["user", "tool"]);
  });

  it("knows the turn of the newest message, which answers earlier questions", () => {
    expect(latestUserMessageId(buildTimeline(askedTurn))).toBe("m1");
    expect(
      latestUserMessageId(
        buildTimeline([
          ...askedTurn,
          at(200, { type: "user_message", messageId: "m2", content: "Redis" }),
        ])
      )
    ).toBe("m2");
    expect(latestUserMessageId([])).toBeNull();
  });
});

describe("canvas boards", () => {
  const saved = "Saved board b_12 (version 2): Settings · Empty state";
  const args = { path: "/tmp/canvas/settings.html", board: "b_12" };
  const prompt = at(100, { type: "user_message", messageId: "m1", content: "Mock up settings" });

  it("shows a completed save as a card of its own, outside the turn's work row", () => {
    const rows = buildThread(
      buildTimeline([
        prompt,
        tool(101, "m1", "c1", {
          tool: "Write",
          args: { file_path: "s.html" },
          status: "completed",
        }),
        tool(102, "m1", "c2", { tool: "save-canvas-board", args, status: "running" }),
        tool(103, "m1", "c2", {
          tool: "save-canvas-board",
          args,
          status: "completed",
          output: `${saved}\nReplaced version 1.`,
        }),
        at(104, { type: "execution_complete", messageId: "m1", success: true }),
      ]),
      { working: false }
    );
    expect(rows.map((row) => row.kind)).toEqual(["user", "work", "canvas"]);
    expect(work(rows).tools).toHaveLength(1);
    expect(rows[2]).toMatchObject({
      kind: "canvas",
      key: "tool:c2",
      boardId: "b_12",
      version: 2,
      name: "Settings · Empty state",
      // Where the call started, so the card does not move when it finishes.
      timestamp: 102,
    });
  });

  it("keeps a failed save as an ordinary tool row", () => {
    const items = buildTimeline([
      prompt,
      tool(101, "m1", "c1", {
        tool: "save-canvas-board",
        args,
        status: "error",
        output: "That file is too large. Split the screen into more boards.",
      }),
      tool(102, "m1", "c2", { tool: "save-canvas-board", args, status: "running" }),
      at(103, { type: "tool_result", messageId: "m1", callId: "c2", error: "Board not found" }),
    ]);
    expect(items.map((item) => item.kind)).toEqual(["user", "tool", "tool"]);
    expect(items[1]).toMatchObject({ name: "Save board", status: "error" });
    expect(items[2]).toMatchObject({ status: "error", output: "Board not found" });
  });

  it("turns the tool row into the card when its result arrives later", () => {
    const running = [prompt, tool(101, "m1", "c1", { tool: "save-canvas-board", args })];
    expect(buildTimeline(running).map((item) => item.kind)).toEqual(["user", "tool"]);

    const items = buildTimeline([
      ...running,
      at(105, { type: "tool_result", messageId: "m1", callId: "c1", result: saved }),
    ]);
    expect(items.map((item) => item.kind)).toEqual(["user", "canvas"]);
    expect(items[1]).toMatchObject({ key: "tool:c1", boardId: "b_12", version: 2, timestamp: 101 });
  });

  it("leaves the card alone when a later update carries no output, and undoes it on failure", () => {
    const done = [
      prompt,
      tool(101, "m1", "c1", {
        tool: "save-canvas-board",
        args,
        status: "completed",
        output: saved,
      }),
      tool(102, "m1", "c1", { tool: "save-canvas-board", args, status: "completed" }),
    ];
    expect(buildTimeline(done).map((item) => item.kind)).toEqual(["user", "canvas"]);
    expect(
      buildTimeline([
        ...done,
        tool(103, "m1", "c1", { tool: "save-canvas-board", args, status: "error" }),
      ]).map((item) => item.kind)
    ).toEqual(["user", "tool"]);
  });

  it("reads only this tool's results as boards", () => {
    const items = buildTimeline([
      prompt,
      tool(101, "m1", "c1", {
        tool: "bash",
        args: { command: "echo" },
        status: "completed",
        output: saved,
      }),
    ]);
    expect(items.map((item) => item.kind)).toEqual(["user", "tool"]);
  });
});
