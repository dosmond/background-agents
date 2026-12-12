import type { CanvasBoardSummary } from "@open-inspect/shared/canvas/schema";
import type { Box, Camera, Rect } from "./use-camera";

/**
 * How much of a board is drawn: `live` runs its scripts; `still` is a picture with none;
 * `outline` draws only the frame, for boards far off screen.
 */
export type BoardDetail = "live" | "still" | "outline";

/** Every live board is a running page, so only the few nearest the middle of the view run. */
export const LIVE_BOARDS_MAX = 8;
/** A board narrower than this on screen is too small to use, so it stays a still. */
const LIVE_BOARD_MIN_WIDTH_PX = 120;
/** How far past the view, in views, a board may be and still run live. */
const LIVE_MARGIN_VIEWS = 0.5;
/** How far past the view, in views, a board keeps its picture before it drops to an outline. */
const STILL_MARGIN_VIEWS = 1.5;

type Placed = Pick<CanvasBoardSummary, "id" | "x" | "y" | "width" | "height">;

export function boardRect(board: Omit<Placed, "id">): Rect {
  return { x: board.x, y: board.y, w: board.width, h: board.height };
}

function grow(rect: Rect, views: number): Rect {
  return {
    x: rect.x - rect.w * views,
    y: rect.y - rect.h * views,
    w: rect.w * (1 + 2 * views),
    h: rect.h * (1 + 2 * views),
  };
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * Which boards run, which are pictures, and which are only outlines, from where the camera
 * rests in a viewport of `box`.
 */
export function detailFor(
  boards: readonly Placed[],
  camera: Camera,
  box: Box
): Map<string, BoardDetail> {
  const view: Rect = {
    x: -camera.x / camera.z,
    y: -camera.y / camera.z,
    w: box.w / camera.z,
    h: box.h / camera.z,
  };
  const near = grow(view, LIVE_MARGIN_VIEWS);
  const far = grow(view, STILL_MARGIN_VIEWS);
  const middle = { x: view.x + view.w / 2, y: view.y + view.h / 2 };
  const fromMiddle = (board: Placed) =>
    Math.hypot(board.x + board.width / 2 - middle.x, board.y + board.height / 2 - middle.y);

  const live = new Set(
    boards
      .filter(
        (board) =>
          overlaps(boardRect(board), near) && board.width * camera.z > LIVE_BOARD_MIN_WIDTH_PX
      )
      .sort((a, b) => fromMiddle(a) - fromMiddle(b))
      .slice(0, LIVE_BOARDS_MAX)
      .map((board) => board.id)
  );

  const detail = new Map<string, BoardDetail>();
  for (const board of boards) {
    detail.set(
      board.id,
      live.has(board.id) ? "live" : overlaps(boardRect(board), far) ? "still" : "outline"
    );
  }
  return detail;
}
