import { afterEach, describe, expect, it, vi } from "vitest";

import {
  UNATTENDED_AFTER_MS,
  UNATTENDED_POLL_INTERVAL_MS,
  attentiveInterval,
  currentInterval,
  noteInteraction,
  onAttentionReturn,
} from "./attention";

describe("attentiveInterval", () => {
  it("keeps the interval while the app was used recently", () => {
    expect(attentiveInterval(1_500, 10_000, 9_000)).toBe(1_500);
  });

  it("slows fast polls once nobody has touched the app for a while", () => {
    expect(attentiveInterval(1_500, UNATTENDED_AFTER_MS, 0)).toBe(UNATTENDED_POLL_INTERVAL_MS);
  });

  it("never speeds up a poll that is already slower", () => {
    const slow = UNATTENDED_POLL_INTERVAL_MS * 2;
    expect(attentiveInterval(slow, UNATTENDED_AFTER_MS, 0)).toBe(slow);
  });
});

describe("noteInteraction", () => {
  afterEach(() => vi.useRealTimers());

  it("wakes slowed polls only when the app was unattended", () => {
    vi.useFakeTimers();
    noteInteraction();
    const listener = vi.fn();
    const stop = onAttentionReturn(listener);

    noteInteraction();
    expect(listener).not.toHaveBeenCalled();
    expect(currentInterval(1_500)).toBe(1_500);

    vi.advanceTimersByTime(UNATTENDED_AFTER_MS);
    expect(currentInterval(1_500)).toBe(UNATTENDED_POLL_INTERVAL_MS);
    noteInteraction();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(currentInterval(1_500)).toBe(1_500);

    stop();
    vi.advanceTimersByTime(UNATTENDED_AFTER_MS);
    noteInteraction();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
