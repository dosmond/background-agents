export type DiffLine =
  | { kind: "hunk"; text: string }
  | {
      kind: "add" | "remove" | "context";
      text: string;
      oldNumber: number | null;
      newNumber: number | null;
    }
  | { kind: "meta"; text: string };

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** Split a unified diff into rows with old/new line numbers, for rendering. */
export function parseUnifiedDiff(patch: string): DiffLine[] {
  const lines: DiffLine[] = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  for (const raw of patch.replace(/\n$/, "").split("\n")) {
    const hunk = HUNK.exec(raw);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      inHunk = true;
      lines.push({ kind: "hunk", text: raw });
      continue;
    }
    if (!inHunk) {
      lines.push({ kind: "meta", text: raw });
      continue;
    }
    if (raw.startsWith("+")) {
      lines.push({ kind: "add", text: raw.slice(1), oldNumber: null, newNumber: newLine++ });
    } else if (raw.startsWith("-")) {
      lines.push({ kind: "remove", text: raw.slice(1), oldNumber: oldLine++, newNumber: null });
    } else if (raw.startsWith("\\")) {
      lines.push({ kind: "meta", text: raw });
    } else {
      lines.push({
        kind: "context",
        text: raw.slice(1),
        oldNumber: oldLine++,
        newNumber: newLine++,
      });
    }
  }
  return lines;
}

/** The rows worth showing: the `diff --git`, `index` and `---`/`+++` preamble is dropped. */
export function visibleDiffLines(lines: readonly DiffLine[]): DiffLine[] {
  const firstHunk = lines.findIndex((line) => line.kind === "hunk");
  return firstHunk === -1 ? [...lines] : lines.slice(firstHunk);
}

/** Lines added and removed in a parsed diff. */
export function diffLineCounts(lines: readonly DiffLine[]): {
  additions: number;
  deletions: number;
} {
  let additions = 0;
  let deletions = 0;
  for (const line of lines) {
    if (line.kind === "add") additions++;
    else if (line.kind === "remove") deletions++;
  }
  return { additions, deletions };
}

/**
 * A hunk header in words: "@@ -20,4 +26,8 @@ export function isBlank()" reads "Line 26 · export
 * function isBlank()". Anything that is not a hunk header comes back unchanged.
 */
export function hunkLabel(header: string): string {
  const match = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@\s*(.*)$/.exec(header);
  if (!match) return header;
  const context = match[2].trim();
  return context ? `Line ${match[1]} · ${context}` : `Line ${match[1]}`;
}
