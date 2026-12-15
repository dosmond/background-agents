import { describe, expect, it } from "vitest";

import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  NOTIFICATION_KINDS,
  NOTIFICATION_KIND_COPY,
  notificationTarget,
  withKind,
} from "./notifications";

describe("notification preferences", () => {
  it("defaults on for everything but finished turns", () => {
    expect(DEFAULT_NOTIFICATION_PREFERENCES.kinds).toEqual({
      needs_input: true,
      turn_finished: false,
      session_failed: true,
      pr_opened: true,
      budget_price_change: true,
      budget_missed_charge: true,
      budget_new_subscription: true,
    });
    expect(Object.keys(NOTIFICATION_KIND_COPY).sort()).toEqual([...NOTIFICATION_KINDS].sort());
  });

  it("changes one kind and leaves the rest", () => {
    const next = withKind(DEFAULT_NOTIFICATION_PREFERENCES, "turn_finished", true);
    expect(next.kinds).toEqual({ ...DEFAULT_NOTIFICATION_PREFERENCES.kinds, turn_finished: true });
    expect(DEFAULT_NOTIFICATION_PREFERENCES.kinds.turn_finished).toBe(false);
  });
});

describe("notificationTarget", () => {
  it("reads the session a notification is about", () => {
    expect(notificationTarget({ sessionId: "abc", kind: "pr_opened" })).toEqual({
      screen: "session",
      id: "abc",
    });
  });

  it("reads Budget's recurring payment, or the Recurring screen for a summary", () => {
    expect(
      notificationTarget({
        budgetScreen: "recurring",
        kind: "budget_price_change",
        budgetSeriesId: "s1",
      })
    ).toEqual({ screen: "recurring-series", id: "s1" });
    expect(notificationTarget({ budgetScreen: "recurring" })).toEqual({ screen: "recurring" });
  });

  it("ignores anything else", () => {
    for (const data of [
      null,
      undefined,
      "abc",
      {},
      { sessionId: 7 },
      { sessionId: " " },
      { budgetScreen: "elsewhere", budgetSeriesId: "s1" },
    ]) {
      expect(notificationTarget(data)).toBeNull();
    }
  });
});
