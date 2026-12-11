import { describe, expect, it } from "vitest";

import { parseInline, parseMarkdown } from "./markdown";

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
