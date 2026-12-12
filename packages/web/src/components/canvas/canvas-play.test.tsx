// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import type { CanvasBoardSummary } from "@open-inspect/shared/canvas/schema";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CanvasPlay } from "./canvas-play";

// The played board's page, as `BoardFrame` reports it once loaded. The real frame loads a
// sandboxed document jsdom does not run, so a stand-in reports a window the test controls.
const boardPage = { name: "board page" } as unknown as Window;
const frames: Array<{ boardId: string; hash?: string }> = [];
vi.mock("./board-frame", () => ({
  BoardFrame: ({
    board,
    hash,
    onFrame,
  }: {
    board: { id: string };
    hash?: string;
    onFrame?: (page: Window | null) => void;
  }) => {
    frames.push({ boardId: board.id, hash });
    onFrame?.(boardPage);
    return <div data-testid="board" />;
  },
}));

function board(id: string, overrides: Partial<CanvasBoardSummary> = {}): CanvasBoardSummary {
  return {
    id,
    name: `Board ${id}`,
    x: 0,
    y: 0,
    width: 1440,
    height: 900,
    version: 1,
    hasPrevious: false,
    starts: [],
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

const boards = [
  board("a", { starts: [{ name: "Cart" }, { name: "Done", hash: "#done" }] }),
  board("b"),
];

function play(boardId: string | null = "a") {
  const onBoard = vi.fn();
  const onExit = vi.fn();
  render(
    <CanvasPlay
      sessionId="s1"
      boards={boards}
      boardId={boardId}
      onBoard={onBoard}
      onExit={onExit}
    />
  );
  return { onBoard, onExit };
}

function message(source: unknown, data: unknown) {
  act(() => {
    window.dispatchEvent(new MessageEvent("message", { data, source: source as Window }));
  });
}

beforeEach(() => {
  frames.length = 0;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CanvasPlay", () => {
  it("shows nothing until a board is played", () => {
    play(null);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("plays the board full window, named in the bar", () => {
    play();
    expect(screen.getByRole("dialog", { name: "Board a" })).toBeInTheDocument();
    expect(screen.getByTestId("board")).toBeInTheDocument();
  });

  it("moves between boards with the arrows", () => {
    const { onBoard } = play();
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(onBoard).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(onBoard).toHaveBeenCalledWith("b");
  });

  it("loads the board again on R", () => {
    play();
    const before = frames.length;
    fireEvent.keyDown(window, { key: "r" });
    expect(frames.length).toBeGreaterThan(before);
  });

  it("goes back when the played board passes Escape up, and only then", () => {
    const { onExit } = play();
    // Another window, such as a board on the canvas behind, is not listened to.
    message({ name: "another page" }, { canvasEscape: true });
    message(null, { canvasEscape: true });
    // Nor is anything else the board posts.
    message(boardPage, { canvasEscape: "yes" });
    message(boardPage, "Escape");
    expect(onExit).not.toHaveBeenCalled();
    message(boardPage, { canvasEscape: true });
    expect(onExit).toHaveBeenCalledTimes(1);
  });
});
