import { TEST_MODELS } from "@open-inspect/shared/models";
import type { ChildSessionKind } from "@open-inspect/shared/types/child-results";
import type { SessionStatus } from "@open-inspect/shared/types/sessions";
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { SessionIndexStore } from "../../src/db/session-index";
import { cleanD1Tables } from "./cleanup";

const internal = { kind: "internal", reason: "child kind integration tests" } as const;

describe("child session kinds in the session index", () => {
  beforeEach(cleanD1Tables);

  const store = () => new SessionIndexStore(env.DB);
  let clock = Date.now();

  async function seed(
    id: string,
    options: {
      parentSessionId?: string;
      childKind?: ChildSessionKind;
      status?: SessionStatus;
      spawnDepth?: number;
    } = {}
  ) {
    clock += 1;
    await store().create({
      id,
      ownerTeamId: null,
      visibility: "workspace",
      title: `Session ${id}`,
      repoOwner: "acme",
      repoName: "web-app",
      model: TEST_MODELS.default,
      reasoningEffort: null,
      baseBranch: null,
      status: options.status ?? "active",
      parentSessionId: options.parentSessionId ?? null,
      spawnSource: options.parentSessionId ? "agent" : "user",
      childKind: options.childKind,
      spawnDepth: options.spawnDepth ?? (options.parentSessionId ? 1 : 0),
      createdAt: clock,
      updatedAt: clock,
    });
  }

  it("stores the kind a child was spawned with and none for a top-level session", async () => {
    await seed("parent");
    await seed("owned-child", { parentSessionId: "parent", childKind: "owned" });
    await seed("handoff-child", { parentSessionId: "parent", childKind: "handoff" });
    await seed("default-child", { parentSessionId: "parent" });

    expect((await store().get("parent"))?.childKind).toBeNull();
    expect((await store().get("owned-child"))?.childKind).toBe("owned");
    expect((await store().get("handoff-child"))?.childKind).toBe("handoff");
    expect((await store().get("default-child"))?.childKind).toBe("owned");
    const children = await store().listByParent("parent", internal, "on");
    expect(Object.fromEntries(children.map((child) => [child.id, child.childKind]))).toEqual({
      "owned-child": "owned",
      "handoff-child": "handoff",
      "default-child": "owned",
    });
  });

  it("reads a child that predates kinds as owned", async () => {
    await seed("parent");
    await seed("legacy-child", { parentSessionId: "parent" });
    await env.DB.prepare("UPDATE sessions SET child_kind = NULL WHERE id = 'legacy-child'").run();

    expect((await store().get("legacy-child"))?.childKind).toBe("owned");
  });

  it("refuses a kind the column does not know", async () => {
    await seed("parent");
    await seed("child", { parentSessionId: "parent" });
    await expect(
      env.DB.prepare("UPDATE sessions SET child_kind = 'delegated' WHERE id = 'child'").run()
    ).rejects.toThrow();
  });

  it("hands an owned child to the person once, with one write", async () => {
    await seed("parent");
    await seed("child", { parentSessionId: "parent", childKind: "owned" });

    expect(await store().handOffChild("child")).toBe(true);
    expect((await store().get("child"))?.childKind).toBe("handoff");
    expect(await store().handOffChild("child")).toBe(false);
    expect(await store().handOffChild("parent")).toBe(false);
    expect((await store().get("parent"))?.childKind).toBeNull();
  });

  it("lists a handoff child as its own inbox item and keeps owned children under the parent", async () => {
    await seed("parent");
    await seed("owned-child", { parentSessionId: "parent", childKind: "owned" });
    await seed("handoff-child", { parentSessionId: "parent", childKind: "handoff" });
    await seed("grandchild", {
      parentSessionId: "handoff-child",
      childKind: "owned",
      spawnDepth: 2,
    });

    const inbox = await store().listInboxSnapshot({
      readScope: internal,
      mode: "on",
      viewerUserId: "viewer",
      limit: 20,
    });
    const items = Object.values(inbox).flatMap(({ items }) => items);
    const lineages = Object.fromEntries(
      items.map(({ rootSession, descendantSessions }) => [
        rootSession.id,
        descendantSessions.map(({ id }) => id).sort(),
      ])
    );
    expect(lineages).toEqual({
      parent: ["owned-child"],
      "handoff-child": ["grandchild"],
    });
    const handoff = items.find(({ rootSession }) => rootSession.id === "handoff-child");
    expect(handoff?.rootSession.childKind).toBe("handoff");
  });

  it("moves a child to its own inbox item once it is handed off", async () => {
    await seed("parent");
    await seed("child", { parentSessionId: "parent", childKind: "owned" });
    const roots = async () => {
      const inbox = await store().listInboxSnapshot({
        readScope: internal,
        mode: "on",
        viewerUserId: "viewer",
        limit: 20,
      });
      return Object.values(inbox)
        .flatMap(({ items }) => items.map(({ rootSession }) => rootSession.id))
        .sort();
    };

    expect(await roots()).toEqual(["parent"]);
    await store().handOffChild("child");
    expect(await roots()).toEqual(["child", "parent"]);
  });

  it("lists running owned descendants deepest first, skipping handoff subtrees", async () => {
    await seed("parent");
    await seed("owned-running", { parentSessionId: "parent", childKind: "owned" });
    await seed("owned-done", {
      parentSessionId: "parent",
      childKind: "owned",
      status: "completed",
    });
    await seed("nested-running", {
      parentSessionId: "owned-running",
      childKind: "owned",
      spawnDepth: 2,
    });
    await seed("under-done", { parentSessionId: "owned-done", childKind: "owned", spawnDepth: 2 });
    await seed("handoff-running", { parentSessionId: "parent", childKind: "handoff" });
    await seed("under-handoff", {
      parentSessionId: "handoff-running",
      childKind: "owned",
      spawnDepth: 2,
    });

    const running = await store().listRunningOwnedDescendants("parent");
    expect(running.map(({ id }) => id)).toEqual(["nested-running", "under-done", "owned-running"]);
    expect(running.at(-1)?.title).toBe("Session owned-running");
  });
});
