/**
 * A session's design canvas: the boards the agent drew as self-contained HTML pages, and the
 * document a board renders in. Mirrors `@open-inspect/shared/canvas/schema` (the board types and
 * `readingOrder`), `@open-inspect/shared/canvas/tools` and `@open-inspect/shared/canvas/frame`
 * (this app is outside the npm workspaces, so it can't import them): keep the document and its
 * policy identical, so a board is held as tightly on the phone as on the web.
 *
 * Board HTML is untrusted: the agent wrote it, and what the agent writes can be steered by
 * anything it read. So a board never runs in the app's origin and can load nothing over the
 * network.
 */

/** A named place a clickable board's flow starts. */
export interface CanvasStart {
  name: string;
  hash?: string;
}

/** A board without its HTML, as the canvas lists them. */
export interface CanvasBoardSummary {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Counts up from 1 with every change to the HTML. */
  version: number;
  hasPrevious: boolean;
  starts: CanvasStart[];
  createdAt: number;
  updatedAt: number;
}

export interface CanvasBoard extends CanvasBoardSummary {
  html: string;
}

/**
 * `GET /sessions/:id/canvas`. The response also lists the comments on current versions, which
 * the app does not show.
 */
export interface CanvasState {
  boards: CanvasBoardSummary[];
}

type Placed = Pick<CanvasBoardSummary, "id" | "x" | "y" | "width" | "height">;

/** Boards in reading order: rows top to bottom, then left to right. Swiping steps in this order. */
export function readingOrder<T extends Placed>(boards: readonly T[]): T[] {
  const byId = (a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const sorted = [...boards].sort((a, b) => a.y - b.y || a.x - b.x || byId(a, b));
  const rows: T[][] = [];
  for (const board of sorted) {
    const row = rows.at(-1);
    const top = row?.[0];
    // A board starts a new row once its top is below the middle of the row's first board.
    if (row && top && board.y < top.y + top.height / 2) row.push(board);
    else rows.push([board]);
  }
  return rows.flatMap((row) => [...row].sort((a, b) => a.x - b.x || byId(a, b)));
}

/** The sandbox runtime's canvas tools (`harness/tools.py`), as their calls appear in a session's events. */
export const SAVE_CANVAS_BOARD_TOOL_NAME = "save-canvas-board";
export const GET_CANVAS_TOOL_NAME = "get-canvas";
export const REMOVE_CANVAS_BOARD_TOOL_NAME = "remove-canvas-board";

export interface SavedCanvasBoard {
  boardId: string;
  version: number;
  name: string;
}

const SAVED_BOARD_LINE = /^Saved board (\S+) \(version (\d+)\): (.+)$/;

/**
 * The board a `save-canvas-board` call saved, read from the first line of its result
 * (`Saved board <id> (version <n>): <name>`), or `null` when the call failed or has not finished.
 */
export function parseSavedCanvasBoard(output: string | null | undefined): SavedCanvasBoard | null {
  const match = SAVED_BOARD_LINE.exec((output ?? "").split("\n", 1)[0]?.trim() ?? "");
  if (!match) return null;
  return { boardId: match[1], version: Number(match[2]), name: match[3].trim() };
}

export type BoardScheme = "light" | "dark";

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * What a board's page may load: its own inline scripts and styles, and pictures, fonts and media
 * written into it. No origin is allowed, so nothing goes out: no requests, forms, frames or
 * workers.
 */
export function boardCsp(scripts: boolean): string {
  return [
    "default-src 'none'",
    scripts ? "script-src 'unsafe-inline'" : "script-src 'none'",
    "style-src 'unsafe-inline'",
    "img-src blob: data:",
    "font-src data:",
    "media-src blob: data:",
    "connect-src 'none'",
    "form-action 'none'",
    "frame-src 'none'",
    "child-src 'none'",
    "worker-src 'none'",
    "manifest-src 'none'",
    "base-uri 'none'",
    "object-src 'none'",
  ].join("; ");
}

/** A small reset every board starts from. `.dark` on the root follows the viewer's theme. */
export const CANVAS_BASE_CSS = [
  ":root{color-scheme:light}",
  ":root.dark{color-scheme:dark}",
  "*,*::before,*::after{box-sizing:border-box}",
  "html,body{margin:0;background:Canvas;color:CanvasText}",
  // As tall as the frame, so a background the board gives its body covers the frame, not a strip.
  "body{min-height:100vh;font:14px/1.5 ui-sans-serif,system-ui,sans-serif;-webkit-font-smoothing:antialiased}",
  "button,input,select,textarea{font:inherit;color:inherit}",
].join("");

/** A board's page split into its head and body, whether it was written as a whole document or a fragment. */
export function boardParts(html: string): { head: string; bodyAttributes: string; body: string } {
  const head = /<head[^>]*>([\s\S]*?)<\/head>/i.exec(html)?.[1] ?? "";
  const body = /<body([^>]*)>([\s\S]*?)(?:<\/body>|$)/i.exec(html);
  if (body) return { head, bodyAttributes: body[1] ?? "", body: body[2] ?? "" };
  const rest = html
    .replace(/<!doctype[^>]*>/i, "")
    .replace(/<head[^>]*>[\s\S]*?<\/head>/i, "")
    .replace(/<\/?html[^>]*>/gi, "");
  return { head, bodyAttributes: "", body: rest };
}

/**
 * Removes scripts, event handlers and `javascript:` links from a still board. The still's frame
 * and policy already run nothing; this keeps it inert even if one of them were missing.
 */
function withoutScripts(markup: string): string {
  return markup
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/<script\b[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript:/gi, "");
}

/**
 * Runs in a live board and answers "what's at this point?" with the element there, for the web
 * canvas's comment tool. The app never asks, but the script stays so the phone loads the same
 * document the web does.
 */
export const BOARD_PROBE = `(function(){
var PICK="button,a,input,select,textarea,label,[role],li,tr,img,svg,h1,h2,h3,h4,h5,h6";
function label(el){var t=el.getAttribute("aria-label")||el.getAttribute("alt")||el.getAttribute("placeholder")||(el.textContent||"").replace(/\\s+/g," ").trim();return (t||el.tagName.toLowerCase()).slice(0,80);}
function path(el){var out=[];for(var i=0;el&&el.nodeType===1&&el!==document.body&&i<5;i++){var p=el.tagName.toLowerCase();var n=1,s=el;while((s=s.previousElementSibling))if(s.tagName===el.tagName)n++;out.unshift(p+":nth-of-type("+n+")");el=el.parentElement;}return out.join(" > ");}
addEventListener("message",function(e){var q=e.data&&e.data.canvasProbe;if(!q||typeof q.x!=="number"||typeof q.y!=="number")return;var el=document.elementFromPoint(q.x-scrollX,q.y-scrollY);var r=null;
if(el&&el!==document.body&&el!==document.documentElement){var c=el.closest("svg")||el.closest(PICK)||el;var b=c.getBoundingClientRect();if(b.width>0&&b.height>0&&b.width<innerWidth*0.95)r={rect:{x:b.left+scrollX,y:b.top+scrollY,w:b.width,h:b.height},label:label(c),selector:path(c)};}
e.source&&e.source.postMessage({canvasProbeReply:{id:q.id,hit:r}},"*");});
})();`;

/**
 * Runs in a live board and keeps its links inside the page. A board's frame has no address of its
 * own, so a link the browser followed, even one to a hash in the same page, would load another
 * document over the board, and the frame's policy blocks every document. A link to a hash moves
 * the page to that hash instead, and any other link goes nowhere.
 */
export const BOARD_LINKS = `(function(){
addEventListener("click",function(e){if(e.defaultPrevented)return;var a=e.target&&e.target.closest&&e.target.closest("a[href],area[href]");if(!a)return;var h=a.getAttribute("href")||"";if(/^\\s*javascript:/i.test(h))return;e.preventDefault();if(h.charAt(0)==="#")location.hash=h;});
})();`;

/**
 * Runs in a live board and tells the canvas when Escape is pressed inside it, which the board's
 * frame would otherwise keep, so Escape leaves Play wherever focus is. A board that handles
 * Escape itself keeps it.
 */
export const BOARD_ESCAPE = `(function(){
addEventListener("keydown",function(e){if(e.key!=="Escape"||e.defaultPrevented)return;try{top.postMessage({canvasEscape:true},"*");}catch(x){}});
})();`;

export interface BoardDocumentOptions {
  scheme: BoardScheme;
  title: string;
  /** A picture of the board: no scripts at any level. */
  still?: boolean;
  /** Where the board starts, as a start point's hash. */
  hash?: string;
  /**
   * Lay the board out at its own size in a page that scrolls and scales, instead of filling the
   * frame it is given. For a viewer that shows one board as the whole page, such as a phone's.
   */
  ownSize?: Pick<CanvasBoard, "width" | "height">;
}

/** A hash as a script literal that cannot end the script it sits in. */
function scriptLiteral(value: string): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

/** The board's own document, inside the wrapper: the policy first, the reset, then the board. */
export function boardInnerDocument(html: string, options: BoardDocumentOptions): string {
  const parts = boardParts(html);
  const still = Boolean(options.still);
  const head = still ? withoutScripts(parts.head) : parts.head;
  const body = still ? withoutScripts(parts.body) : parts.body;
  const bodyAttributes = still ? withoutScripts(parts.bodyAttributes) : parts.bodyAttributes;
  const start =
    !still && options.hash
      ? `<script>try{location.hash=${scriptLiteral(options.hash.replace(/^#?/, "#"))}}catch(e){}</script>`
      : "";
  return [
    `<!doctype html><html lang="en" class="${options.scheme === "dark" ? "dark" : ""}"><head><meta charset="utf-8">`,
    `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(boardCsp(!still))}">`,
    `<meta name="referrer" content="no-referrer">`,
    `<meta name="viewport" content="width=device-width, initial-scale=1">`,
    `<style>${CANVAS_BASE_CSS}</style>`,
    start,
    still ? "" : `<script>${BOARD_PROBE}</script>`,
    still ? "" : `<script>${BOARD_LINKS}</script>`,
    still ? "" : `<script>${BOARD_ESCAPE}</script>`,
    head,
    `</head><body${bodyAttributes}>`,
    body,
    `</body></html>`,
  ].join("");
}

/**
 * The document a board's viewer loads: a wrapper that allows no frames or navigation of its own,
 * holding the board in a sandboxed frame with no same-origin access. A board can then run its
 * prototype's scripts, but it has no cookies or storage, cannot reach the page around it, and
 * cannot send anything out, even by loading an address in its own frame.
 */
export function boardDocument(html: string, options: BoardDocumentOptions): string {
  const still = Boolean(options.still);
  // A srcdoc frame inherits its parent's policy on top of its own, so the wrapper allows what the
  // board needs and nothing more.
  const policy = boardCsp(!still);
  const size = options.ownSize;
  const layout = size
    ? `html,body{margin:0;padding:0;background:transparent}iframe{display:block;width:${Math.round(size.width)}px;height:${Math.round(size.height)}px;border:0}`
    : `html,body{margin:0;padding:0;height:100%;overflow:hidden;background:transparent}iframe{display:block;width:100%;height:100%;border:0}`;
  return [
    `<!doctype html><html lang="en" style="color-scheme:${options.scheme}"><head><meta charset="utf-8">`,
    `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(policy)}">`,
    `<meta name="referrer" content="no-referrer">`,
    size ? `<meta name="viewport" content="width=${Math.round(size.width)}">` : "",
    `<title>${escapeAttribute(options.title)}</title>`,
    `<style>${layout}</style>`,
    `</head><body>`,
    `<iframe title="${escapeAttribute(options.title)}" sandbox="${still ? "" : "allow-scripts"}" referrerpolicy="no-referrer" allow="" srcdoc="${escapeAttribute(boardInnerDocument(html, options))}"></iframe>`,
    `</body></html>`,
  ].join("");
}
