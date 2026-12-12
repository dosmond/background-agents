import { describe, expect, it } from "vitest";

import {
  BOARD_ESCAPE,
  BOARD_LINKS,
  BOARD_PROBE,
  boardCsp,
  boardDocument,
  boardInnerDocument,
  boardParts,
  parseSavedCanvasBoard,
  readingOrder,
} from "./canvas";

// These repeat the cases of `packages/shared/src/canvas/*.test.ts`, so the mirror is held to the
// same behaviour as the code it copies.

const live = { scheme: "light", title: "Board" } as const;

describe("boardCsp", () => {
  it("allows no origin, so a board can load nothing over the network", () => {
    for (const policy of [boardCsp(true), boardCsp(false)]) {
      expect(policy).toContain("default-src 'none'");
      expect(policy).toContain("connect-src 'none'");
      expect(policy).toContain("form-action 'none'");
      expect(policy).toContain("frame-src 'none'");
      expect(policy).not.toMatch(/https?:|\*|'self'/);
    }
  });

  it("runs inline scripts only in a live board", () => {
    expect(boardCsp(true)).toContain("script-src 'unsafe-inline'");
    expect(boardCsp(false)).toContain("script-src 'none'");
  });
});

describe("boardParts", () => {
  it("splits a whole document into head and body", () => {
    expect(
      boardParts(
        "<!doctype html><html><head><style>p{}</style></head><body class=x><p>Hi</p></body></html>"
      )
    ).toEqual({ head: "<style>p{}</style>", bodyAttributes: " class=x", body: "<p>Hi</p>" });
  });

  it("reads a fragment as the body", () => {
    expect(boardParts("<div>One</div>")).toEqual({
      head: "",
      bodyAttributes: "",
      body: "<div>One</div>",
    });
  });
});

describe("boardInnerDocument", () => {
  it("puts the policy before anything the board wrote", () => {
    const doc = boardInnerDocument(
      "<html><head><style>p{}</style></head><body class=x><p>Hi</p></body></html>",
      live
    );
    expect(doc.indexOf("Content-Security-Policy")).toBeGreaterThan(-1);
    expect(doc.indexOf("Content-Security-Policy")).toBeLessThan(doc.indexOf("p{}"));
    expect(doc).toContain("<body class=x><p>Hi</p>");
  });

  it("runs nothing in a still board", () => {
    const doc = boardInnerDocument(
      '<button onclick="go()">Go</button><script>steal()</script><a href="javascript:x()">x</a><script src=x>',
      { scheme: "dark", title: "Board", still: true }
    );
    expect(doc).not.toContain("steal()");
    expect(doc).not.toContain("onclick");
    expect(doc).not.toContain("javascript:");
    expect(doc).not.toContain("<script");
    expect(doc).toContain("script-src 'none'");
    expect(doc).toContain('class="dark"');
  });

  it("opens a board at a start point", () => {
    expect(boardInnerDocument("<p></p>", { ...live, hash: "status-menu" })).toContain(
      'location.hash="#status-menu"'
    );
    expect(boardInnerDocument("<p></p>", { ...live, hash: "#status-menu" })).toContain(
      'location.hash="#status-menu"'
    );
  });

  it("cannot have its start script ended by the hash", () => {
    const doc = boardInnerDocument("<p></p>", { ...live, hash: "</script><script>alert(1)" });
    expect(doc).not.toContain("</script><script>alert(1)");
  });

  it("carries the element probe in live boards only, and the probe parses", () => {
    expect(boardInnerDocument("<p></p>", live)).toContain("canvasProbe");
    expect(boardInnerDocument("<p></p>", { ...live, still: true })).not.toContain("canvasProbe");
    expect(() => new Function(BOARD_PROBE)).not.toThrow();
  });

  it("passes Escape pressed inside a live board up to the canvas", () => {
    expect(boardInnerDocument("<p></p>", live)).toContain(BOARD_ESCAPE);
    expect(boardInnerDocument("<p></p>", { ...live, still: true })).not.toContain(BOARD_ESCAPE);

    const sent: unknown[] = [];
    let onKey: (event: unknown) => void = () => {};
    new Function("addEventListener", "top", BOARD_ESCAPE)(
      (_type: string, listener: (event: unknown) => void) => (onKey = listener),
      { postMessage: (message: unknown) => sent.push(message) }
    );
    onKey({ key: "Escape", defaultPrevented: false });
    onKey({ key: "Escape", defaultPrevented: true });
    onKey({ key: "Enter", defaultPrevented: false });
    expect(sent).toEqual([{ canvasEscape: true }]);
  });

  it("keeps a live board's links inside the page", () => {
    expect(boardInnerDocument("<p></p>", live)).toContain(BOARD_LINKS);
    expect(boardInnerDocument("<p></p>", { ...live, still: true })).not.toContain(BOARD_LINKS);

    const location = { hash: "" };
    let onClick: (event: unknown) => void = () => {};
    new Function("addEventListener", "location", BOARD_LINKS)(
      (_type: string, listener: (event: unknown) => void) => (onClick = listener),
      location
    );
    const click = (href: string | null, defaultPrevented = false) => {
      const event = {
        defaultPrevented,
        prevented: false,
        target: { closest: () => (href === null ? null : { getAttribute: () => href }) },
        preventDefault() {
          this.prevented = true;
        },
      };
      onClick(event);
      return event.prevented;
    };

    // A hash moves the page; the browser following it would load another document over the board.
    expect(click("#payment")).toBe(true);
    expect(location.hash).toBe("#payment");
    // Any other address would replace the board with a page the frame blocks.
    expect(click("https://example.com/next")).toBe(true);
    expect(click("/settings")).toBe(true);
    expect(location.hash).toBe("#payment");
    // The board's own handling comes first, and a click on anything else is left alone.
    expect(click("#done", true)).toBe(false);
    expect(click("javascript:void 0")).toBe(false);
    expect(click(null)).toBe(false);
    expect(location.hash).toBe("#payment");
  });
});

describe("boardDocument", () => {
  it("wraps the board in a sandboxed frame that cannot navigate or frame anything", () => {
    const doc = boardDocument("<p>x</p>", { scheme: "light", title: 'A "board" <b>' });
    expect(doc.indexOf("Content-Security-Policy")).toBeLessThan(doc.indexOf("<iframe"));
    expect(doc).toContain("frame-src 'none'");
    expect(doc).toContain('sandbox="allow-scripts"');
    expect(doc).not.toContain("allow-same-origin");
    expect(doc).toContain("A &quot;board&quot; &lt;b&gt;");
  });

  it("gives a still board a frame that runs nothing", () => {
    const doc = boardDocument("<script>x()</script>", { ...live, still: true });
    expect(doc).toContain('sandbox=""');
    expect(doc).not.toContain("x()");
  });

  it("keeps the board's markup inside the frame's srcdoc attribute", () => {
    const doc = boardDocument('<p title="a">"quoted" &amp; <b>bold</b></p>', live);
    const srcdoc = /srcdoc="([^"]*)"/.exec(doc)?.[1] ?? "";
    expect(srcdoc).toContain("&lt;p title=&quot;a&quot;&gt;");
    expect(doc.slice(doc.indexOf("srcdoc=")).match(/<p /)).toBeNull();
  });

  it("lays a board out at its own size for a viewer that shows it as the whole page", () => {
    const doc = boardDocument("<p>x</p>", { ...live, ownSize: { width: 1440, height: 900 } });
    expect(doc).toContain('<meta name="viewport" content="width=1440">');
    expect(doc).toContain("width:1440px;height:900px");
  });
});

describe("parseSavedCanvasBoard", () => {
  it("reads the board from the first line of the result", () => {
    expect(
      parseSavedCanvasBoard("Saved board b_12 (version 2): Settings · Empty state\nMore detail")
    ).toEqual({ boardId: "b_12", version: 2, name: "Settings · Empty state" });
  });

  it.each([
    undefined,
    null,
    "",
    "Failed to save board: too large",
    "saved board b_12 (version 2): Name",
    "Saved board b_12 (version two): Name",
    "Saved board b_12 (version 2):",
    "Note\nSaved board b_12 (version 2): Name",
  ])("reads nothing from %j", (output) => {
    expect(parseSavedCanvasBoard(output)).toBeNull();
  });
});

function board(id: string, x: number, y: number, width = 400, height = 300) {
  return { id, x, y, width, height };
}

describe("readingOrder", () => {
  it("reads rows top to bottom, then left to right", () => {
    const boards = [
      board("d", 500, 420),
      board("b", 500, 30),
      board("c", 0, 400),
      board("a", 0, 0),
    ];
    expect(readingOrder(boards).map((b) => b.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("orders boards at the same place by id, so the order is stable", () => {
    expect(readingOrder([board("z", 0, 0), board("y", 0, 0)]).map((b) => b.id)).toEqual(["y", "z"]);
  });
});
