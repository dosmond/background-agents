/**
 * Push notifications for the mobile app: the routes that register devices and save preferences,
 * and the session events that notify the owner through Expo's push service.
 */

import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  type NotificationPreferences,
} from "@open-inspect/shared/types/push-notifications";
import { EXPO_PUSH_SEND_URL } from "../../src/notifications/expo-push-client";
import { PushNotificationStore } from "../../src/notifications/push-store";
import { initSession, queryDO, seedMessage } from "./helpers";
import {
  issueToken,
  OTHER,
  OWNER,
  seedTokenOwners,
  withToken,
} from "./personal-access-token-helpers";

beforeEach(seedTokenOwners);
afterEach(() => {
  vi.restoreAllMocks();
});

const PHONE = "ExponentPushToken[integration-phone]";

async function devices(userId: string) {
  const { results } = await env.DB.prepare(
    "SELECT token, platform FROM push_devices WHERE user_id = ? ORDER BY token"
  )
    .bind(userId)
    .all<{ token: string; platform: string }>();
  return results;
}

describe("push notification tables", () => {
  it("are created by the migrations", async () => {
    const { results } = await env.DB.prepare(
      `SELECT name FROM sqlite_master
       WHERE type = 'table' AND name IN ('push_devices', 'notification_preferences')
       ORDER BY name`
    ).all<{ name: string }>();
    expect(results.map((row) => row.name)).toEqual(["notification_preferences", "push_devices"]);
  });
});

describe("POST /push-devices and DELETE /push-devices/:token", () => {
  it("registers and unregisters the caller's device with a sessions.read token", async () => {
    const token = await issueToken(OWNER, ["sessions.read"]);

    const registered = await withToken(token, "/push-devices", {
      method: "POST",
      body: { token: PHONE, platform: "android" },
    });
    expect(registered.status).toBe(200);
    await expect(devices(OWNER)).resolves.toEqual([{ token: PHONE, platform: "android" }]);

    const removed = await withToken(token, `/push-devices/${encodeURIComponent(PHONE)}`, {
      method: "DELETE",
    });
    expect(removed.status).toBe(200);
    await expect(removed.json()).resolves.toEqual({ removed: true });
    await expect(devices(OWNER)).resolves.toEqual([]);
  });

  it("refuses a token without sessions.read", async () => {
    const token = await issueToken(OWNER, ["repositories.read"]);

    const response = await withToken(token, "/push-devices", {
      method: "POST",
      body: { token: PHONE, platform: "android" },
    });

    expect(response.status).toBe(403);
    await expect(devices(OWNER)).resolves.toEqual([]);
  });

  it("rejects anything but an Expo push token", async () => {
    const token = await issueToken(OWNER, ["sessions.read"]);

    for (const body of [
      { token: "raw-fcm-token", platform: "android" },
      { token: PHONE, platform: "web" },
      { token: PHONE },
    ]) {
      const response = await withToken(token, "/push-devices", { method: "POST", body });
      expect(response.status, JSON.stringify(body)).toBe(400);
    }
    const response = await withToken(token, "/push-devices/not-a-token", { method: "DELETE" });
    expect(response.status).toBe(400);
  });

  it("leaves another person's device registered", async () => {
    await new PushNotificationStore(env.DB).registerDevice(OTHER, {
      token: PHONE,
      platform: "ios",
    });
    const token = await issueToken(OWNER, ["sessions.read"]);

    const response = await withToken(token, `/push-devices/${encodeURIComponent(PHONE)}`, {
      method: "DELETE",
    });

    await expect(response.json()).resolves.toEqual({ removed: false });
    await expect(devices(OTHER)).resolves.toEqual([{ token: PHONE, platform: "ios" }]);
  });
});

describe("GET and PUT /notification-preferences", () => {
  const custom: NotificationPreferences = {
    enabled: true,
    kinds: {
      needs_input: true,
      turn_finished: true,
      session_failed: false,
      pr_opened: true,
      budget_price_change: false,
      budget_missed_charge: true,
      budget_new_subscription: true,
    },
  };

  it("returns the defaults, then what the caller saved", async () => {
    const token = await issueToken(OWNER, ["sessions.read"]);

    const initial = await withToken(token, "/notification-preferences");
    expect(initial.status).toBe(200);
    await expect(initial.json()).resolves.toEqual({
      preferences: DEFAULT_NOTIFICATION_PREFERENCES,
    });

    const saved = await withToken(token, "/notification-preferences", {
      method: "PUT",
      body: { preferences: custom },
    });
    expect(saved.status).toBe(200);
    await expect(saved.json()).resolves.toEqual({ preferences: custom });

    const reread = await withToken(token, "/notification-preferences");
    await expect(reread.json()).resolves.toEqual({ preferences: custom });
    // Someone else's preferences are untouched.
    await expect(new PushNotificationStore(env.DB).getPreferences(OTHER)).resolves.toEqual(
      DEFAULT_NOTIFICATION_PREFERENCES
    );
  });

  it("rejects incomplete preferences", async () => {
    const token = await issueToken(OWNER, ["sessions.read"]);

    const response = await withToken(token, "/notification-preferences", {
      method: "PUT",
      body: { preferences: { enabled: true, kinds: { needs_input: true } } },
    });

    expect(response.status).toBe(400);
  });
});

describe("a session notifying its owner", () => {
  /** Answers Expo's send endpoint, reporting the device as gone so no receipt check follows. */
  function stubExpo() {
    const realFetch = globalThis.fetch;
    return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (String(input) !== EXPO_PUSH_SEND_URL) return realFetch(input, init);
      const messages = JSON.parse(String(init?.body)) as unknown[];
      return Response.json({
        data: messages.map(() => ({
          status: "error",
          message: "gone",
          details: { error: "DeviceNotRegistered" },
        })),
      });
    });
  }

  function sentMessages(spy: ReturnType<typeof stubExpo>) {
    return spy.mock.calls
      .filter(([input]) => String(input) === EXPO_PUSH_SEND_URL)
      .flatMap(
        ([, init]) => JSON.parse(String(init?.body)) as Array<{ to: string; data: unknown }>
      );
  }

  async function runningSession() {
    const session = await initSession({
      userId: OWNER,
      canonicalUserId: OWNER,
      title: "Fix the login bug",
    });
    const [{ id: ownerId }] = await queryDO<{ id: string }>(
      session.stub,
      "SELECT id FROM participants WHERE role = 'owner'"
    );
    await seedMessage(session.stub, {
      id: "message-1",
      authorId: ownerId,
      content: "Fix it",
      source: "web",
      status: "processing",
      createdAt: Date.now() - 1000,
      startedAt: Date.now() - 500,
    });
    await queryDO(session.stub, "UPDATE session SET status = 'active'");
    return session;
  }

  async function sendEvent(stub: DurableObjectStub, event: Record<string, unknown>) {
    const response = await stub.fetch("http://internal/internal/sandbox-event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sandboxId: "sb-1", timestamp: Date.now() / 1000, ...event }),
    });
    expect(response.status).toBe(200);
  }

  it("notifies the owner's device when a turn fails, and forgets a device that is gone", async () => {
    await new PushNotificationStore(env.DB).registerDevice(OWNER, {
      token: PHONE,
      platform: "android",
    });
    const spy = stubExpo();
    const { stub, sessionName } = await runningSession();

    await sendEvent(stub, {
      type: "execution_complete",
      messageId: "message-1",
      success: false,
      error: "Sandbox crashed",
    });

    await vi.waitFor(() =>
      expect(sentMessages(spy)).toEqual([
        expect.objectContaining({
          to: PHONE,
          title: "Session failed: Fix the login bug",
          body: "Sandbox crashed",
          data: { sessionId: sessionName, kind: "session_failed" },
        }),
      ])
    );
    await vi.waitFor(async () => expect(await devices(OWNER)).toEqual([]));
  });

  it("notifies a finished turn only when the owner turned that kind on", async () => {
    const store = new PushNotificationStore(env.DB);
    await store.registerDevice(OWNER, { token: PHONE, platform: "android" });
    const spy = stubExpo();

    const first = await runningSession();
    await sendEvent(first.stub, {
      type: "execution_complete",
      messageId: "message-1",
      success: true,
    });
    // Background work settles quickly; give it a moment before asserting nothing was sent.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(sentMessages(spy)).toEqual([]);

    await store.setPreferences(OWNER, {
      ...DEFAULT_NOTIFICATION_PREFERENCES,
      kinds: { ...DEFAULT_NOTIFICATION_PREFERENCES.kinds, turn_finished: true },
    });
    const second = await runningSession();
    await sendEvent(second.stub, {
      type: "execution_complete",
      messageId: "message-1",
      success: true,
    });

    await vi.waitFor(() =>
      expect(sentMessages(spy)).toEqual([
        expect.objectContaining({
          data: { sessionId: second.sessionName, kind: "turn_finished" },
        }),
      ])
    );
  });

  it("tells the owner the agent needs them when the cost limit pauses the session", async () => {
    await new PushNotificationStore(env.DB).registerDevice(OWNER, {
      token: PHONE,
      platform: "android",
    });
    const spy = stubExpo();
    const { stub, sessionName } = await runningSession();
    await queryDO(stub, "UPDATE session SET max_cost_usd = 1");

    await sendEvent(stub, {
      type: "step_finish",
      messageId: "message-1",
      stepId: "step-1",
      cost: 2,
      messageCostUsd: 2,
    });

    await vi.waitFor(() =>
      expect(sentMessages(spy)).toEqual([
        expect.objectContaining({
          body: "Session cost limit reached: $2.00 of $1.00. Execution stopped. Raise the limit to continue.",
          data: { sessionId: sessionName, kind: "needs_input" },
        }),
      ])
    );
    // The stopped turn is not reported a second time as a failure.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(sentMessages(spy).map((message) => (message.data as { kind: string }).kind)).toEqual([
      "needs_input",
    ]);
  });
});
