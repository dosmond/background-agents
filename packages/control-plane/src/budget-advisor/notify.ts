/**
 * Budget's recurring-payment alerts as push notifications to the Owner's phones. Budget decides
 * what is news (packages/budget-advisor, `pushRecurringAlerts`); this sends it, honouring each
 * Owner's preferences for every kind, and folds more than a few into one summary so a first sync
 * never floods the phone.
 */

import type { RecurringAlertPush } from "@open-inspect/budget-advisor";
import {
  isNotificationKindEnabled,
  type BudgetNotificationKind,
  type BudgetPushNotificationData,
} from "@open-inspect/shared/types/push-notifications";
import type { SqlDatabase } from "../db/sql-database";
import { ExpoPushClient, type ExpoPushMessage } from "../notifications/expo-push-client";
import { PushNotificationStore } from "../notifications/push-store";

/** The Android notification channel the mobile app creates for Budget's notifications. */
export const BUDGET_NOTIFICATION_CHANNEL_ID = "budget";

/** More alerts than this at once arrive as one summary. */
export const MAX_SEPARATE_BUDGET_PUSHES = 3;

const BODY_MAX_LENGTH = 240;

const ALERT_KINDS: Record<RecurringAlertPush["kind"], BudgetNotificationKind> = {
  price_change: "budget_price_change",
  missed_charge: "budget_missed_charge",
  new_subscription: "budget_new_subscription",
};

export interface BudgetNotifierDeps {
  db: SqlDatabase;
  fetch: (input: string, init: RequestInit) => Promise<Response>;
  /** Expo access token, when the Expo project enforces push security. */
  expoAccessToken?: string;
}

/** Sends `pushes` to every Owner's devices. Throws when Expo cannot be reached. */
export async function notifyBudgetOwner(
  deps: BudgetNotifierDeps,
  pushes: readonly RecurringAlertPush[]
): Promise<void> {
  const store = new PushNotificationStore(deps.db);
  const client = new ExpoPushClient({ fetch: deps.fetch, accessToken: deps.expoAccessToken });
  for (const recipient of await store.ownerRecipients()) {
    const wanted = pushes.filter((push) =>
      isNotificationKindEnabled(recipient.preferences, ALERT_KINDS[push.kind])
    );
    const messages = recipient.tokens.flatMap((token) => budgetPushMessages(token, wanted));
    if (messages.length === 0) continue;
    const sent = await client.send(messages);
    await store.deleteTokens(sent.unregisteredTokens);
    console.log(
      JSON.stringify({
        event: "budget.push_sent",
        alerts: wanted.length,
        devices: recipient.tokens.length,
        accepted: sent.receiptTokens.size,
        unregistered: sent.unregisteredTokens.length,
        errors: sent.errors.map((entry) => entry.error),
      })
    );
  }
}

/** One message per alert, or a single summary when there are more than a few. */
export function budgetPushMessages(
  token: string,
  pushes: readonly RecurringAlertPush[]
): ExpoPushMessage[] {
  if (pushes.length === 0) return [];
  if (pushes.length > MAX_SEPARATE_BUDGET_PUSHES) {
    const data: BudgetPushNotificationData = { budgetScreen: "recurring" };
    return [
      message(token, {
        title: `${pushes.length} recurring payment updates`,
        body: pushes.map((push) => push.title).join(" · "),
        data,
      }),
    ];
  }
  return pushes.map((push) => {
    const data: BudgetPushNotificationData = {
      budgetScreen: "recurring",
      kind: ALERT_KINDS[push.kind],
      budgetSeriesId: push.seriesId,
    };
    return message(token, { title: push.title, body: push.body, data });
  });
}

function message(
  token: string,
  content: { title: string; body: string; data: BudgetPushNotificationData }
): ExpoPushMessage {
  const body = content.body.replace(/\s+/g, " ").trim();
  return {
    to: token,
    title: content.title,
    body: body.length <= BODY_MAX_LENGTH ? body : `${body.slice(0, BODY_MAX_LENGTH - 1)}…`,
    data: { ...content.data },
    sound: "default",
    channelId: BUDGET_NOTIFICATION_CHANNEL_ID,
    priority: "default",
  };
}
