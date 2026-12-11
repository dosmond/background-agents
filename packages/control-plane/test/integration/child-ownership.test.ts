/**
 * Who a child works for, through the deployed Worker against real D1 and session Durable
 * Objects: a person takes over an owned child and the parent agent releases one.
 */
import { TEST_MODELS } from "@open-inspect/shared/models";
import type { ChildSessionKind } from "@open-inspect/shared/types/child-results";
import type { SessionStatus } from "@open-inspect/shared/types/sessions";
import { SELF, env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { SessionIndexStore } from "../../src/db/session-index";
import { cleanD1Tables } from "./cleanup";
import {
  initNamedSessionDO,
  initSession,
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
  options: { kind?: ChildSessionKind; status?: SessionStatus; depth?: number } = {}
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
  });
  return { id, stub };
}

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
