import { DatabaseSync } from "node:sqlite";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RecurringAlertPush } from "@open-inspect/budget-advisor";
import { DEFAULT_NOTIFICATION_PREFERENCES } from "@open-inspect/shared/types/push-notifications";
import { applyMigrations } from "../node/migrate";
import { createNodeSqlDatabase, type NodeSqlDatabase } from "../node/sqlite-database";
import { EXPO_PUSH_SEND_URL } from "../notifications/expo-push-client";
import { PushNotificationStore } from "../notifications/push-store";
import {
  BUDGET_NOTIFICATION_CHANNEL_ID,
  MAX_SEPARATE_BUDGET_PUSHES,
  notifyBudgetOwner,
} from "./notify";

const MIGRATIONS_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../terraform/d1/migrations"
);
const OWNER = "owner-user";
const MEMBER = "member-user";
const OWNER_PHONE = "ExponentPushToken[owner-phone]";
const OWNER_TABLET = "ExponentPushToken[owner-tablet]";
const MEMBER_PHONE = "ExponentPushToken[member-phone]";

let db: NodeSqlDatabase;
let store: PushNotificationStore;

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const sqlite = new DatabaseSync(":memory:");
  applyMigrations(sqlite, MIGRATIONS_DIR);
  db = createNodeSqlDatabase(sqlite);
  store = new PushNotificationStore(db);
  for (const userId of [OWNER, MEMBER]) {
    await db
      .prepare(`INSERT INTO users (id, display_name, created_at, updated_at) VALUES (?, ?, 1, 1)`)
      .bind(userId, userId)
      .run();
  }
  await db
    .prepare(`UPDATE user_role_assignments SET role_id = 'role_builtin_owner' WHERE user_id = ?`)
    .bind(OWNER)
    .run();
  await store.registerDevice(OWNER, { token: OWNER_PHONE, platform: "ios" });
  await store.registerDevice(OWNER, { token: OWNER_TABLET, platform: "android" });
  await store.registerDevice(MEMBER, { token: MEMBER_PHONE, platform: "ios" });
});

afterEach(() => {
  db.close();
  vi.restoreAllMocks();
});

function fakeExpo(options: { gone?: string[]; fail?: boolean } = {}) {
  const sent: Array<Record<string, unknown>> = [];
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (options.fail) return new Response("unavailable", { status: 503 });
    if (url !== EXPO_PUSH_SEND_URL) return new Response("unexpected", { status: 404 });
    const messages = JSON.parse(String(init.body)) as Array<Record<string, unknown>>;
    sent.push(...messages);
    return Response.json({
      data: messages.map((message, index) =>
        options.gone?.includes(String(message.to))
          ? { status: "error", details: { error: "DeviceNotRegistered" } }
          : { status: "ok", id: `ticket-${index}` }
      ),
    });
  });
  return { fetch, sent };
}

function push(kind: RecurringAlertPush["kind"], index = 0): RecurringAlertPush {
  return {
    alertId: `alert-${kind}-${index}`,
    kind,
    seriesId: `series-${index}`,
    title: `Title ${kind} ${index}`,
    body: `Body ${kind} ${index}`,
  };
}

describe("notifyBudgetOwner", () => {
  it("sends each alert to every Owner device, and nothing to anyone else", async () => {
    const expo = fakeExpo();
    await notifyBudgetOwner({ db, fetch: expo.fetch }, [push("price_change")]);
    expect(expo.sent).toEqual(
      [OWNER_PHONE, OWNER_TABLET].map((to) => ({
        to,
        title: "Title price_change 0",
        body: "Body price_change 0",
        data: {
          budgetScreen: "recurring",
          kind: "budget_price_change",
          budgetSeriesId: "series-0",
        },
        sound: "default",
        channelId: BUDGET_NOTIFICATION_CHANNEL_ID,
        priority: "default",
      }))
    );
  });

  it("leaves out kinds the Owner turned off, and everything when notifications are off", async () => {
    const expo = fakeExpo();
    await store.setPreferences(OWNER, {
      enabled: true,
      kinds: { ...DEFAULT_NOTIFICATION_PREFERENCES.kinds, budget_missed_charge: false },
    });
    await notifyBudgetOwner({ db, fetch: expo.fetch }, [
      push("missed_charge"),
      push("new_subscription"),
    ]);
    expect(expo.sent.map((message) => message.title)).toEqual([
      "Title new_subscription 0",
      "Title new_subscription 0",
    ]);

    await store.setPreferences(OWNER, { ...DEFAULT_NOTIFICATION_PREFERENCES, enabled: false });
    expo.sent.length = 0;
    await notifyBudgetOwner({ db, fetch: expo.fetch }, [push("new_subscription")]);
    expect(expo.sent).toEqual([]);
    expect(expo.fetch).toHaveBeenCalledTimes(1);
  });

  it(`folds more than ${MAX_SEPARATE_BUDGET_PUSHES} alerts into one summary`, async () => {
    const expo = fakeExpo();
    const many = Array.from({ length: MAX_SEPARATE_BUDGET_PUSHES + 1 }, (_, index) =>
      push("new_subscription", index)
    );
    await notifyBudgetOwner({ db, fetch: expo.fetch }, many);
    expect(expo.sent).toHaveLength(2);
    expect(expo.sent[0]).toMatchObject({
      to: OWNER_PHONE,
      title: `${many.length} recurring payment updates`,
      body: many.map((item) => item.title).join(" · "),
      data: { budgetScreen: "recurring" },
    });
  });

  it("forgets devices Expo reports as gone, and throws when Expo is down", async () => {
    await notifyBudgetOwner({ db, fetch: fakeExpo({ gone: [OWNER_TABLET] }).fetch }, [
      push("price_change"),
    ]);
    const { results } = await db
      .prepare(`SELECT token FROM push_devices WHERE user_id = ?`)
      .bind(OWNER)
      .all<{ token: string }>();
    expect(results.map((row) => row.token)).toEqual([OWNER_PHONE]);

    await expect(
      notifyBudgetOwner({ db, fetch: fakeExpo({ fail: true }).fetch }, [push("price_change")])
    ).rejects.toThrow();
  });
});
