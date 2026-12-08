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
