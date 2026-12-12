// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import type { CanvasBoardSummary, CanvasComment } from "@open-inspect/shared/canvas/schema";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CanvasView } from "./canvas-view";

// Board pages load sandboxed documents jsdom does not run. Each stand-in reports a page whose
// messages the test reads, as a live board's page is reported once it has loaded.
const pages = new Map<string, { postMessage: ReturnType<typeof vi.fn> }>();
vi.mock("./board-frame", () => ({
  BoardFrame: ({
    board,
    onFrame,
  }: {
    board: { id: string };
    onFrame?: (page: Window | null) => void;
  }) => {
    useEffect(() => {
      const page = { postMessage: vi.fn() };
      pages.set(board.id, page);
      onFrame?.(page as unknown as Window);
    }, [board.id, onFrame]);
    return null;
  },
}));

function board(id: string, x: number, version = 1): CanvasBoardSummary {
  return {
    id,
    name: `Board ${id}`,
    x,
    y: 0,
    width: 1440,
    height: 900,
    version,
    hasPrevious: false,
    starts: [],
    createdAt: 1,
    updatedAt: 1,
  };
}

const boards = [board("a", 0), board("b", 1520), board("c", 3040)];

function comment(id: string, boardId: string, boardVersion: number): CanvasComment {
  return {
    id,
    boardId,
    boardVersion,
    anchor: {},
    body: `Comment ${id}`,
    authorId: "participant-1",
    messageId: `message-${id}`,
    createdAt: 1,
  };
}

function renderView({
  around = (view: React.ReactNode) => view,
  comments = [] as CanvasComment[],
  onComment,
}: {
  around?: (view: React.ReactNode) => React.ReactNode;
  comments?: CanvasComment[];
  onComment?: (draft: unknown) => Promise<string | null>;
} = {}) {
  const onPlay = vi.fn();
  render(
    around(
      <CanvasView
        sessionId="s1"
        boards={boards}
        focusRequest={null}
        onPlay={onPlay}
        undoingBoardId={null}
        comments={comments}
        onComment={onComment}
        commentAuthor={() => "Ada"}
      />
    )
  );
  return { onPlay, canvas: screen.getByRole("application") };
}

const announcement = () => document.querySelector("[aria-live]")?.textContent ?? "";
const boardElement = (id: string) => document.querySelector(`[data-board="${id}"]`)!;

/**
 * The camera starts at half size with its corner at the window's, and jsdom lays nothing out, so
 * a window point is twice as far into a board at the canvas's origin.
 */
function press(target: Element, from: [number, number], to = from, init: object = {}) {
  fireEvent.pointerDown(target, { button: 0, clientX: from[0], clientY: from[1], ...init });
  if (to !== from) fireEvent.pointerMove(target, { clientX: to[0], clientY: to[1], ...init });
  fireEvent.pointerUp(target, { clientX: to[0], clientY: to[1], ...init });
}

async function writeAndSend(text: string) {
  const box = await screen.findByRole("textbox", { name: "Comment" });
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
}

beforeEach(() => {
  pages.clear();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    }
  );
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
  );
  Element.prototype.setPointerCapture = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CanvasView keys", () => {
  it("steps through boards in reading order and plays the one in view", () => {
    const { onPlay, canvas } = renderView();
    fireEvent.keyDown(canvas, { key: "ArrowRight" });
    expect(announcement()).toContain("Board a, version 1, board 1 of 3");
    fireEvent.keyDown(canvas, { key: "ArrowRight" });
    expect(announcement()).toContain("board 2 of 3");
    fireEvent.keyDown(canvas, { key: "Enter" });
    expect(onPlay).toHaveBeenCalledWith(boards[1]);
  });

  it("works inside a dialog, as the phone's full-screen sheet is", () => {
    const { canvas } = renderView({ around: (view) => <div role="dialog">{view}</div> });
    fireEvent.keyDown(canvas, { key: "ArrowRight" });
    expect(announcement()).toContain("board 1 of 3");
  });
});

describe("CanvasView comments", () => {
  it("offers no comment tool to someone who cannot send a message", () => {
    const { canvas } = renderView();
    expect(screen.queryByRole("button", { name: "Comment" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Comment on Board a" })).not.toBeInTheDocument();
    fireEvent.keyDown(canvas, { key: "c" });
    expect(screen.getByRole("button", { name: "Select" })).toHaveAttribute("aria-pressed", "true");
  });

  it("offers the comment tool, and C picks it", () => {
    const { canvas } = renderView({ onComment: vi.fn(async () => null) });
    fireEvent.keyDown(canvas, { key: "c" });
    expect(screen.getByRole("button", { name: "Comment" })).toHaveAttribute("aria-pressed", "true");
  });

  it("sends a comment on the whole board from its name strip", async () => {
    const onComment = vi.fn(async () => null);
    renderView({ onComment });
    fireEvent.click(screen.getByRole("button", { name: "Comment on Board b" }));
    await writeAndSend("Try a darker header");

    await waitFor(() =>
      expect(onComment).toHaveBeenCalledWith({
        boardId: "b",
        boardVersion: 1,
        anchor: {},
        body: "Try a darker header",
      })
    );
    await waitFor(() =>
      expect(screen.queryByRole("textbox", { name: "Comment" })).not.toBeInTheDocument()
    );
  });

  it("leaves a point on Alt-click", async () => {
    const onComment = vi.fn(async () => null);
    const { canvas } = renderView({ onComment });
    fireEvent.keyDown(canvas, { key: "c" });
    press(boardElement("a"), [10, 20], [10, 20], { altKey: true });
    await writeAndSend("Too close to the edge");

    await waitFor(() =>
      expect(onComment).toHaveBeenCalledWith(
        expect.objectContaining({ boardId: "a", anchor: { area: { x: 20, y: 40, w: 0, h: 0 } } })
      )
    );
  });

  it("marks an area on a drag", async () => {
    const onComment = vi.fn(async () => null);
    const { canvas } = renderView({ onComment });
    fireEvent.keyDown(canvas, { key: "c" });
    press(boardElement("a"), [10, 20], [60, 80]);
    await writeAndSend("Tighten this group");

    await waitFor(() =>
      expect(onComment).toHaveBeenCalledWith(
        expect.objectContaining({ anchor: { area: { x: 20, y: 40, w: 100, h: 120 } } })
      )
    );
  });

  it("takes the element the board names under the pointer on a click", async () => {
    const onComment = vi.fn(async () => null);
    const { canvas } = renderView({ onComment });
    fireEvent.keyDown(canvas, { key: "c" });
    await waitFor(() => expect(pages.get("a")).toBeDefined());

    fireEvent.pointerMove(boardElement("a"), { clientX: 10, clientY: 20 });
    const page = pages.get("a")!;
    await waitFor(() => expect(page.postMessage).toHaveBeenCalled());
    const { canvasProbe } = page.postMessage.mock.calls[
      page.postMessage.mock.calls.length - 1
    ][0] as {
      canvasProbe: { id: number; x: number; y: number };
    };
    expect([canvasProbe.x, canvasProbe.y]).toEqual([20, 40]);
    const reply = (id: number, source: unknown) =>
      act(() => {
        window.dispatchEvent(
          new MessageEvent("message", {
            source: source as Window,
            data: {
              canvasProbeReply: {
                id,
                hit: {
                  rect: { x: 12, y: 30, w: 200, h: 44 },
                  label: "Continue",
                  selector: "main:nth-of-type(1) > button:nth-of-type(1)",
                },
              },
            },
          })
        );
      });
    // Another board's page, and an answer to an earlier question, are not listened to.
    reply(canvasProbe.id, pages.get("b"));
    reply(canvasProbe.id - 1, page);
    expect(screen.queryByText("Continue")).not.toBeInTheDocument();
    reply(canvasProbe.id, page);
    expect(await screen.findByText("Continue")).toBeInTheDocument();

    press(boardElement("a"), [10, 20]);
    expect(screen.getByRole("dialog", { name: "Comment on Continue" })).toBeInTheDocument();
    await writeAndSend("Make this the primary action");
    await waitFor(() =>
      expect(onComment).toHaveBeenCalledWith(
        expect.objectContaining({
          anchor: {
            area: { x: 12, y: 30, w: 200, h: 44 },
            selector: "main:nth-of-type(1) > button:nth-of-type(1)",
          },
        })
      )
    );
  });

  it("keeps a refused comment open with the server's reason", async () => {
    renderView({ onComment: vi.fn(async () => "This session is archived") });
    fireEvent.click(screen.getByRole("button", { name: "Comment on Board a" }));
    await writeAndSend("Try a darker header");

    expect(await screen.findByRole("alert")).toHaveTextContent("This session is archived");
    expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue("Try a darker header");
  });

  it("pins comments on the current version, and shows one when its pin is clicked", () => {
    renderView({ comments: [comment("now", "a", 1), comment("old", "b", 2)] });
    const pins = screen.getAllByRole("button", { name: "Comment by Ada" });
    expect(pins).toHaveLength(1);

    fireEvent.click(pins[0]);
    expect(screen.getByRole("dialog", { name: "Comment by Ada on Board a" })).toHaveTextContent(
      "Comment now"
    );
  });
});
