/**
 * Notification kinds and preferences, mirrored from the control plane's
 * `@open-inspect/shared/types/push-notifications` (this app is outside the npm workspaces, so it
 * keeps its own copy, as api-types.ts does).
 */

export const NOTIFICATION_KINDS = [
  "needs_input",
  "turn_finished",
  "session_failed",
  "pr_opened",
] as const;

export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export interface NotificationPreferences {
  enabled: boolean;
  kinds: Record<NotificationKind, boolean>;
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  enabled: true,
  kinds: { needs_input: true, turn_finished: false, session_failed: true, pr_opened: true },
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
};

/** The Android channel the control plane sends to (SESSION_NOTIFICATION_CHANNEL_ID). */
export const SESSION_NOTIFICATION_CHANNEL_ID = "sessions";

/**
 * The session a tapped notification is about, from the `data` the control plane sends
 * (`{ sessionId, kind }`). Null for anything else, so a stray notification opens nothing.
 */
export function sessionIdFromNotificationData(data: unknown): string | null {
  if (typeof data !== "object" || data === null) return null;
  const sessionId = (data as { sessionId?: unknown }).sessionId;
  return typeof sessionId === "string" && sessionId.trim() !== "" ? sessionId : null;
}

/** Turn one kind on or off without touching the others. */
export function withKind(
  preferences: NotificationPreferences,
  kind: NotificationKind,
  enabled: boolean
): NotificationPreferences {
  return { ...preferences, kinds: { ...preferences.kinds, [kind]: enabled } };
}
