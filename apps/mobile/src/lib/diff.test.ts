import { describe, expect, it } from "vitest";

import { diffLineCounts, hunkLabel, parseUnifiedDiff, visibleDiffLines } from "./diff";

const PATCH = [
  "diff --git a/a.ts b/a.ts",
  "index 1..2 100644",
  "--- a/a.ts",
  "+++ b/a.ts",
  "@@ -1,3 +1,4 @@ export function a()",
  " keep",
  "-old",
  "+new",
  "+added",
  "\\ No newline at end of file",
].join("\n");

describe("parseUnifiedDiff", () => {
  it("numbers old and new lines from the hunk header", () => {
    const lines = parseUnifiedDiff(PATCH);
    expect(lines.filter((line) => line.kind !== "meta" && line.kind !== "hunk")).toEqual([
      { kind: "context", text: "keep", oldNumber: 1, newNumber: 1 },
      { kind: "remove", text: "old", oldNumber: 2, newNumber: null },
      { kind: "add", text: "new", oldNumber: null, newNumber: 2 },
      { kind: "add", text: "added", oldNumber: null, newNumber: 3 },
    ]);
  });
});

describe("visibleDiffLines", () => {
  it("drops the preamble before the first hunk but keeps later notes", () => {
    const lines = visibleDiffLines(parseUnifiedDiff(PATCH));
    expect(lines[0].kind).toBe("hunk");
    expect(lines[lines.length - 1]).toEqual({
      kind: "meta",
      text: "\\ No newline at end of file",
    });
  });
});

describe("diffLineCounts", () => {
  it("counts added and removed lines", () => {
    expect(diffLineCounts(parseUnifiedDiff(PATCH))).toEqual({ additions: 2, deletions: 1 });
  });
});

describe("hunkLabel", () => {
  it("reads the new start line and the enclosing context", () => {
    expect(hunkLabel("@@ -20,4 +26,8 @@ export function isBlank()")).toBe(
      "Line 26 · export function isBlank()"
    );
    expect(hunkLabel("@@ -1 +1 @@")).toBe("Line 1");
    expect(hunkLabel("not a hunk")).toBe("not a hunk");
  });
});
