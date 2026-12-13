/**
 * The desktop app's check-in for sessions that run on its owner's computer: who may call it, and
 * that queued launches reach only their owner, once.
 */

import { TEST_MODELS } from "@open-inspect/shared/models";
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import {
  CLOSED_SESSIONS_MAX_IDS,
  LOCAL_COMMAND_TTL_MS,
  LOCAL_HOST_ONLINE_WINDOW_MS,
  LOCAL_HOST_SEEN_REFRESH_MS,
  LocalSandboxHostStore,
} from "../../src/sandbox/local/host-store";
import { initSession, queryDO, waitForSandboxStatus } from "./helpers";
import {
  issueToken,
  OTHER,
  OWNER,
  seedTokenOwners,
  withToken,
} from "./personal-access-token-helpers";

beforeEach(seedTokenOwners);

const HOST = { name: "Studio Mac", runnerVersion: "0.1.0" };

function launch(id: string, sessionId = "session-1") {
  return {
    kind: "launch" as const,
    id,
    sessionId,
    sandboxId: `sandbox-${id}`,
    bootstrapUrl: `https://cp.test/sessions/${sessionId}/sandbox-bootstrap`,
    bootstrapToken: `token-${id}`,
  };
}

describe("POST /local-host/check-in", () => {
  it("marks the caller's computer online and returns its queued requests", async () => {
    const token = await issueToken(OWNER, ["sessions.sandbox_access"]);
    await new LocalSandboxHostStore(env.DB).enqueue(OWNER, launch("a"));

    const response = await withToken(token, "/local-host/check-in", {
      method: "POST",
      body: HOST,
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ commands: [launch("a")] });
    await expect(new LocalSandboxHostStore(env.DB).isOnline(OWNER)).resolves.toBe(true);
  });

  it("points a launch's bootstrap URL at the address the computer called", async () => {
    const token = await issueToken(OWNER, ["sessions.sandbox_access"]);
    // Queued on another of the control plane's addresses (e.g. its custom domain).
    await new LocalSandboxHostStore(env.DB).enqueue(OWNER, {
      ...launch("a"),
      bootstrapUrl: "https://api.example.com/sessions/session-1/sandbox-bootstrap",
    });

    const response = await withToken(token, "/local-host/check-in", {
      method: "POST",
      body: HOST,
    });

    await expect(response.json()).resolves.toEqual({ commands: [launch("a")] });
  });

  it("audits a refused check-in but not an allowed one, which the computer repeats every few seconds", async () => {
    const audited = async () =>
      (
        await env.DB.prepare(
          `SELECT COUNT(*) AS n FROM authorization_audit_events WHERE resource_id = '/local-host/check-in'`
        ).first<{ n: number }>()
      )?.n;
    const before = await audited();

    await withToken(await issueToken(OWNER, ["sessions.sandbox_access"]), "/local-host/check-in", {
      method: "POST",
      body: HOST,
    });
    await expect(audited()).resolves.toBe(before);

    await withToken(await issueToken(OWNER, ["sessions.read"]), "/local-host/check-in", {
      method: "POST",
      body: HOST,
    });
    await expect(audited()).resolves.toBe((before ?? 0) + 1);
  });

  it("refuses a token without sandbox access", async () => {
    const token = await issueToken(OWNER, ["sessions.read"]);

    const response = await withToken(token, "/local-host/check-in", {
      method: "POST",
      body: HOST,
    });

    expect(response.status).toBe(403);
    await expect(new LocalSandboxHostStore(env.DB).isOnline(OWNER)).resolves.toBe(false);
  });

  it("rejects a malformed check-in", async () => {
    const token = await issueToken(OWNER, ["sessions.sandbox_access"]);

    const response = await withToken(token, "/local-host/check-in", {
      method: "POST",
      body: { name: "" },
    });

    expect(response.status).toBe(400);
  });
});

describe("a sign-in that may only start sessions on a computer", () => {
  const PHONE_GRANT = ["sessions.create", "sessions.local_start"] as const;

  it("starts one there", async () => {
    const token = await issueToken(OWNER, [...PHONE_GRANT]);

    const response = await withToken(token, "/sessions", {
      method: "POST",
      body: {
        title: "Local",
        harness: "opencode",
        model: TEST_MODELS.default,
        sandboxBackend: "local",
      },
    });

    expect(response.status).toBe(201);
  });

  it("cannot check in as that computer and collect its sessions", async () => {
    const token = await issueToken(OWNER, [...PHONE_GRANT]);
    const store = new LocalSandboxHostStore(env.DB);
    await store.enqueue(OWNER, launch("a"));

    const response = await withToken(token, "/local-host/check-in", {
      method: "POST",
      body: HOST,
    });

    expect(response.status).toBe(403);
    await expect(store.checkIn(OWNER, HOST)).resolves.toEqual([launch("a")]);
  });

  it("is refused without either permission, with a code the app can act on", async () => {
    const token = await issueToken(OWNER, ["sessions.create"]);

    const response = await withToken(token, "/sessions", {
      method: "POST",
      body: { harness: "opencode", model: TEST_MODELS.default, sandboxBackend: "local" },
    });

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ code: "local_start_not_allowed" });
  });
});

describe("GET /local-host/status", () => {
  it("says whether the caller's own computer has checked in", async () => {
    const token = await issueToken(OWNER, ["sessions.create"]);
    const store = new LocalSandboxHostStore(env.DB);
    const status = async () => (await withToken(token, "/local-host/status")).json();

    await store.checkIn(OTHER, HOST);
    await expect(status()).resolves.toEqual({ online: false });

    await store.checkIn(OWNER, HOST);
    await expect(status()).resolves.toEqual({ online: true });
  });

  it("refuses a token that cannot create sessions", async () => {
    const token = await issueToken(OWNER, ["sessions.read"]);

    expect((await withToken(token, "/local-host/status")).status).toBe(403);
  });
});

describe("POST /local-host/closed-sessions", () => {
  async function seedSession(id: string, userId: string, status: string) {
    await env.DB.prepare(
      `INSERT INTO sessions (id, user_id, visibility, status, created_at, updated_at)
       VALUES (?, ?, 'private', ?, 1, 1)`
    )
      .bind(id, userId, status)
      .run();
  }

  beforeEach(async () => {
    await env.DB.prepare(`DELETE FROM sessions WHERE id LIKE 'closed-check-%'`).run();
  });

  const ask = async (token: string, sessionIds: unknown) =>
    withToken(token, "/local-host/closed-sessions", { method: "POST", body: { sessionIds } });

  it("names the caller's archived and cancelled sessions, and only those", async () => {
    await seedSession("closed-check-active", OWNER, "active");
    await seedSession("closed-check-completed", OWNER, "completed");
    await seedSession("closed-check-archived", OWNER, "archived");
    await seedSession("closed-check-cancelled", OWNER, "cancelled");
    await seedSession("closed-check-others", OTHER, "archived");
    const token = await issueToken(OWNER, ["sessions.sandbox_access"]);

    const response = await ask(token, [
      "closed-check-active",
      "closed-check-completed",
      "closed-check-archived",
      "closed-check-cancelled",
      "closed-check-others",
      "closed-check-missing",
    ]);

    expect(response.status).toBe(200);
    const { closed } = (await response.json()) as { closed: string[] };
    expect(closed.sort()).toEqual(["closed-check-archived", "closed-check-cancelled"]);
  });

  it("answers an empty list with no sessions", async () => {
    const token = await issueToken(OWNER, ["sessions.sandbox_access"]);

    await expect((await ask(token, [])).json()).resolves.toEqual({ closed: [] });
  });

  it("refuses a token without sandbox access", async () => {
    const token = await issueToken(OWNER, ["sessions.read"]);

    expect((await ask(token, ["closed-check-archived"])).status).toBe(403);
  });

  it("rejects more sessions than one request may ask about", async () => {
    const token = await issueToken(OWNER, ["sessions.sandbox_access"]);
    const ids = Array.from({ length: CLOSED_SESSIONS_MAX_IDS + 1 }, (_, i) => `closed-check-${i}`);

    expect((await ask(token, ids)).status).toBe(400);
  });
});

describe("LocalSandboxHostStore", () => {
  it("delivers a request only to its owner, and only once", async () => {
    const store = new LocalSandboxHostStore(env.DB);
    await store.enqueue(OWNER, launch("a"));

    await expect(store.checkIn(OTHER, HOST)).resolves.toEqual([]);
    await expect(store.checkIn(OWNER, HOST)).resolves.toEqual([launch("a")]);
    await expect(store.checkIn(OWNER, HOST)).resolves.toEqual([]);
  });

  it("delivers requests oldest first, so a stop follows the launch it stops", async () => {
    let now = 1_000;
    const store = new LocalSandboxHostStore(env.DB, () => now);
    await store.enqueue(OWNER, launch("z"));
    now += 1;
    await store.enqueue(OWNER, { kind: "stop", id: "a", sessionId: "session-1", sandboxId: "x" });

    const commands = await store.checkIn(OWNER, HOST);

    expect(commands.map((command) => command.kind)).toEqual(["launch", "stop"]);
  });

  it("drops requests the computer did not collect in time", async () => {
    let now = 1_000;
    const store = new LocalSandboxHostStore(env.DB, () => now);
    await store.enqueue(OWNER, launch("a"));
    now += LOCAL_COMMAND_TTL_MS;

    await expect(store.checkIn(OWNER, HOST)).resolves.toEqual([]);
  });

  it("rewrites the last check-in time only once it is stale, so a computer stays online", async () => {
    let now = 1_000;
    const store = new LocalSandboxHostStore(env.DB, () => now);
    const lastSeen = async () =>
      (
        await env.DB.prepare(`SELECT last_seen_at FROM local_sandbox_hosts WHERE user_id = ?`)
          .bind(OWNER)
          .first<{ last_seen_at: number }>()
      )?.last_seen_at;

    await store.checkIn(OWNER, HOST);
    now += LOCAL_HOST_SEEN_REFRESH_MS - 1;
    await store.checkIn(OWNER, HOST);
    await expect(lastSeen()).resolves.toBe(1_000);

    await store.checkIn(OWNER, { ...HOST, runnerVersion: "0.2.0" });
    await expect(lastSeen()).resolves.toBe(now);

    const refreshedAt = now;
    now += LOCAL_HOST_SEEN_REFRESH_MS;
    await store.checkIn(OWNER, { ...HOST, runnerVersion: "0.2.0" });
    await expect(lastSeen()).resolves.toBe(now);
    expect(now - refreshedAt).toBeLessThan(LOCAL_HOST_ONLINE_WINDOW_MS);
    await expect(store.isOnline(OWNER)).resolves.toBe(true);
  });

  it("counts a computer online only shortly after it checked in", async () => {
    let now = 1_000;
    const store = new LocalSandboxHostStore(env.DB, () => now);
    await expect(store.isOnline(OWNER)).resolves.toBe(false);

    await store.checkIn(OWNER, HOST);
    now += LOCAL_HOST_ONLINE_WINDOW_MS;
    await expect(store.isOnline(OWNER)).resolves.toBe(true);

    now += 1;
    await expect(store.isOnline(OWNER)).resolves.toBe(false);
  });
});

describe("a session that runs on its owner's computer", () => {
  async function promptLocalSession() {
    const session = await initSession({
      sandboxBackend: "local",
      userId: OWNER,
      canonicalUserId: OWNER,
    });
    const response = await session.stub.fetch("http://internal/internal/prompt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: "Fix the bug", authorId: OWNER, source: "web" }),
    });
    expect(response.status).toBe(200);
    return session;
  }

  async function commandsFor(userId: string): Promise<Array<{ kind: string; session_id: string }>> {
    const { results } = await env.DB.prepare(
      "SELECT kind, session_id FROM local_sandbox_commands WHERE user_id = ?"
    )
      .bind(userId)
      .all<{ kind: string; session_id: string }>();
    return results;
  }

  async function waitForCommands(
    userId: string
  ): Promise<Array<{ kind: string; session_id: string }>> {
    const deadline = Date.now() + 4_000;
    while (Date.now() < deadline) {
      const results = await commandsFor(userId);
      if (results.length > 0) return results;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return [];
  }

  it("records where its sandbox runs", async () => {
    const local = await initSession({
      sandboxBackend: "local",
      userId: OWNER,
      canonicalUserId: OWNER,
    });
    const cloud = await initSession();

    await expect(
      queryDO<{ sandbox_backend: string }>(local.stub, "SELECT sandbox_backend FROM session")
    ).resolves.toEqual([{ sandbox_backend: "local" }]);
    await expect(
      queryDO<{ sandbox_backend: string }>(cloud.stub, "SELECT sandbox_backend FROM session")
    ).resolves.toEqual([{ sandbox_backend: "cloud" }]);
  });

  async function promptAs(
    stub: DurableObjectStub,
    authorId: string,
    canonicalUserId: string | null = authorId
  ) {
    return stub.fetch("http://internal/internal/prompt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: "Hi", authorId, canonicalUserId, source: "web" }),
    });
  }

  it("takes prompts only from its owner, since its agent runs as the owner", async () => {
    const { stub } = await initSession({
      sandboxBackend: "local",
      userId: OWNER,
      canonicalUserId: OWNER,
    });

    const other = await promptAs(stub, OTHER);
    expect(other.status).toBe(403);
    await expect(other.json()).resolves.toMatchObject({ code: "LOCAL_SESSION_OWNER_ONLY" });
    // A refused author does not join the session.
    await expect(
      queryDO<{ n: number }>(
        stub,
        "SELECT COUNT(*) AS n FROM participants WHERE user_id = ?",
        OTHER
      )
    ).resolves.toEqual([{ n: 0 }]);

    expect((await promptAs(stub, OWNER)).status).toBe(200);
  });

  it("recognizes the owner by account when they prompt from another identity", async () => {
    const { stub } = await initSession({
      sandboxBackend: "local",
      userId: OWNER,
      canonicalUserId: OWNER,
    });

    expect((await promptAs(stub, "slack:U123", OWNER)).status).toBe(200);
    expect((await promptAs(stub, "slack:U999", OTHER)).status).toBe(403);
  });

  it("starts private unless its creator chooses otherwise", async () => {
    const token = await issueToken(OWNER, ["sessions.create", "sessions.sandbox_access"]);
    const visibilityOf = async (body: Record<string, unknown>) => {
      const response = await withToken(token, "/sessions", {
        method: "POST",
        body: { title: "Local", harness: "opencode", model: TEST_MODELS.default, ...body },
      });
      if (response.status !== 201) throw new Error(`${response.status} ${await response.text()}`);
      const { sessionId } = await response.json<{ sessionId: string }>();
      const row = await env.DB.prepare("SELECT visibility FROM sessions WHERE id = ?")
        .bind(sessionId)
        .first<{ visibility: string }>();
      return row?.visibility;
    };

    await expect(visibilityOf({ sandboxBackend: "local" })).resolves.toBe("private");
    await expect(visibilityOf({ sandboxBackend: "local", visibility: "workspace" })).resolves.toBe(
      "workspace"
    );
    await expect(visibilityOf({})).resolves.toBe("workspace");
  });

  it("leaves cloud sessions open to every admitted author", async () => {
    const { stub } = await initSession({ userId: OWNER, canonicalUserId: OWNER });

    expect((await promptAs(stub, OTHER)).status).toBe(200);
  });

  it("queues its launch for the owner's computer when that computer is online", async () => {
    await new LocalSandboxHostStore(env.DB).checkIn(OWNER, HOST);

    const { sessionName } = await promptLocalSession();

    await expect(waitForCommands(OWNER)).resolves.toEqual([
      { kind: "launch", session_id: sessionName },
    ]);
    await expect(commandsFor(OTHER)).resolves.toEqual([]);
  });

  it("fails the launch when the owner's computer is offline", async () => {
    const { stub } = await promptLocalSession();

    await waitForSandboxStatus(stub, "failed");
    await expect(commandsFor(OWNER)).resolves.toEqual([]);
  });
});
