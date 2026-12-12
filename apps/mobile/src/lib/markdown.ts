/**
 * A small Markdown reader for agent replies: enough to render what agents actually write
 * (paragraphs, headings, lists, tables, fenced code, quotes, inline code, bold, italics and links)
 * without a dependency. Anything it does not recognise stays as plain text, so nothing is lost.
 */

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "bold"; children: Inline[] }
  | { kind: "italic"; children: Inline[] }
  | { kind: "link"; url: string; children: Inline[] };

export type Block =
  | { kind: "paragraph"; inlines: Inline[] }
  | { kind: "heading"; level: number; inlines: Inline[] }
  | { kind: "list"; ordered: boolean; start: number; items: Inline[][] }
  | { kind: "code"; language: string | null; text: string }
  | { kind: "quote"; inlines: Inline[] }
  | {
      kind: "table";
      align: TableAlign[];
      header: Inline[][];
      /** Every row has exactly one cell per header column. */
      rows: Inline[][][];
    }
  | { kind: "rule" };

export type TableAlign = "left" | "center" | "right";

const FENCE = /^\s*(```|~~~)\s*([\w+-]*)\s*$/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const ORDERED = /^\s*(\d{1,9})[.)]\s+(.*)$/;
const QUOTE = /^\s*>\s?(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TABLE_DELIMITER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/** The cells of one table row: split on pipes that are not escaped, without the outer pipes. */
function splitTableRow(line: string): string[] {
  const text = line.trim().replace(/^\|/, "");
  const cells: string[] = [];
  let cell = "";
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === "\\" && text[index + 1] === "|") {
      cell += "|";
      index++;
    } else if (char === "|") {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += char;
    }
  }
  cells.push(cell.trim());
  // A closing pipe leaves an empty cell after it; an escaped one does not.
  if (/(^|[^\\])\|$/.test(text)) cells.pop();
  return cells;
}

function tableAlignment(cell: string): TableAlign {
  const left = cell.startsWith(":");
  const right = cell.endsWith(":");
  return left && right ? "center" : right ? "right" : "left";
}

/** Whether `header` and the line after it open a table: a delimiter row with as many columns. */
function startsTable(header: string, delimiter: string | undefined): boolean {
  if (delimiter === undefined || !header.includes("|") || !delimiter.includes("|")) return false;
  if (!TABLE_DELIMITER.test(delimiter)) return false;
  return splitTableRow(header).length === splitTableRow(delimiter).length;
}

/** The text of inline content with the formatting taken off, for measuring and labels. */
export function inlineText(inlines: readonly Inline[]): string {
  return inlines
    .map((inline) =>
      inline.kind === "text" || inline.kind === "code" ? inline.text : inlineText(inline.children)
    )
    .join("");
}

/** Split text into blocks. */
export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push({ kind: "paragraph", inlines: parseInline(paragraph.join("\n")) });
      paragraph = [];
    }
  };

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];

    const fence = FENCE.exec(line);
    if (fence) {
      flushParagraph();
      const body: string[] = [];
      index++;
      while (index < lines.length && !lines[index].trim().startsWith(fence[1])) {
        body.push(lines[index]);
        index++;
      }
      blocks.push({ kind: "code", language: fence[2] || null, text: body.join("\n") });
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      continue;
    }

    if (startsTable(line, lines[index + 1])) {
      flushParagraph();
      const align = splitTableRow(lines[index + 1]).map(tableAlignment);
      const header = splitTableRow(line).map((cell) => parseInline(cell));
      const rows: Inline[][][] = [];
      index += 2;
      while (index < lines.length && lines[index].trim() && lines[index].includes("|")) {
        const cells = splitTableRow(lines[index]);
        rows.push(align.map((_, column) => parseInline(cells[column] ?? "")));
        index++;
      }
      index--;
      blocks.push({ kind: "table", align, header, rows });
      continue;
    }

    if (RULE.test(line)) {
      flushParagraph();
      blocks.push({ kind: "rule" });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      flushParagraph();
      blocks.push({
        kind: "heading",
        level: heading[1].length,
        inlines: parseInline(heading[2]),
      });
      continue;
    }

    const bullet = BULLET.exec(line);
    const ordered = ORDERED.exec(line);
    if (bullet || ordered) {
      flushParagraph();
      const isOrdered = !bullet;
      const items: string[] = [];
      const start = ordered && !bullet ? Number(ordered[1]) : 1;
      while (index < lines.length) {
        const current = lines[index];
        const match = isOrdered ? ORDERED.exec(current) : BULLET.exec(current);
        if (match) {
          items.push(isOrdered ? match[2] : match[1]);
        } else if (current.trim() && /^\s{2,}/.test(current) && items.length) {
          // A wrapped or nested continuation line joins the item above it.
          items[items.length - 1] += `\n${current.trim()}`;
        } else {
          break;
        }
        index++;
      }
      index--;
      blocks.push({
        kind: "list",
        ordered: isOrdered,
        start,
        items: items.map((item) => parseInline(item)),
      });
      continue;
    }

    const quote = QUOTE.exec(line);
    if (quote) {
      flushParagraph();
      const body: string[] = [quote[1]];
      while (index + 1 < lines.length && QUOTE.test(lines[index + 1])) {
        index++;
        body.push(QUOTE.exec(lines[index])![1]);
      }
      blocks.push({ kind: "quote", inlines: parseInline(body.join("\n")) });
      continue;
    }

    paragraph.push(line);
  }
  flushParagraph();
  return blocks;
}

/** Split one block's text into styled runs. */
export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let buffer = "";
  const pushText = () => {
    if (buffer) out.push({ kind: "text", text: buffer });
    buffer = "";
  };

  let index = 0;
  while (index < text.length) {
    const char = text[index];

    if (char === "\\" && index + 1 < text.length && /[\\`*_[\]()#>-]/.test(text[index + 1])) {
      buffer += text[index + 1];
      index += 2;
      continue;
    }

    if (char === "`") {
      const run = /^`+/.exec(text.slice(index))![0];
      const end = text.indexOf(run, index + run.length);
      if (end !== -1) {
        pushText();
        out.push({ kind: "code", text: text.slice(index + run.length, end).trim() || " " });
        index = end + run.length;
        continue;
      }
    }

    if (char === "*" || char === "_") {
      const double = text.startsWith(char.repeat(2), index);
      const marker = double ? char.repeat(2) : char;
      const end = findClosing(text, marker, index + marker.length);
      // `snake_case` words are not emphasis: an underscore must not sit inside a word.
      const wordBound =
        char === "*" ||
        ((index === 0 || !/\w/.test(text[index - 1])) &&
          (end === -1 ||
            end + marker.length >= text.length ||
            !/\w/.test(text[end + marker.length])));
      if (end !== -1 && wordBound && !/\s/.test(text[index + marker.length] ?? " ")) {
        pushText();
        const children = parseInline(text.slice(index + marker.length, end));
        out.push(double ? { kind: "bold", children } : { kind: "italic", children });
        index = end + marker.length;
        continue;
      }
    }

    if (char === "[") {
      const link = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(text.slice(index));
      if (link) {
        pushText();
        out.push({ kind: "link", url: link[2], children: parseInline(link[1]) });
        index += link[0].length;
        continue;
      }
    }

    if (char === "h" && (index === 0 || /[\s(]/.test(text[index - 1]))) {
      const bare = /^https?:\/\/[^\s)<>]+[^\s)<>.,;:!?'"]/.exec(text.slice(index));
      if (bare) {
        pushText();
        out.push({ kind: "link", url: bare[0], children: [{ kind: "text", text: bare[0] }] });
        index += bare[0].length;
        continue;
      }
    }

    buffer += char;
    index++;
  }
  pushText();
  return out;
}

/** Where `marker` closes, not counting a marker directly after whitespace. */
function findClosing(text: string, marker: string, from: number): number {
  let index = text.indexOf(marker, from);
  while (index !== -1) {
    if (index > from && !/\s/.test(text[index - 1])) {
      // `**` must not be read as the close of a single `*`.
      if (marker.length === 1 && text[index + 1] === marker) {
        index = text.indexOf(marker, index + 2);
        continue;
      }
      return index;
    }
    index = text.indexOf(marker, index + marker.length);
  }
  return -1;
}
