/**
 * Tell a session's owner, on their phone, that something happened that they may want to act on.
 *
 * `notifySessionOwner` is the one entry point for every notification kind. It reads the owner, their
 * preferences and their devices in a single D1 query, writes nothing unless the push service reports
 * a device as gone, and never throws: a notification is a courtesy that must never fail or delay the
 * session that sent it. Callers in the session runtime submit it as background work.
 *
 * It does not skip owners who are watching the session: the web app keeps its socket "active" in a
 * hidden tab (it never sends presence updates) and the mobile app polls, so an open connection does
 * not mean the owner is looking, and suppressing on it would drop notifications for anyone who left
 * a tab open.
 */

import {
  isNotificationKindEnabled,
  type PushNotificationData,
  type SessionNotificationKind,
} from "@open-inspect/shared/types/push-notifications";
import type { SqlDatabase } from "../db/sql-database";
import type { Logger } from "../logger";
import { ExpoPushClient, type ExpoPushMessage } from "./expo-push-client";
import { PushNotificationStore } from "./push-store";

/** The Android notification channel the mobile app creates for session notifications. */
export const SESSION_NOTIFICATION_CHANNEL_ID = "sessions";
/**
 * How long after sending to check the push receipts once, to forget devices the platform reports as
 * gone. Most receipts are ready within seconds; one that is not is skipped, and the device's next
 * notification gets a check of its own.
 */
export const PUSH_RECEIPT_CHECK_DELAY_MS = 15_000;
/** Longest notification title and body sent; phones truncate long text anyway. */
const NOTIFICATION_TITLE_MAX_LENGTH = 120;
const NOTIFICATION_BODY_MAX_LENGTH = 240;

const KIND_TITLES: Record<SessionNotificationKind, string> = {
  needs_input: "Agent needs your input",
  turn_finished: "Agent finished",
  session_failed: "Session failed",
  pr_opened: "Pull request opened",
};

const KIND_DEFAULT_BODIES: Record<SessionNotificationKind, string> = {
  needs_input: "The agent is waiting for you.",
  turn_finished: "Ready for your next prompt.",
  session_failed: "The agent stopped with an error.",
  pr_opened: "The agent opened a pull request.",
};

/** The session a notification is about. `id` is the public session id the app opens. */
export interface NotifiedSession {
  id: string;
  title: string | null;
}

export interface NotificationDetail {
  /** What happened, in a sentence; each kind has a default. */
  body?: string;
}

export interface NotifySessionOwnerDeps {
  db: SqlDatabase;
  fetch: (input: string, init: RequestInit) => Promise<Response>;
  log: Logger;
  /** Expo access token, when the Expo project enforces push security. */
  expoAccessToken?: string;
  sleep?: (ms: number) => Promise<void>;
}

export type NotifyOutcome = "no_recipient" | "disabled" | "sent" | "failed";

export async function notifySessionOwner(
  deps: NotifySessionOwnerDeps,
  kind: SessionNotificationKind,
  session: NotifiedSession,
  detail: NotificationDetail = {}
): Promise<NotifyOutcome> {
  const store = new PushNotificationStore(deps.db);
  try {
    const recipient = await store.recipientForSession(session.id);
    if (!recipient) return "no_recipient";
    if (!isNotificationKindEnabled(recipient.preferences, kind)) return "disabled";

    const client = new ExpoPushClient({ fetch: deps.fetch, accessToken: deps.expoAccessToken });
    const messages = recipient.tokens.map((token) =>
      buildSessionPushMessage(token, kind, session, detail)
    );
    const sent = await client.send(messages);
    if (sent.errors.length > 0) {
      deps.log.warn("push.send_rejected", {
        event: "push.send_rejected",
        kind,
        errors: sent.errors.map((entry) => entry.error),
      });
    }
    await store.deleteTokens(sent.unregisteredTokens);
    deps.log.info("push.sent", {
      event: "push.sent",
      kind,
      devices: messages.length,
      accepted: sent.receiptTokens.size,
      unregistered: sent.unregisteredTokens.length,
    });

    if (sent.receiptTokens.size > 0) {
      const sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
      await sleep(PUSH_RECEIPT_CHECK_DELAY_MS);
      const gone = await client.unregisteredFromReceipts(sent.receiptTokens);
      await store.deleteTokens(gone);
      if (gone.length > 0) {
        deps.log.info("push.devices_unregistered", {
          event: "push.devices_unregistered",
          count: gone.length,
        });
      }
    }
    return "sent";
  } catch (error) {
    deps.log.warn("push.notify_failed", {
      event: "push.notify_failed",
      kind,
      error: error instanceof Error ? error.message : String(error),
    });
    return "failed";
  }
}

export function buildSessionPushMessage(
  token: string,
  kind: SessionNotificationKind,
  session: NotifiedSession,
  detail: NotificationDetail
): ExpoPushMessage {
  const sessionTitle = session.title?.trim();
  const data: PushNotificationData = { sessionId: session.id, kind };
  return {
    to: token,
    title: truncate(
      sessionTitle ? `${KIND_TITLES[kind]}: ${sessionTitle}` : KIND_TITLES[kind],
      NOTIFICATION_TITLE_MAX_LENGTH
    ),
    body: truncate(detail.body?.trim() || KIND_DEFAULT_BODIES[kind], NOTIFICATION_BODY_MAX_LENGTH),
    data: { ...data },
    sound: "default",
    channelId: SESSION_NOTIFICATION_CHANNEL_ID,
    priority: kind === "needs_input" || kind === "session_failed" ? "high" : "default",
  };
}

function truncate(text: string, maxLength: number): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  return singleLine.length <= maxLength ? singleLine : `${singleLine.slice(0, maxLength - 1)}…`;
}
