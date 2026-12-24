/**
 * A session on its owner's computer working as an orchestrator, through the deployed Worker
 * against real D1 and session Durable Objects: its children run on the same computer, and it can
 * steer them in any turn, including one a child's result started.
 */
import { TEST_MODELS } from "@open-inspect/shared/models";
import type { MessageSource } from "@open-inspect/shared/types/sessions";
import { SELF, env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SessionIndexStore } from "../../src/db/session-index";
import { LocalSandboxHostStore } from "../../src/sandbox/local/host-store";
import { cleanD1Tables } from "./cleanup";
import {
  initNamedSessionDO,
  queryDO,
  seedActiveUser,
  seedMessage,
  seedSandboxAuth,
  serviceFetch,
} from "./helpers";

const OWNER = "11111111111111111111111111111111";

beforeEach(async () => {
  await cleanD1Tables();
  await seedActiveUser(OWNER);
});

/** After the sessions exist: seeding a sandbox waits for the one their creation warmed to fail. */
const computerOnline = () =>
  new LocalSandboxHostStore(env.DB).checkIn(OWNER, { name: "Studio", runnerVersion: "1" });

const store = () => new SessionIndexStore(env.DB);

async function session(options: { parentSessionId?: string } = {}) {
  const id = `mac-${crypto.randomUUID()}`;
  const now = Date.now();
  const lineage = options.parentSessionId
    ? { parentSessionId: options.parentSessionId, spawnSource: "agent" as const, spawnDepth: 1 }
    : {};
  await store().create({
    id,
    ownerTeamId: null,
    visibility: "private",
    title: options.parentSessionId ? "Worker" : "Orchestrator",
    repoOwner: "acme",
    repoName: "web-app",
    model: TEST_MODELS.default,
    reasoningEffort: null,
    baseBranch: null,
    status: "active",
    userId: OWNER,
    createdAt: now,
    updatedAt: now,
    ...lineage,
  });
  const { stub } = await initNamedSessionDO(id, {
    repoOwner: "acme",
    repoName: "web-app",
    repoId: 12345,
    userId: OWNER,
    canonicalUserId: OWNER,
    model: TEST_MODELS.default,
    sandboxBackend: "local",
    ...lineage,
  });
  const token = `sb-${crypto.randomUUID()}`;
  await seedSandboxAuth(stub, { authToken: token, sandboxId: `sb-${id}` });
  const asSandbox = (path: string, body?: unknown) =>
    SELF.fetch(`https://cp.test/sessions/${id}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return { id, stub, asSandbox };
}

/** Put a session mid-turn on a prompt from `source`; only a person's is admitted to an account. */
async function runTurn(stub: DurableObjectStub, source: MessageSource = "web") {
  const [owner] = await queryDO<{ id: string }>(
    stub,
    "SELECT id FROM participants WHERE role = 'owner'"
  );
  const id = `turn-${crypto.randomUUID()}`;
  await seedMessage(stub, {
    id,
    authorId: owner!.id,
    admittedCanonicalUserId: source === "web" ? OWNER : null,
    content: "Working on it",
    source,
    status: "processing",
    createdAt: Date.now() - 1000,
    startedAt: Date.now() - 900,
  });
  await queryDO(stub, "UPDATE session SET status = 'active'");
  return id;
}

const messages = (stub: DurableObjectStub) =>
  queryDO<{ id: string; content: string; status: string; source: string }>(
    stub,
    "SELECT id, content, status, source FROM messages ORDER BY created_at"
  );

describe("an orchestrator on its owner's computer", () => {
  it.each(["web", "child_result"] as const)(
    "spawns children on the same computer during a %s turn",
    async (source) => {
      const parent = await session();
      await runTurn(parent.stub, source);
      await computerOnline();

      const response = await parent.asSandbox("/children", {
        title: "Fix the tests",
        prompt: "Fix them",
        kind: "owned",
      });
      expect(response.status).toBe(201);
      const { sessionId } = await response.json<{ sessionId: string }>();

      const childStub = env.SESSION.get(env.SESSION.idFromName(sessionId));
      expect(await queryDO(childStub, "SELECT sandbox_backend FROM session")).toEqual([
        { sandbox_backend: "local" },
      ]);
      expect(await store().get(sessionId)).toMatchObject({
        userId: OWNER,
        visibility: "private",
        childKind: "owned",
      });
      // Its launch waits for the computer to collect it.
      await vi.waitFor(async () => {
        const { results } = await env.DB.prepare(
          "SELECT kind, user_id FROM local_sandbox_commands WHERE session_id = ?"
        )
          .bind(sessionId)
          .all();
        expect(results).toEqual([{ kind: "launch", user_id: OWNER }]);
      });
    }
  );

  it("lets only its own agent start sessions on the computer", async () => {
    const parent = await session();
    await runTurn(parent.stub);

    const response = await serviceFetch(`https://cp.test/sessions/${parent.id}/children`, {
      method: "POST",
      body: JSON.stringify({ title: "Mine", prompt: "Run this", kind: "owned" }),
    });
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: expect.stringContaining("Only the session's own agent"),
    });
    expect(await store().countTotalChildren(parent.id)).toBe(0);
  });

  it("sees and prompts its private children in a turn a child's result started", async () => {
    const parent = await session();
    const child = await session({ parentSessionId: parent.id });
    await runTurn(child.stub);
    await runTurn(parent.stub, "child_result");

    const listed = await parent.asSandbox("/children");
    await expect(listed.json()).resolves.toMatchObject({ children: [{ id: child.id }] });

    const prompted = await parent.asSandbox(`/children/${child.id}/prompt`, {
      content: "Also update the docs",
    });
    expect(prompted.status).toBe(200);
    expect(await messages(child.stub)).toMatchObject([
      { status: "processing" },
      { content: "Also update the docs", status: "pending", source: "agent" },
    ]);
  });

  it("takes over a working child with an interrupting prompt", async () => {
    const parent = await session();
    const child = await session({ parentSessionId: parent.id });
    await computerOnline();
    const interruptedTurn = await runTurn(child.stub);
    await runTurn(parent.stub);

    const response = await parent.asSandbox(`/children/${child.id}/prompt`, {
      content: "Stop, use the other API",
      interrupt: true,
    });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ interrupted: true });

    const after = await messages(child.stub);
    expect(after.find(({ id }) => id === interruptedTurn)?.status).toBe("failed");
    expect(after.at(-1)).toMatchObject({ content: "Stop, use the other API" });
    expect(after.at(-1)?.status).not.toBe("failed");
    // The run goes on with the new prompt, so there is no result to report yet.
    expect((await messages(parent.stub)).map(({ source }) => source)).toEqual(["web"]);
  });

  it("hears from a child that is still working, addressed as its parent", async () => {
    const parent = await session();
    const child = await session({ parentSessionId: parent.id });
    await runTurn(parent.stub);
    await runTurn(child.stub, "agent");
    await queryDO(child.stub, "UPDATE messages SET admitted_canonical_user_id = ?", OWNER);

    const sent = await child.asSandbox("/send-message", {
      targetSessionId: "parent",
      content: "Which database should I use?",
      urgent: true,
    });
    expect(sent.status).toBe(200);
    expect((await messages(parent.stub)).at(-1)).toMatchObject({
      source: "session_message",
      content: expect.stringContaining("Which database should I use?"),
    });

    const orphan = await parent.asSandbox("/send-message", {
      targetSessionId: "parent",
      content: "Hello?",
    });
    expect(orphan.status).toBe(404);
  });
});
