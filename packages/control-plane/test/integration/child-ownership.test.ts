/**
 * Who a child works for, through the deployed Worker against real D1 and session Durable
 * Objects: a person takes over an owned child, the parent agent releases one, and closing a
 * parent while owned children run needs confirmation.
 */
import { TEST_MODELS } from "@open-inspect/shared/models";
import type { ChildSessionKind } from "@open-inspect/shared/types/child-results";
import type { SessionStatus } from "@open-inspect/shared/types/sessions";
import { SELF, env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SessionIndexStore } from "../../src/db/session-index";
import { LocalSandboxHostStore } from "../../src/sandbox/local/host-store";
import { cleanD1Tables } from "./cleanup";
import {
  initNamedSessionDO,
  initSession,
  queryDO,
  seedActiveUser,
  seedMessage,
  seedSandboxAuth,
  serviceFetch,
  waitForSandboxStatus,
} from "./helpers";

/** The browser user `serviceFetch` signs in as. */
const PERSON = "11111111111111111111111111111111";

beforeEach(cleanD1Tables);

const store = () => new SessionIndexStore(env.DB);

async function parentSession() {
  const parent = await initSession({ userId: PERSON, title: "Parent" });
  // The test spawn fails on its own; archiving waits on the sandbox, so let that settle first.
  await waitForSandboxStatus(parent.stub, "failed");
  return parent;
}

async function childSession(
  parentId: string,
  options: {
    kind?: ChildSessionKind;
    status?: SessionStatus;
    depth?: number;
    backend?: "cloud" | "local";
  } = {}
) {
  const id = `child-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const now = Date.now();
  await store().create({
    id,
    ownerTeamId: null,
    visibility: "workspace",
    title: `Child ${id}`,
    repoOwner: "acme",
    repoName: "web-app",
    model: TEST_MODELS.default,
    reasoningEffort: null,
    baseBranch: null,
    status: options.status ?? "active",
    parentSessionId: parentId,
    spawnSource: "agent",
    childKind: options.kind ?? "owned",
    spawnDepth: options.depth ?? 1,
    userId: PERSON,
    createdAt: now,
    updatedAt: now,
  });
  const { stub } = await initNamedSessionDO(id, {
    repoOwner: "acme",
    repoName: "web-app",
    userId: PERSON,
    parentSessionId: parentId,
    spawnSource: "agent",
    spawnDepth: options.depth ?? 1,
    sandboxBackend: options.backend ?? "cloud",
  });
  return { id, stub };
}

/** Put a session mid-turn. */
async function runTurn(stub: DurableObjectStub) {
  const [owner] = await queryDO<{ id: string }>(
    stub,
    "SELECT id FROM participants WHERE role = 'owner'"
  );
  await seedMessage(stub, {
    id: `turn-${crypto.randomUUID()}`,
    authorId: owner!.id,
    content: "Working on it",
    source: "agent",
    status: "processing",
    createdAt: Date.now() - 1000,
    startedAt: Date.now() - 900,
  });
  await queryDO(stub, "UPDATE session SET status = 'active'");
}

const unfinishedMessages = async (stub: DurableObjectStub) =>
  (
    await queryDO<{ count: number }>(
      stub,
      "SELECT COUNT(*) AS count FROM messages WHERE status IN ('pending', 'processing')"
    )
  )[0]!.count;

const post = (path: string, body: unknown = {}) =>
  serviceFetch(`https://cp.test${path}`, { method: "POST", body: JSON.stringify(body) });

describe("taking over and releasing children", () => {
  it("lets a person take over an owned child once", async () => {
    const parent = await parentSession();
    const child = await childSession(parent.sessionName);

    const takenOver = await post(`/sessions/${child.id}/take-over`);
    expect(takenOver.status).toBe(200);
    await expect(takenOver.json()).resolves.toEqual({
      sessionId: child.id,
      childKind: "handoff",
      changed: true,
    });
    expect((await store().get(child.id))?.childKind).toBe("handoff");

    const again = await post(`/sessions/${child.id}/take-over`);
    await expect(again.json()).resolves.toMatchObject({ changed: false });
  });

  it("refuses to take over a session without a parent", async () => {
    const parent = await parentSession();
    const response = await post(`/sessions/${parent.sessionName}/take-over`);
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ code: "not_a_child_session" });
    expect((await store().get(parent.sessionName))?.childKind).toBeNull();
  });

  it("refuses an agent taking over, and lets the parent's sandbox release its child", async () => {
    const parent = await parentSession();
    const child = await childSession(parent.sessionName);
    const sandboxToken = `sb-release-${Date.now()}`;
    await seedSandboxAuth(parent.stub, { authToken: sandboxToken, sandboxId: "sb-release" });
    const asSandbox = (path: string) =>
      SELF.fetch(`https://cp.test${path}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${sandboxToken}`, "Content-Type": "application/json" },
        body: "{}",
      });

    expect((await asSandbox(`/sessions/${child.id}/take-over`)).status).toBe(401);
    expect((await store().get(child.id))?.childKind).toBe("owned");

    const released = await asSandbox(
      `/sessions/${parent.sessionName}/children/${child.id}/release`
    );
    expect(released.status).toBe(200);
    await expect(released.json()).resolves.toEqual({
      sessionId: child.id,
      childKind: "handoff",
      changed: true,
    });
    expect((await store().get(child.id))?.childKind).toBe("handoff");
  });
});

describe("closing a parent while owned children run", () => {
  const sessionStatus = async (stub: DurableObjectStub) =>
    (await queryDO<{ status: string }>(stub, "SELECT status FROM session"))[0]?.status;

  it("refuses to archive until confirmed, then archives every owned child", async () => {
    const parent = await parentSession();
    const child = await childSession(parent.sessionName);
    const grandchild = await childSession(child.id, { depth: 2 });
    const finished = await childSession(parent.sessionName, { status: "completed" });
    const cancelled = await childSession(parent.sessionName, { status: "cancelled" });
    await runTurn(child.stub);
    // A handoff child is the person's own work and does not hold the parent open.
    const handoff = await childSession(parent.sessionName, { kind: "handoff" });

    const refused = await post(`/sessions/${parent.sessionName}/archive`);
    expect(refused.status).toBe(409);
    await expect(refused.json()).resolves.toEqual({
      error: expect.stringContaining('"force": true'),
      code: "owned_children_running",
      runningChildren: [
        { id: grandchild.id, title: `Child ${grandchild.id}` },
        { id: child.id, title: `Child ${child.id}` },
      ],
    });
    expect(await sessionStatus(parent.stub)).not.toBe("archived");

    const forced = await post(`/sessions/${parent.sessionName}/archive`, { force: true });
    expect(forced.status).toBe(200);
    await expect(forced.json()).resolves.toMatchObject({ outcome: "archived" });
    expect(await sessionStatus(parent.stub)).toBe("archived");
    for (const { id, stub } of [child, grandchild, finished]) {
      expect(await sessionStatus(stub)).toBe("archived");
      expect((await store().get(id))?.status).toBe("archived");
    }
    expect(await unfinishedMessages(child.stub)).toBe(0);
    expect(await sessionStatus(handoff.stub)).not.toBe("archived");
    expect((await store().get(cancelled.id))?.status).toBe("cancelled");
    // A child closed with its parent reports nothing back to it.
    expect(
      await queryDO(parent.stub, "SELECT id FROM messages WHERE source = 'child_result'")
    ).toEqual([]);
  });

  it("closes no children when the parent itself refuses to be archived", async () => {
    const parent = await parentSession();
    const child = await childSession(parent.sessionName);
    await runTurn(child.stub);
    await runTurn(parent.stub);

    const refused = await post(`/sessions/${parent.sessionName}/archive`, { force: true });
    expect(refused.status).toBe(409);
    await expect(refused.json()).resolves.toMatchObject({ outcome: "skipped_queued_work" });
    expect(await sessionStatus(child.stub)).toBe("active");
    expect(await unfinishedMessages(child.stub)).toBe(1);
  });

  it("stops the agents of archived children on their owner's computer", async () => {
    await seedActiveUser(PERSON);
    await new LocalSandboxHostStore(env.DB).checkIn(PERSON, { name: "Studio", runnerVersion: "1" });
    const parent = await parentSession();
    const child = await childSession(parent.sessionName, { backend: "local" });
    await waitForSandboxStatus(child.stub, "connecting");
    await runTurn(child.stub);
    const [sandbox] = await queryDO<{ modal_sandbox_id: string }>(
      child.stub,
      "SELECT modal_sandbox_id FROM sandbox"
    );

    const forced = await post(`/sessions/${parent.sessionName}/archive`, { force: true });
    expect(forced.status).toBe(200);
    const { results } = await env.DB.prepare(
      "SELECT kind, session_id, sandbox_id FROM local_sandbox_commands WHERE kind = 'stop'"
    ).all();
    expect(results).toEqual([
      { kind: "stop", session_id: child.id, sandbox_id: sandbox!.modal_sandbox_id },
    ]);
  });

  it("archives at once when no owned child is running", async () => {
    const parent = await parentSession();
    const finished = await childSession(parent.sessionName, { status: "completed" });
    await childSession(parent.sessionName, { kind: "handoff" });

    const archived = await post(`/sessions/${parent.sessionName}/archive`);
    expect(archived.status).toBe(200);
    expect(await sessionStatus(parent.stub)).toBe("archived");
    expect(await sessionStatus(finished.stub)).toBe("archived");
  });

  it("takes the settled children along in a bulk archive", async () => {
    const parent = await parentSession();
    const finished = await childSession(parent.sessionName, { status: "completed" });

    const response = await serviceFetch("https://cp.test/sessions/batch-archive", {
      method: "POST",
      body: JSON.stringify({ sessionIds: [parent.sessionName] }),
      initialUserRole: "administrator",
    });
    expect(response.status).toBe(200);
    await vi.waitFor(async () => expect(await sessionStatus(finished.stub)).toBe("archived"));
  });

  it("leaves a parent with running owned children out of a bulk archive", async () => {
    const parent = await parentSession();
    await childSession(parent.sessionName);

    const response = await serviceFetch("https://cp.test/sessions/batch-archive", {
      method: "POST",
      body: JSON.stringify({ sessionIds: [parent.sessionName] }),
      initialUserRole: "administrator",
    });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      results: [],
      skipped: [{ sessionId: parent.sessionName, reason: "owned_children_running" }],
    });
  });

  it("refuses to cancel a child whose own owned children run until forced", async () => {
    const parent = await parentSession();
    const child = await childSession(parent.sessionName);
    const grandchild = await childSession(child.id, { depth: 2 });
    const sandboxToken = `sb-cancel-${Date.now()}`;
    await seedSandboxAuth(parent.stub, { authToken: sandboxToken, sandboxId: "sb-cancel" });
    const cancel = (body: unknown) =>
      SELF.fetch(`https://cp.test/sessions/${parent.sessionName}/children/${child.id}/cancel`, {
        method: "POST",
        headers: { Authorization: `Bearer ${sandboxToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

    const refused = await cancel({});
    expect(refused.status).toBe(409);
    await expect(refused.json()).resolves.toMatchObject({ code: "owned_children_running" });
    expect(await sessionStatus(child.stub)).not.toBe("cancelled");

    const forced = await cancel({ force: true });
    expect(forced.status).toBe(200);
    await expect(forced.json()).resolves.toEqual({
      status: "cancelled",
      cancelledDescendantIds: [grandchild.id],
    });
    expect(await sessionStatus(child.stub)).toBe("cancelled");
    expect(await sessionStatus(grandchild.stub)).toBe("cancelled");
  });
});
