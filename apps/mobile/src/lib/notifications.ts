/**
 * Notification kinds and preferences, mirrored from the control plane's
 * `@open-inspect/shared/types/push-notifications` (this app is outside the npm workspaces, so it
 * keeps its own copy, as api-types.ts does).
 */

export const SESSION_NOTIFICATION_KINDS = [
  "needs_input",
  "turn_finished",
  "session_failed",
  "pr_opened",
] as const;

export const BUDGET_NOTIFICATION_KINDS = [
  "budget_price_change",
  "budget_missed_charge",
  "budget_new_subscription",
] as const;

export const NOTIFICATION_KINDS = [...SESSION_NOTIFICATION_KINDS, ...BUDGET_NOTIFICATION_KINDS];

export type NotificationKind =
  (typeof SESSION_NOTIFICATION_KINDS)[number] | (typeof BUDGET_NOTIFICATION_KINDS)[number];

export interface NotificationPreferences {
  enabled: boolean;
  kinds: Record<NotificationKind, boolean>;
}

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

/** How the settings screen describes each kind. */
export const NOTIFICATION_KIND_COPY: Record<NotificationKind, { label: string; detail: string }> = {
  needs_input: {
    label: "Needs your input",
    detail: "The agent is waiting on you: a question, an approval, or a paused session.",
  },
  turn_finished: {
    label: "Turn finished",
    detail: "The agent finished working and is ready for your next prompt.",
  },
  session_failed: {
    label: "Session failed",
    detail: "The agent stopped with an error, or its sandbox failed to start.",
  },
  pr_opened: {
    label: "Pull request opened",
    detail: "The agent opened a pull request.",
  },
  budget_price_change: {
    label: "Price changed",
    detail: "A subscription or bill charged a different amount.",
  },
  budget_missed_charge: {
    label: "Missed charge",
    detail: "A recurring payment didn't charge when expected.",
  },
  budget_new_subscription: {
    label: "New subscription",
    detail: "A new recurring payment started.",
  },
};

/** The Android channels the control plane sends to (SESSION_ and BUDGET_NOTIFICATION_CHANNEL_ID). */
export const SESSION_NOTIFICATION_CHANNEL_ID = "sessions";
export const BUDGET_NOTIFICATION_CHANNEL_ID = "budget";

/** What a tapped notification opens. */
export type NotificationTarget =
  | { screen: "session"; id: string }
  | { screen: "recurring-series"; id: string }
  | { screen: "recurring" };

function nonEmpty(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/**
 * What a tapped notification is about, from the `data` the control plane sends: a session
 * (`{ sessionId, kind }`), or one of Budget's recurring payments (`{ budgetScreen, budgetSeriesId }`,
 * without the id for a summary of several). Null for anything else, so a stray one opens nothing.
 */
export function notificationTarget(data: unknown): NotificationTarget | null {
  if (typeof data !== "object" || data === null) return null;
  const record = data as Record<string, unknown>;
  const sessionId = nonEmpty(record.sessionId);
  if (sessionId) return { screen: "session", id: sessionId };
  if (record.budgetScreen !== "recurring") return null;
  const seriesId = nonEmpty(record.budgetSeriesId);
  return seriesId ? { screen: "recurring-series", id: seriesId } : { screen: "recurring" };
}

/** Turn one kind on or off without touching the others. */
export function withKind(
  preferences: NotificationPreferences,
  kind: NotificationKind,
  enabled: boolean
): NotificationPreferences {
  return { ...preferences, kinds: { ...preferences.kinds, [kind]: enabled } };
}
