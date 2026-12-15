/**
 * Push notifications to a person's phone: what they can be told about, which of those they want,
 * and the device tokens they register. The control plane sends them through Expo's push service;
 * the mobile app registers devices and edits preferences. Session notifications go to the
 * session's owner; Budget's go to the deployment's Owner, whose ledger it is.
 */

import { z } from "zod";

/**
 * Why a session owner is being notified.
 *
 * - `needs_input`: the agent is blocked until the owner acts (a question, a plan or tool approval,
 *   or a paused session such as a reached cost limit).
 * - `turn_finished`: the agent finished a turn and is idle.
 * - `session_failed`: the turn ended in an error, including a sandbox that failed to start.
 * - `pr_opened`: the agent opened a pull request.
 */
export const SESSION_NOTIFICATION_KINDS = [
  "needs_input",
  "turn_finished",
  "session_failed",
  "pr_opened",
] as const;
export type SessionNotificationKind = (typeof SESSION_NOTIFICATION_KINDS)[number];

/**
 * What Budget tells its Owner about a recurring payment.
 *
 * - `budget_price_change`: a subscription or bill charged a different amount.
 * - `budget_missed_charge`: an expected charge did not come.
 * - `budget_new_subscription`: a new recurring payment started.
 */
export const BUDGET_NOTIFICATION_KINDS = [
  "budget_price_change",
  "budget_missed_charge",
  "budget_new_subscription",
] as const;
export type BudgetNotificationKind = (typeof BUDGET_NOTIFICATION_KINDS)[number];

export const NOTIFICATION_KINDS = [
  ...SESSION_NOTIFICATION_KINDS,
  ...BUDGET_NOTIFICATION_KINDS,
] as const;

export const notificationKindSchema = z.enum(NOTIFICATION_KINDS);
export type NotificationKind = z.infer<typeof notificationKindSchema>;

export const notificationPreferencesSchema = z.strictObject({
  /** Master switch: when false, nothing is sent whatever `kinds` says. */
  enabled: z.boolean(),
  kinds: z.strictObject({
    needs_input: z.boolean(),
    turn_finished: z.boolean(),
    session_failed: z.boolean(),
    pr_opened: z.boolean(),
    budget_price_change: z.boolean(),
    budget_missed_charge: z.boolean(),
    budget_new_subscription: z.boolean(),
  }),
}) satisfies z.ZodType<{ enabled: boolean; kinds: Record<NotificationKind, boolean> }>;

export type NotificationPreferences = z.infer<typeof notificationPreferencesSchema>;

/** What an owner gets before they change anything. A finished turn is too frequent to default on. */
export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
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
};

/**
 * Read stored preferences, filling anything missing or malformed from the defaults. A kind added
 * after an owner saved their preferences therefore starts at its default rather than failing.
 */
export function resolveNotificationPreferences(stored: unknown): NotificationPreferences {
  const record = isRecord(stored) ? stored : {};
  const kinds = isRecord(record.kinds) ? record.kinds : {};
  const resolved: NotificationPreferences = {
    enabled:
      typeof record.enabled === "boolean"
        ? record.enabled
        : DEFAULT_NOTIFICATION_PREFERENCES.enabled,
    kinds: { ...DEFAULT_NOTIFICATION_PREFERENCES.kinds },
  };
  for (const kind of NOTIFICATION_KINDS) {
    const value = kinds[kind];
    if (typeof value === "boolean") resolved.kinds[kind] = value;
  }
  return resolved;
}

export function isNotificationKindEnabled(
  preferences: NotificationPreferences,
  kind: NotificationKind
): boolean {
  return preferences.enabled && preferences.kinds[kind];
}

export const PUSH_PLATFORMS = ["android", "ios"] as const;
export const pushPlatformSchema = z.enum(PUSH_PLATFORMS);
export type PushPlatform = z.infer<typeof pushPlatformSchema>;

/** Longest Expo push token accepted; real ones are well under this. */
export const EXPO_PUSH_TOKEN_MAX_LENGTH = 256;

/** `ExponentPushToken[…]` (or the newer `ExpoPushToken[…]`), as `getExpoPushTokenAsync` returns. */
export const expoPushTokenSchema = z
  .string()
  .max(EXPO_PUSH_TOKEN_MAX_LENGTH)
  .regex(/^Expo(?:nent)?PushToken\[[A-Za-z0-9_-]+\]$/, "Expected an Expo push token");

export const pushDeviceRegistrationSchema = z.strictObject({
  token: expoPushTokenSchema,
  platform: pushPlatformSchema,
});

export type PushDeviceRegistration = z.infer<typeof pushDeviceRegistrationSchema>;

/** The `data` payload of a session notification, read by the app when the notification is tapped. */
export interface PushNotificationData {
  sessionId: string;
  kind: SessionNotificationKind;
}

/**
 * The `data` payload of a Budget notification. One about a single recurring payment names it;
 * a summary of several opens the Recurring screen.
 */
export interface BudgetPushNotificationData {
  budgetScreen: "recurring";
  kind?: BudgetNotificationKind;
  budgetSeriesId?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
