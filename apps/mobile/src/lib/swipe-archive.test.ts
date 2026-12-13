import { describe, expect, it } from "vitest";

import type { SessionListItem } from "./api-types";
import {
  isSwipeArmed,
  settleSwipedSessions,
  SWIPE_ARCHIVE_FLING_VELOCITY,
  swipeOutcome,
  visibleSessions,
  type SwipedSession,
} from "./swipe-archive";

const WIDTH = 390;

function session(id: string): SessionListItem {
  return {
    id,
    title: id,
    repoOwner: "acme",
    repoName: "web",
    baseBranch: "main",
    status: "completed",
    parentSessionId: null,
    createdAt: 0,
    updatedAt: 0,
  } as SessionListItem;
}

function swiped(...entries: [string, SwipedSession["phase"]][]) {
  return new Map(entries.map(([id, phase]) => [id, { session: session(id), phase }]));
}

describe("isSwipeArmed", () => {
  it("arms at a third of the width, either way", () => {
    expect(isSwipeArmed(WIDTH / 3 - 1, WIDTH)).toBe(false);
    expect(isSwipeArmed(WIDTH / 3, WIDTH)).toBe(true);
    expect(isSwipeArmed(-WIDTH / 3, WIDTH)).toBe(true);
  });

  it("never arms before the row has a width", () => {
    expect(isSwipeArmed(200, 0)).toBe(false);
  });
});

describe("swipeOutcome", () => {
  it("archives past the threshold in the direction of the drag", () => {
    expect(swipeOutcome(200, 0, WIDTH)).toBe(1);
    expect(swipeOutcome(-200, 0, WIDTH)).toBe(-1);
  });

  it("springs back short of the threshold", () => {
    expect(swipeOutcome(80, 0, WIDTH)).toBe(0);
    expect(swipeOutcome(-80, 100, WIDTH)).toBe(0);
  });

  it("archives on a fast flick the same way", () => {
    expect(swipeOutcome(80, SWIPE_ARCHIVE_FLING_VELOCITY, WIDTH)).toBe(1);
    expect(swipeOutcome(-80, -SWIPE_ARCHIVE_FLING_VELOCITY, WIDTH)).toBe(-1);
  });

  it("ignores a flick back toward the start or one that barely moved the row", () => {
    expect(swipeOutcome(80, -SWIPE_ARCHIVE_FLING_VELOCITY * 2, WIDTH)).toBe(0);
    expect(swipeOutcome(20, SWIPE_ARCHIVE_FLING_VELOCITY * 2, WIDTH)).toBe(0);
  });
});

describe("visibleSessions", () => {
  it("keeps rows showing Undo or being restored, and drops hidden ones", () => {
    const list = [session("a"), session("b"), session("c")];
    const ids = visibleSessions(list, swiped(["a", "undo"], ["b", "hidden"], ["d", "restoring"]))
      .map((item) => item.id)
      .sort();
    expect(ids).toEqual(["a", "c", "d"]);
  });

  it("shows a swiped row once even while the server still lists it", () => {
    const ids = visibleSessions([session("a")], swiped(["a", "undo"])).map((item) => item.id);
    expect(ids).toEqual(["a"]);
  });
});

describe("settleSwipedSessions", () => {
  it("forgets hidden rows the server dropped and restored rows it lists again", () => {
    const state = swiped(["gone", "hidden"], ["back", "restoring"], ["wait", "hidden"]);
    const next = settleSwipedSessions(state, [session("back"), session("wait")]);
    expect([...next.keys()]).toEqual(["wait"]);
  });

  it("keeps Undo rows however the list changes", () => {
    const state = swiped(["a", "undo"]);
    expect(settleSwipedSessions(state, [])).toBe(state);
  });

  it("returns the same map when nothing settled", () => {
    const state = swiped(["a", "hidden"]);
    expect(settleSwipedSessions(state, [session("a")])).toBe(state);
  });
});
