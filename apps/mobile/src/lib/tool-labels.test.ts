import { describe, expect, it } from "vitest";

import {
  basename,
  formatDuration,
  outputPreview,
  parseMcpToolName,
  TOOL_LABEL_MAX_CHARS,
  toolLabel,
  truncateLabel,
} from "./tool-labels";

describe("toolLabel", () => {
  it("names files by their basename, in either harness's spelling", () => {
    expect(toolLabel("Edit", { file_path: "/workspace/repo/src/lib/app.ts" })).toEqual({
      name: "Edit",
      label: "app.ts",
    });
    expect(toolLabel("edit", { filePath: "src/app.ts" })).toEqual({
      name: "Edit",
      label: "app.ts",
    });
    expect(toolLabel("Write", { file_path: "docs/README.md" })).toEqual({
      name: "Write",
      label: "README.md",
    });
    expect(toolLabel("read", { filePath: "a/b/c.json" })).toEqual({
      name: "Read",
      label: "c.json",
    });
    expect(toolLabel("NotebookEdit", { notebook_path: "n/x.ipynb" })).toEqual({
      name: "NotebookEdit",
      label: "x.ipynb",
    });
    expect(toolLabel("MultiEdit", { file_path: "a.ts", edits: [{}, {}] })).toEqual({
      name: "Edit",
      label: "a.ts (2 edits)",
    });
    expect(toolLabel("Read", {})).toEqual({ name: "Read", label: "file" });
  });

  it("cuts a long command to one short line", () => {
    const { name, label } = toolLabel("Bash", {
      command:
        "cd packages/control-plane && npm run test:integration -- --reporter=verbose\necho done",
    });
    expect(name).toBe("Bash");
    expect(label.length).toBeLessThanOrEqual(TOOL_LABEL_MAX_CHARS);
    expect(label).toBe("cd packages/control-plane && npm run te…");
    expect(toolLabel("bash", { command: "ls" }).label).toBe("ls");
  });

  it("shows search patterns", () => {
    expect(toolLabel("Grep", { pattern: "TODO\\(" })).toEqual({ name: "Grep", label: '"TODO\\("' });
    expect(toolLabel("glob", { pattern: "**/*.tsx" })).toEqual({ name: "Glob", label: "**/*.tsx" });
    expect(toolLabel("WebSearch", { query: "expo router" })).toEqual({
      name: "WebSearch",
      label: '"expo router"',
    });
  });

  it("labels a subagent task with its description", () => {
    expect(
      toolLabel("task", { description: "Audit the auth flow", prompt: "Long prompt…" })
    ).toEqual({ name: "Task", label: "Audit the auth flow" });
  });

  it("summarizes structured tools", () => {
    expect(toolLabel("TodoWrite", { todos: [{}, {}, {}] }).label).toBe("3 items");
    expect(toolLabel("AskUserQuestion", { questions: [{}] }).label).toBe("1 question");
    expect(toolLabel("TaskUpdate", { subject: "Ship it", status: "done" }).label).toBe(
      "Ship it (done)"
    );
    expect(toolLabel("WebFetch", { url: "https://docs.expo.dev/router" }).label).toBe(
      "docs.expo.dev/router"
    );
    expect(
      toolLabel("apply_patch", { patchText: "*** Begin Patch\n*** Update File: src/a.ts\n" })
    ).toEqual({ name: "Apply Patch", label: "Update a.ts" });
    expect(
      toolLabel("apply_patch", {
        changes: [
          { path: "a.ts", kind: { type: "add" } },
          { path: "b.ts", kind: { type: "delete" } },
        ],
      }).label
    ).toBe("2 files");
  });

  it("records a sent message as a quiet line naming the recipient", () => {
    expect(toolLabel("send-message", { sessionId: "s-2", text: "hi" })).toEqual({
      name: "Sent a message",
      label: "to s-2",
    });
    expect(toolLabel("send-message", {})).toEqual({
      name: "Sent a message",
      label: "to a session",
    });
  });

  it("names the canvas tools by what they do to which board", () => {
    expect(
      toolLabel("save-canvas-board", { path: "/tmp/canvas/settings.html", name: "Settings" })
    ).toEqual({ name: "Save board", label: "Settings" });
    // Changing a board needs only its id and file.
    expect(
      toolLabel("save-canvas-board", { path: "/tmp/canvas/settings.html", board: "b_12" })
    ).toEqual({ name: "Save board", label: "settings.html" });
    expect(toolLabel("save-canvas-board", {})).toEqual({ name: "Save board", label: "board" });
    expect(toolLabel("get-canvas", {})).toEqual({ name: "Read canvas", label: "All boards" });
    expect(toolLabel("get-canvas", { board: "b_12", include_html: true })).toEqual({
      name: "Read canvas",
      label: "b_12",
    });
    expect(toolLabel("remove-canvas-board", { board: "b_12" })).toEqual({
      name: "Remove board",
      label: "b_12",
    });
  });

  it("names MCP tools by server and tool", () => {
    expect(toolLabel("mcp__github__create_issue", { title: "Bug" })).toEqual({
      name: "github: create_issue",
      label: "Bug",
    });
    expect(parseMcpToolName("mcp__broken")).toBeNull();
  });

  it("falls back to the first descriptive argument for other tools", () => {
    expect(toolLabel("custom_tool", { count: 3, query: "find things" })).toEqual({
      name: "custom_tool",
      label: "find things",
    });
    expect(toolLabel("custom_tool", {})).toEqual({ name: "custom_tool", label: "" });
    expect(toolLabel("custom_tool", undefined).label).toBe("");
  });
});

describe("helpers", () => {
  it("basename keeps the last segment", () => {
    expect(basename("a/b/c.ts")).toBe("c.ts");
    expect(basename("c.ts")).toBe("c.ts");
    expect(basename("a/b/")).toBe("b");
  });

  it("truncateLabel keeps the first line", () => {
    expect(truncateLabel("  one\ntwo")).toBe("one");
    expect(truncateLabel("abcdefghij", 5)).toBe("abcd…");
  });

  it("formatDuration matches the web app's work groups, compactly", () => {
    expect(formatDuration(400)).toBe("<1s");
    expect(formatDuration(45_000)).toBe("45s");
    expect(formatDuration(130_000)).toBe("2m 10s");
    expect(formatDuration(3_780_000)).toBe("1h 3m 0s");
  });

  it("outputPreview caps lines and characters", () => {
    const output = Array.from({ length: 30 }, (_, index) => `line ${index + 1}`).join("\n");
    expect(outputPreview(output, 12)).toEqual({
      text: output.split("\n").slice(0, 12).join("\n"),
      hiddenLines: 18,
    });
    expect(outputPreview("short\n\n")).toEqual({ text: "short", hiddenLines: 0 });
    const wide = outputPreview("x".repeat(5000), 12, 100);
    expect(wide.text).toHaveLength(101);
    expect(wide.hiddenLines).toBe(0);
  });
});
