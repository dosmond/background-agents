import { describe, expect, it } from "vitest";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  NOTIFICATION_KINDS,
  isNotificationKindEnabled,
  notificationPreferencesSchema,
  pushDeviceRegistrationSchema,
  resolveNotificationPreferences,
} from "./push-notifications";

describe("notification preferences", () => {
  it("defaults on for everything but finished turns", () => {
    expect(DEFAULT_NOTIFICATION_PREFERENCES).toEqual({
      enabled: true,
      kinds: {
        needs_input: true,
        turn_finished: false,
        session_failed: true,
        pr_opened: true,
        budget_price_change: true,
        budget_missed_charge: true,
        budget_new_subscription: true,
      },
    });
    expect(Object.keys(DEFAULT_NOTIFICATION_PREFERENCES.kinds).sort()).toEqual(
      [...NOTIFICATION_KINDS].sort()
    );
  });

  it("requires every kind and rejects unknown ones", () => {
    const { pr_opened: _, ...missing } = DEFAULT_NOTIFICATION_PREFERENCES.kinds;
    expect(notificationPreferencesSchema.safeParse({ enabled: true, kinds: missing }).success).toBe(
      false
    );
    expect(
      notificationPreferencesSchema.safeParse({
        enabled: true,
        kinds: { ...DEFAULT_NOTIFICATION_PREFERENCES.kinds, other: true },
      }).success
    ).toBe(false);
  });

  it("fills missing or malformed stored values from the defaults", () => {
    expect(resolveNotificationPreferences(null)).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
    expect(resolveNotificationPreferences("nonsense")).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
    expect(
      resolveNotificationPreferences({
        enabled: false,
        kinds: { turn_finished: true, pr_opened: 1 },
      })
    ).toEqual({
      enabled: false,
      kinds: {
        ...DEFAULT_NOTIFICATION_PREFERENCES.kinds,
        turn_finished: true,
      },
    });
  });

  it("sends a kind only while the master switch is on", () => {
    const preferences = resolveNotificationPreferences({ enabled: true });
    expect(isNotificationKindEnabled(preferences, "needs_input")).toBe(true);
    expect(isNotificationKindEnabled(preferences, "turn_finished")).toBe(false);
    expect(isNotificationKindEnabled({ ...preferences, enabled: false }, "needs_input")).toBe(
      false
    );
  });
});

describe("push device registration", () => {
  it("accepts Expo push tokens on supported platforms", () => {
    for (const token of ["ExponentPushToken[abc-DEF_123]", "ExpoPushToken[xyz]"]) {
      expect(pushDeviceRegistrationSchema.safeParse({ token, platform: "android" }).success).toBe(
        true
      );
    }
  });

  it("rejects anything else", () => {
    for (const body of [
      { token: "fcm-raw-token", platform: "android" },
      { token: "ExponentPushToken[]", platform: "android" },
      { token: "ExponentPushToken[a]", platform: "web" },
      { token: `ExponentPushToken[${"a".repeat(300)}]`, platform: "ios" },
      { token: "ExponentPushToken[a]", platform: "ios", extra: true },
    ]) {
      expect(pushDeviceRegistrationSchema.safeParse(body).success, JSON.stringify(body)).toBe(
        false
      );
    }
  });
});
