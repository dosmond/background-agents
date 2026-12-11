import { DatabaseSync } from "node:sqlite";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_NOTIFICATION_PREFERENCES } from "@open-inspect/shared/types/push-notifications";
import type { Logger } from "../logger";
import { applyMigrations } from "../node/migrate";
import { createNodeSqlDatabase, type NodeSqlDatabase } from "../node/sqlite-database";
import { EXPO_PUSH_RECEIPTS_URL, EXPO_PUSH_SEND_URL } from "./expo-push-client";
import {
  notifySessionOwner,
  PUSH_RECEIPT_CHECK_DELAY_MS,
  SESSION_NOTIFICATION_CHANNEL_ID,
} from "./notify-session-owner";
import { PUSH_DEVICE_REFRESH_INTERVAL_MS, PushNotificationStore } from "./push-store";

const MIGRATIONS_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../terraform/d1/migrations"
);
const OWNER = "owner-user";
const OTHER = "other-user";
const SESSION = { id: "session-1", title: "Fix the login bug" };
const PHONE = "ExponentPushToken[phone]";
const TABLET = "ExponentPushToken[tablet]";

function createLogger(): Logger {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: vi.fn(() => createLogger()),
  };
}

type FetchCall = { url: string; init: RequestInit; body: unknown };

/** An Expo push service that accepts every message, unless told a token is gone. */
function fakeExpo(
  options: { goneAtSend?: string[]; goneAtReceipt?: string[]; fail?: boolean } = {}
) {
  const calls: FetchCall[] = [];
  const ticketTokens = new Map<string, string>();
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as unknown;
    calls.push({ url, init, body });
    if (options.fail) return new Response("unavailable", { status: 503 });
    if (url === EXPO_PUSH_SEND_URL) {
      const messages = body as Array<{ to: string }>;
      return Response.json({
        data: messages.map((message, index) => {
          if (options.goneAtSend?.includes(message.to)) {
            return {
              status: "error",
              message: "not registered",
              details: { error: "DeviceNotRegistered" },
            };
          }
          const id = `ticket-${index}-${message.to}`;
          ticketTokens.set(id, message.to);
          return { status: "ok", id };
        }),
      });
    }
    if (url === EXPO_PUSH_RECEIPTS_URL) {
      const { ids } = body as { ids: string[] };
      return Response.json({
        data: Object.fromEntries(
          ids.map((id) => [
            id,
            options.goneAtReceipt?.includes(ticketTokens.get(id) ?? "")
              ? { status: "error", details: { error: "DeviceNotRegistered" } }
              : { status: "ok" },
          ])
        ),
      });
    }
    return new Response("unexpected", { status: 404 });
  });
  return { fetch, calls };
}

let db: NodeSqlDatabase;
let store: PushNotificationStore;

beforeEach(async () => {
  const sqlite = new DatabaseSync(":memory:");
  applyMigrations(sqlite, MIGRATIONS_DIR);
  db = createNodeSqlDatabase(sqlite);
  store = new PushNotificationStore(db);
  for (const userId of [OWNER, OTHER]) {
    await db
      .prepare(`INSERT INTO users (id, display_name, created_at, updated_at) VALUES (?, ?, 1, 1)`)
      .bind(userId, userId)
      .run();
  }
  await db
    .prepare(
      `INSERT INTO sessions (id, repo_owner, repo_name, status, created_at, updated_at, user_id)
       VALUES (?, 'acme', 'web', 'active', 1, 1, ?)`
    )
    .bind(SESSION.id, OWNER)
    .run();
});

afterEach(() => db.close());

async function tokens(userId: string): Promise<string[]> {
  const { results } = await db
    .prepare(`SELECT token FROM push_devices WHERE user_id = ? ORDER BY token`)
    .bind(userId)
    .all<{ token: string }>();
  return results.map((row) => row.token);
}

function notify(
  expo: ReturnType<typeof fakeExpo>,
  kind: Parameters<typeof notifySessionOwner>[1],
  options: { expoAccessToken?: string; body?: string } = {}
) {
  return notifySessionOwner(
    {
      db,
      fetch: expo.fetch,
      log: createLogger(),
      expoAccessToken: options.expoAccessToken,
      sleep: async () => {},
    },
    kind,
    SESSION,
    options.body ? { body: options.body } : {}
  );
}

describe("notifySessionOwner", () => {
  it("sends one message per owner device in the shape the Expo push API takes", async () => {
    await store.registerDevice(OWNER, { token: PHONE, platform: "android" });
    await store.registerDevice(OWNER, { token: TABLET, platform: "ios" });
    await store.registerDevice(OTHER, {
      token: "ExponentPushToken[someone-else]",
      platform: "ios",
    });
    const expo = fakeExpo();

    await expect(notify(expo, "pr_opened", { body: "acme/web#7: Fix login" })).resolves.toBe(
      "sent"
    );

    const send = expo.calls.find((call) => call.url === EXPO_PUSH_SEND_URL);
    expect(send?.init.method).toBe("POST");
    expect(send?.init.headers).toEqual({
      Accept: "application/json",
      "Content-Type": "application/json",
    });
    expect(send?.body).toEqual(
      [PHONE, TABLET].map((to) => ({
        to,
        title: "Pull request opened: Fix the login bug",
        body: "acme/web#7: Fix login",
        data: { sessionId: SESSION.id, kind: "pr_opened" },
        sound: "default",
        channelId: SESSION_NOTIFICATION_CHANNEL_ID,
        priority: "default",
      }))
    );
  });

  it("authenticates to Expo when an access token is configured", async () => {
    await store.registerDevice(OWNER, { token: PHONE, platform: "android" });
    const expo = fakeExpo();

    await notify(expo, "needs_input", { expoAccessToken: "expo-secret" });

    for (const call of expo.calls) {
      expect(call.init.headers).toMatchObject({ Authorization: "Bearer expo-secret" });
    }
    expect(expo.calls[0]?.body).toEqual([
      expect.objectContaining({
        title: "Agent needs your input: Fix the login bug",
        body: "The agent is waiting for you.",
        priority: "high",
      }),
    ]);
  });

  it("follows the owner's preferences, defaulting finished turns off", async () => {
    await store.registerDevice(OWNER, { token: PHONE, platform: "android" });
    const expo = fakeExpo();

    await expect(notify(expo, "turn_finished")).resolves.toBe("disabled");
    expect(expo.fetch).not.toHaveBeenCalled();

    await store.setPreferences(OWNER, {
      enabled: true,
      kinds: { ...DEFAULT_NOTIFICATION_PREFERENCES.kinds, turn_finished: true, pr_opened: false },
    });
    await expect(notify(expo, "pr_opened")).resolves.toBe("disabled");
    await expect(notify(expo, "turn_finished")).resolves.toBe("sent");

    await store.setPreferences(OWNER, { ...DEFAULT_NOTIFICATION_PREFERENCES, enabled: false });
    expo.fetch.mockClear();
    await expect(notify(expo, "session_failed")).resolves.toBe("disabled");
    expect(expo.fetch).not.toHaveBeenCalled();
  });

  it("does nothing when the owner has no device or the session is unknown", async () => {
    const expo = fakeExpo();
    await expect(notify(expo, "needs_input")).resolves.toBe("no_recipient");

    await store.registerDevice(OWNER, { token: PHONE, platform: "android" });
    await expect(
      notifySessionOwner(
        { db, fetch: expo.fetch, log: createLogger() },
        "needs_input",
        { id: "missing", title: null },
        {}
      )
    ).resolves.toBe("no_recipient");
    expect(expo.fetch).not.toHaveBeenCalled();
  });

  it("forgets devices Expo reports as unregistered, in tickets and in receipts", async () => {
    await store.registerDevice(OWNER, { token: PHONE, platform: "android" });
    await store.registerDevice(OWNER, { token: TABLET, platform: "ios" });
    const sleep = vi.fn(async () => {});
    const expo = fakeExpo({ goneAtSend: [PHONE], goneAtReceipt: [TABLET] });

    await notifySessionOwner(
      { db, fetch: expo.fetch, log: createLogger(), sleep },
      "session_failed",
      SESSION,
      { body: "Sandbox failed to start" }
    );

    expect(sleep).toHaveBeenCalledWith(PUSH_RECEIPT_CHECK_DELAY_MS);
    const receipts = expo.calls.find((call) => call.url === EXPO_PUSH_RECEIPTS_URL);
    expect(receipts?.body).toEqual({ ids: [`ticket-1-${TABLET}`] });
    await expect(tokens(OWNER)).resolves.toEqual([]);
  });

  it("never throws when Expo is unavailable", async () => {
    await store.registerDevice(OWNER, { token: PHONE, platform: "android" });
    const log = createLogger();

    await expect(
      notifySessionOwner(
        { db, fetch: fakeExpo({ fail: true }).fetch, log },
        "needs_input",
        SESSION,
        {}
      )
    ).resolves.toBe("failed");
    expect(log.warn).toHaveBeenCalledWith(
      "push.notify_failed",
      expect.objectContaining({ kind: "needs_input" })
    );
    await expect(tokens(OWNER)).resolves.toEqual([PHONE]);
  });

  it("truncates long text to a single line", async () => {
    await store.registerDevice(OWNER, { token: PHONE, platform: "android" });
    const expo = fakeExpo();

    await notify(expo, "session_failed", { body: `Traceback:\n${"x".repeat(500)}` });

    const [message] = expo.calls[0]?.body as Array<{ body: string }>;
    expect(message?.body.startsWith("Traceback: xxx")).toBe(true);
    expect(message?.body.length).toBeLessThanOrEqual(240);
    expect(message?.body.endsWith("…")).toBe(true);
  });
});

describe("PushNotificationStore", () => {
  it("moves a token to the account that registered it last", async () => {
    await store.registerDevice(OTHER, { token: PHONE, platform: "android" });
    await store.registerDevice(OWNER, { token: PHONE, platform: "android" });

    await expect(tokens(OTHER)).resolves.toEqual([]);
    await expect(tokens(OWNER)).resolves.toEqual([PHONE]);
  });

  it("writes nothing when the same device registers again within a day", async () => {
    let now = 1_000;
    const timed = new PushNotificationStore(db, () => now);
    await timed.registerDevice(OWNER, { token: PHONE, platform: "android" });

    now += 60_000;
    await timed.registerDevice(OWNER, { token: PHONE, platform: "android" });
    const lastRegistered = () =>
      db
        .prepare(`SELECT last_registered_at FROM push_devices WHERE token = ?`)
        .bind(PHONE)
        .first<{ last_registered_at: number }>();
    await expect(lastRegistered()).resolves.toEqual({ last_registered_at: 1_000 });

    now = 1_000 + PUSH_DEVICE_REFRESH_INTERVAL_MS;
    await timed.registerDevice(OWNER, { token: PHONE, platform: "android" });
    await expect(lastRegistered()).resolves.toEqual({ last_registered_at: now });
  });

  it("unregisters only the caller's own device", async () => {
    await store.registerDevice(OWNER, { token: PHONE, platform: "android" });

    await expect(store.unregisterDevice(OTHER, PHONE)).resolves.toBe(false);
    await expect(store.unregisterDevice(OWNER, PHONE)).resolves.toBe(true);
    await expect(tokens(OWNER)).resolves.toEqual([]);
  });

  it("returns defaults until preferences are saved, and fills kinds added since", async () => {
    await expect(store.getPreferences(OWNER)).resolves.toEqual(DEFAULT_NOTIFICATION_PREFERENCES);

    await db
      .prepare(
        `INSERT INTO notification_preferences (user_id, preferences, updated_at) VALUES (?, ?, 1)`
      )
      .bind(OWNER, JSON.stringify({ enabled: true, kinds: { needs_input: false } }))
      .run();
    await expect(store.getPreferences(OWNER)).resolves.toEqual({
      enabled: true,
      kinds: { ...DEFAULT_NOTIFICATION_PREFERENCES.kinds, needs_input: false },
    });
  });
});
