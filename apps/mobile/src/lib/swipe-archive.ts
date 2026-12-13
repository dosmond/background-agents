import type { SessionListItem } from "./api-types";

/** How far a row must travel, as a share of its width, before letting go archives it. */
export const SWIPE_ARCHIVE_THRESHOLD = 1 / 3;
/** A flick at least this fast archives a row short of the threshold, in points per second. */
export const SWIPE_ARCHIVE_FLING_VELOCITY = 900;
/** A flick must still carry the row this share of its width, so a twitch never archives. */
export const SWIPE_ARCHIVE_FLING_MIN_SHARE = 1 / 8;
/** How long the inline Undo row stays before it closes. */
export const ARCHIVE_UNDO_WINDOW_MS = 3_000;

/** Whether a row dragged this far is past the point where letting go archives it. */
export function isSwipeArmed(translationX: number, width: number): boolean {
  "worklet";
  return width > 0 && Math.abs(translationX) >= width * SWIPE_ARCHIVE_THRESHOLD;
}

/**
 * Where a released row goes: off to the right (1), off to the left (-1), or back into place (0).
 * Past the threshold it archives; short of it, only a fast flick the same way does.
 */
export function swipeOutcome(translationX: number, velocityX: number, width: number): -1 | 0 | 1 {
  "worklet";
  if (width <= 0 || translationX === 0) return 0;
  const direction = translationX > 0 ? 1 : -1;
  if (isSwipeArmed(translationX, width)) return direction;
  const flung =
    Math.sign(velocityX) === direction &&
    Math.abs(velocityX) >= SWIPE_ARCHIVE_FLING_VELOCITY &&
    Math.abs(translationX) >= width * SWIPE_ARCHIVE_FLING_MIN_SHARE;
  return flung ? direction : 0;
}

/**
 * A session swiped away from the list, kept on this side until the server's list agrees:
 * - `undo`: archived, showing its Undo row in place.
 * - `hidden`: archived and its Undo row closed; hidden until the list stops returning it.
 * - `restoring`: Undo pressed; shown as a normal row until the list returns it again.
 */
export type ArchivePhase = "undo" | "hidden" | "restoring";

export interface SwipedSession {
  session: SessionListItem;
  phase: ArchivePhase;
}

export type SwipedSessions = ReadonlyMap<string, SwipedSession>;

/**
 * The sessions the list shows: the server's list with swiped sessions taken out, and those still
 * showing an Undo row or being restored put back from the copy taken when they were swiped. The
 * copy keeps the row in the same group and position even after the server's list drops it.
 */
export function visibleSessions(
  sessions: readonly SessionListItem[],
  swiped: SwipedSessions
): SessionListItem[] {
  const visible = sessions.filter((session) => !swiped.has(session.id));
  for (const { session, phase } of swiped.values()) {
    if (phase !== "hidden") visible.push(session);
  }
  return visible;
}

/**
 * Drops the swiped sessions the server's list has caught up with: hidden ones it no longer
 * returns, and restored ones it returns again. Returns `swiped` itself when nothing changed.
 */
export function settleSwipedSessions(
  swiped: SwipedSessions,
  sessions: readonly SessionListItem[]
): SwipedSessions {
  const listed = new Set(sessions.map((session) => session.id));
  let next: Map<string, SwipedSession> | null = null;
  for (const [id, { phase }] of swiped) {
    const settled =
      (phase === "hidden" && !listed.has(id)) || (phase === "restoring" && listed.has(id));
    if (!settled) continue;
    next ??= new Map(swiped);
    next.delete(id);
  }
  return next ?? swiped;
}
