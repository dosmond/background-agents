// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import type { CanvasBoardSummary } from "@open-inspect/shared/canvas/schema";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CanvasView } from "./canvas-view";

// Board pages load sandboxed documents jsdom does not run; the view's own handling is under test.
vi.mock("./board-frame", () => ({ BoardFrame: () => null }));

function board(id: string, x: number): CanvasBoardSummary {
  return {
    id,
    name: `Board ${id}`,
    x,
    y: 0,
    width: 1440,
    height: 900,
    version: 1,
    hasPrevious: false,
    starts: [],
    createdAt: 1,
    updatedAt: 1,
  };
}

const boards = [board("a", 0), board("b", 1520), board("c", 3040)];

function renderView(around: (view: React.ReactNode) => React.ReactNode = (view) => view) {
  const onPlay = vi.fn();
  render(
    around(
      <CanvasView
        sessionId="s1"
        boards={boards}
        focusRequest={null}
        onPlay={onPlay}
        undoingBoardId={null}
      />
    )
  );
  return { onPlay, canvas: screen.getByRole("application") };
}

const announcement = () => document.querySelector("[aria-live]")?.textContent ?? "";

beforeEach(() => {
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
    const { canvas } = renderView((view) => <div role="dialog">{view}</div>);
    fireEvent.keyDown(canvas, { key: "ArrowRight" });
    expect(announcement()).toContain("board 1 of 3");
  });
});
