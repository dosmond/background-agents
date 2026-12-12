import { describe, expect, it } from "vitest";

import {
  allowsBoardViewerRequest,
  BOARD_SWIPE_MIN_DISTANCE,
  BOARD_SWIPE_MIN_VELOCITY,
  BOARD_VIEWER_BASE_URL,
  boardSwipeStep,
  scrollsSideways,
  steppedBoardIndex,
} from "./board-viewer";

describe("allowsBoardViewerRequest", () => {
  it("lets the wrapper document load once, as iOS asks about it", () => {
    const first = { url: BOARD_VIEWER_BASE_URL, isTopFrame: true };
    expect(allowsBoardViewerRequest(first, false)).toBe(true);
    expect(allowsBoardViewerRequest(first, true)).toBe(false);
  });

  it("lets the board's own frame load inside the wrapper, and never as the page", () => {
    expect(allowsBoardViewerRequest({ url: "about:srcdoc", isTopFrame: false }, false)).toBe(true);
    expect(allowsBoardViewerRequest({ url: "about:srcdoc", isTopFrame: false }, true)).toBe(true);
    // Android does not say which frame asks.
    expect(allowsBoardViewerRequest({ url: "about:srcdoc" }, true)).toBe(true);
    expect(allowsBoardViewerRequest({ url: "about:srcdoc", isTopFrame: true }, true)).toBe(false);
  });

  it.each([
    "https://example.com/",
    "http://127.0.0.1:8787/sessions",
    "danstack://auth/callback?code=x",
    "tel:+15555550100",
    "sms:+15555550100",
    "mailto:someone@example.com",
    "intent://scan/#Intent;scheme=zxing;end",
    "file:///data/user/0/me.danstack.agents/files/token",
    "content://media/external/file/1",
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "blob:null/0e1c7f0a",
    "about:blank#x",
    "about:srcdoc#x",
    "",
  ])("refuses %j before and after the first load, in any frame", (url) => {
    for (const documentLoaded of [false, true]) {
      for (const isTopFrame of [true, false, undefined]) {
        expect(allowsBoardViewerRequest({ url, isTopFrame }, documentLoaded)).toBe(false);
      }
    }
  });

  it("refuses the wrapper's address from a frame inside it", () => {
    expect(allowsBoardViewerRequest({ url: BOARD_VIEWER_BASE_URL, isTopFrame: false }, false)).toBe(
      false
    );
  });
});

describe("boardSwipeStep", () => {
  it("turns to the next board on a long drag left and the previous on one right", () => {
    expect(boardSwipeStep({ translationX: -BOARD_SWIPE_MIN_DISTANCE, velocityX: 0 })).toBe(1);
    expect(boardSwipeStep({ translationX: BOARD_SWIPE_MIN_DISTANCE, velocityX: 0 })).toBe(-1);
  });

  it("turns on a short flick, but not one that ends moving back", () => {
    expect(boardSwipeStep({ translationX: -30, velocityX: -BOARD_SWIPE_MIN_VELOCITY })).toBe(1);
    expect(boardSwipeStep({ translationX: 30, velocityX: BOARD_SWIPE_MIN_VELOCITY })).toBe(-1);
    expect(boardSwipeStep({ translationX: -30, velocityX: BOARD_SWIPE_MIN_VELOCITY })).toBe(0);
  });

  it("stays on a short, slow drag", () => {
    expect(boardSwipeStep({ translationX: -30, velocityX: -100 })).toBe(0);
    expect(boardSwipeStep({ translationX: 0, velocityX: 0 })).toBe(0);
  });
});

describe("steppedBoardIndex", () => {
  it("stops at the first and last board", () => {
    expect(steppedBoardIndex(1, 1, 3)).toBe(2);
    expect(steppedBoardIndex(2, 1, 3)).toBe(2);
    expect(steppedBoardIndex(0, -1, 3)).toBe(0);
    expect(steppedBoardIndex(4, 0, 3)).toBe(2);
    expect(steppedBoardIndex(0, 1, 0)).toBe(0);
  });
});

describe("scrollsSideways", () => {
  it("is false for a page fitted to its view, allowing for rounding", () => {
    expect(scrollsSideways(412, 412)).toBe(false);
    expect(scrollsSideways(413, 412)).toBe(false);
    expect(scrollsSideways(0, 0)).toBe(false);
  });

  it("is true once the page is zoomed in", () => {
    expect(scrollsSideways(824, 412)).toBe(true);
  });
});
