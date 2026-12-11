import { describe, expect, it } from "vitest";

import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  NOTIFICATION_KINDS,
  NOTIFICATION_KIND_COPY,
  sessionIdFromNotificationData,
  withKind,
} from "./notifications";

describe("notification preferences", () => {
  it("defaults on for everything but finished turns", () => {
    expect(DEFAULT_NOTIFICATION_PREFERENCES.kinds).toEqual({
      needs_input: true,
      turn_finished: false,
      session_failed: true,
      pr_opened: true,
    });
    expect(Object.keys(NOTIFICATION_KIND_COPY).sort()).toEqual([...NOTIFICATION_KINDS].sort());
  });

  it("changes one kind and leaves the rest", () => {
    const next = withKind(DEFAULT_NOTIFICATION_PREFERENCES, "turn_finished", true);
    expect(next.kinds).toEqual({ ...DEFAULT_NOTIFICATION_PREFERENCES.kinds, turn_finished: true });
    expect(DEFAULT_NOTIFICATION_PREFERENCES.kinds.turn_finished).toBe(false);
  });
});

describe("sessionIdFromNotificationData", () => {
  it("reads the session a notification is about", () => {
    expect(sessionIdFromNotificationData({ sessionId: "abc", kind: "pr_opened" })).toBe("abc");
  });

  it("ignores anything else", () => {
    for (const data of [null, undefined, "abc", {}, { sessionId: 7 }, { sessionId: " " }]) {
      expect(sessionIdFromNotificationData(data)).toBeNull();
    }
  });
});
