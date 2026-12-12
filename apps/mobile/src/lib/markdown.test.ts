import { describe, expect, it } from "vitest";

import { inlineText, parseInline, parseMarkdown, type Block } from "./markdown";

describe("parseMarkdown", () => {
  it("reads paragraphs, headings, lists, code fences, quotes and rules", () => {
    const blocks = parseMarkdown(
      [
        "## Summary",
        "",
        "First line",
        "continues here.",
        "",
        "- one",
        "- two",
        "  wrapped",
        "",
        "3. third",
        "4. fourth",
        "",
        "```ts",
        "const a = 1;",
        "",
        "const b = 2;",
        "```",
        "> quoted",
        "---",
      ].join("\n")
    );
    expect(blocks.map((block) => block.kind)).toEqual([
      "heading",
      "paragraph",
      "list",
      "list",
      "code",
      "quote",
      "rule",
    ]);
    expect(blocks[0]).toMatchObject({ level: 2, inlines: [{ kind: "text", text: "Summary" }] });
    expect(blocks[1]).toMatchObject({
      inlines: [{ kind: "text", text: "First line\ncontinues here." }],
    });
    expect(blocks[2]).toMatchObject({
      ordered: false,
      items: [[{ text: "one" }], [{ text: "two\nwrapped" }]],
    });
    expect(blocks[3]).toMatchObject({ ordered: true, start: 3 });
    expect(blocks[4]).toEqual({
      kind: "code",
      language: "ts",
      text: "const a = 1;\n\nconst b = 2;",
    });
  });

  it("keeps an unclosed fence's body as code to the end", () => {
    expect(parseMarkdown("```\nstill streaming")).toEqual([
      { kind: "code", language: null, text: "still streaming" },
    ]);
  });
});

describe("parseInline", () => {
  it("reads inline code, bold, italics and links", () => {
    expect(parseInline("Run `npm test` **now**, *please* — see [docs](https://x.test).")).toEqual([
      { kind: "text", text: "Run " },
      { kind: "code", text: "npm test" },
      { kind: "text", text: " " },
      { kind: "bold", children: [{ kind: "text", text: "now" }] },
      { kind: "text", text: ", " },
      { kind: "italic", children: [{ kind: "text", text: "please" }] },
      { kind: "text", text: " — see " },
      { kind: "link", url: "https://x.test", children: [{ kind: "text", text: "docs" }] },
      { kind: "text", text: "." },
    ]);
  });

  it("leaves snake_case words, lone asterisks and unclosed backticks as text", () => {
    expect(parseInline("set MAX_QUERY_LENGTH and a_b_c")).toEqual([
      { kind: "text", text: "set MAX_QUERY_LENGTH and a_b_c" },
    ]);
    expect(parseInline("2 * 3 * 4")).toEqual([{ kind: "text", text: "2 * 3 * 4" }]);
    expect(parseInline("a `half")).toEqual([{ kind: "text", text: "a `half" }]);
  });

  it("links bare URLs without trailing punctuation", () => {
    expect(parseInline("Open https://example.test/pr/1.")).toEqual([
      { kind: "text", text: "Open " },
      {
        kind: "link",
        url: "https://example.test/pr/1",
        children: [{ kind: "text", text: "https://example.test/pr/1" }],
      },
      { kind: "text", text: "." },
    ]);
  });
});

type Table = Extract<Block, { kind: "table" }>;

const cellTexts = (cells: Table["header"]) => cells.map((cell) => inlineText(cell));

describe("tables", () => {
  it("reads the tables agents write, with their rows and alignment", () => {
    const [heading, table, after] = parseMarkdown(
      [
        "### Where the time goes",
        "| Screen | Time to first content | Made up of |",
        "|---|---|---|",
        "| Me tab | 6.7s to first thumbnail | `auth.me`, then profile data |",
        "| Feed | 3.3s to first photo | feed data (1.3s) |",
        "",
        "Afterwards.",
      ].join("\n")
    );
    expect(heading.kind).toBe("heading");
    expect(table.kind).toBe("table");
    const { align, header, rows } = table as Table;
    expect(align).toEqual(["left", "left", "left"]);
    expect(cellTexts(header)).toEqual(["Screen", "Time to first content", "Made up of"]);
    expect(rows.map(cellTexts)).toEqual([
      ["Me tab", "6.7s to first thumbnail", "auth.me, then profile data"],
      ["Feed", "3.3s to first photo", "feed data (1.3s)"],
    ]);
    // Cell content is still read as inline Markdown.
    expect(rows[0][2][0]).toEqual({ kind: "code", text: "auth.me" });
    expect(after).toMatchObject({ kind: "paragraph" });
  });

  it("takes alignment from the delimiter row and works without outer pipes", () => {
    const [table] = parseMarkdown(["a | b | c", ":--- | :---: | ---:", "1 | 2 | 3"].join("\n"));
    expect((table as Table).align).toEqual(["left", "center", "right"]);
    expect(cellTexts((table as Table).rows[0])).toEqual(["1", "2", "3"]);
  });

  it("keeps an escaped pipe inside its cell", () => {
    const [table] = parseMarkdown(
      ["| Expr | Meaning |", "|---|---|", "| `a \\| b` | either |"].join("\n")
    );
    expect((table as Table).rows.map(cellTexts)).toEqual([["a | b", "either"]]);
  });

  it("pads short rows and drops extra cells so every row matches the header", () => {
    const [table] = parseMarkdown(["| A | B |", "|---|---|", "| 1 |", "| 1 | 2 | 3 |"].join("\n"));
    expect((table as Table).rows.map(cellTexts)).toEqual([
      ["1", ""],
      ["1", "2"],
    ]);
  });

  it("starts a table right after a paragraph line and ends it at a blank line", () => {
    const blocks = parseMarkdown(
      [
        "The request serves it:",
        "| Wait | Gap |",
        "|---|---|",
        "| URL | 417ms |",
        "",
        "| not | a table |",
      ].join("\n")
    );
    expect(blocks.map((block) => block.kind)).toEqual(["paragraph", "table", "paragraph"]);
  });

  it("leaves pipes that do not form a table as plain text", () => {
    expect(parseMarkdown("a | b\nstill a paragraph").map((block) => block.kind)).toEqual([
      "paragraph",
    ]);
    // Differing column counts, and a rule with no pipe, are not delimiter rows of this table.
    expect(parseMarkdown("| a | b |\n|---|").map((block) => block.kind)).toEqual(["paragraph"]);
    expect(parseMarkdown("Title\n---").map((block) => block.kind)).toEqual(["paragraph", "rule"]);
  });
});
