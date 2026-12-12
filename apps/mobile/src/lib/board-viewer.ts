/**
 * The rules of the full-screen board viewer that need no WebView to check: which load requests it
 * lets through, and when a drag turns to the next board.
 */

/**
 * The address a board's document is loaded at. `about:blank` has no origin, so the page has no
 * cookies, storage or files behind it, and relative addresses in it lead nowhere.
 */
export const BOARD_VIEWER_BASE_URL = "about:blank";

/** What a frame holding a `srcdoc` document reports as its address: the board inside the wrapper. */
const BOARD_FRAME_URL = "about:srcdoc";

/** A load the WebView asks about, as `onShouldStartLoadWithRequest` reports it. */
export interface BoardViewerRequest {
  url: string;
  /** Reported on iOS only. */
  isTopFrame?: boolean;
}

/**
 * Whether the viewer lets a load through. It allows the two loads that show the board, and
 * refuses everything else: links, scripted redirects, form posts, and every other scheme.
 *
 * - The wrapper document itself, once. iOS asks about it; Android does not.
 * - The board's frame inside the wrapper. Its content is written into the wrapper, so it reaches
 *   nothing, and it carries the wrapper's policy.
 */
export function allowsBoardViewerRequest(
  request: BoardViewerRequest,
  documentLoaded: boolean
): boolean {
  if (request.url === BOARD_FRAME_URL) return request.isTopFrame !== true;
  return !documentLoaded && request.isTopFrame !== false && request.url === BOARD_VIEWER_BASE_URL;
}

/** How far sideways a drag must travel before it can turn to another board, in points. */
export const BOARD_SWIPE_ACTIVATION_DISTANCE = 24;

/** How far up or down a drag may wander before it is taken as scrolling the board, in points. */
export const BOARD_SWIPE_MAX_VERTICAL_DRIFT = 16;

/** How far a drag must have travelled when it ends to turn to another board, in points. */
export const BOARD_SWIPE_MIN_DISTANCE = 64;

/** A drag ending faster than this turns to another board whatever its length, in points per second. */
export const BOARD_SWIPE_MIN_VELOCITY = 700;

/**
 * The board a finished sideways drag turns to: `1` for the next (dragging left), `-1` for the
 * previous, `0` to stay.
 */
export function boardSwipeStep(drag: { translationX: number; velocityX: number }): -1 | 0 | 1 {
  const far = Math.abs(drag.translationX) >= BOARD_SWIPE_MIN_DISTANCE;
  // A flick counts only when it ends moving the way it travelled.
  const fast =
    Math.abs(drag.velocityX) >= BOARD_SWIPE_MIN_VELOCITY &&
    Math.sign(drag.velocityX) === Math.sign(drag.translationX);
  if (!far && !fast) return 0;
  return drag.translationX < 0 ? 1 : -1;
}

/** The board `step` away from `index`, stopping at the first and last. */
export function steppedBoardIndex(index: number, step: number, count: number): number {
  return Math.min(Math.max(index + step, 0), Math.max(count - 1, 0));
}

/** How much wider than its view a page may measure and still count as fitted, as a ratio. */
const FITTED_WIDTH_TOLERANCE = 1.02;

/**
 * Whether a page is zoomed in far enough to scroll sideways. A sideways drag then pans the board
 * instead of turning to another one.
 */
export function scrollsSideways(contentWidth: number, viewWidth: number): boolean {
  return viewWidth > 0 && contentWidth > viewWidth * FITTED_WIDTH_TOLERANCE;
}
