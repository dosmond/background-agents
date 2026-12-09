/**
 * The desktop app's check-in for sessions that run on its owner's computer: who may call it, and
 * that queued launches reach only their owner, once.
 */

import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import {
  LOCAL_COMMAND_TTL_MS,
  LOCAL_HOST_ONLINE_WINDOW_MS,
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
