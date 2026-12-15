import { SELF, createExecutionContext, env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BUDGET_NOT_CONFIGURED } from "../../src/routes/budget-advisor";
import { cleanD1Tables } from "./cleanup";
import { routeRequest, serviceFetch, serviceFetchWithBindings } from "./helpers";
import {
  ADMIN,
  expectRefusal,
  issueToken,
  OWNER,
  seedTokenOwners,
  withToken,
} from "./personal-access-token-helpers";

const INSTITUTIONS = "https://cp.test/budget/institutions";
/** Canonical user ids for people signed in with a role other than the Owner's. */
const USER_IDS = {
  administrator: "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1",
  member: "b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2",
  viewer: "c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3",
} as const;

async function cleanBudget(): Promise<void> {
  const db = env.BUDGET_DB!;
  await db.batch([
    db.prepare("DELETE FROM recurring_series"),
    db.prepare("DELETE FROM sync_runs"),
    db.prepare("DELETE FROM transactions"),
    db.prepare("DELETE FROM category_rules"),
    db.prepare("DELETE FROM accounts"),
    db.prepare("DELETE FROM institutions"),
    db.prepare("DELETE FROM categories WHERE name = 'Budget route test'"),
  ]);
}

/** Plaid settings, as a deployment that has set Plaid up would have them. */
const PLAID_BINDINGS = {
  PLAID_ENV: "sandbox",
  PLAID_CLIENT_ID: "test-client-id",
  PLAID_SECRET: "test-secret",
  BUDGET_TOKEN_ENCRYPTION_KEY: btoa(
    String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))
  ),
};

describe("Budget routes", () => {
  beforeEach(async () => {
    await cleanD1Tables();
    await cleanBudget();
  });
  afterEach(async () => {
    await cleanD1Tables();
    await cleanBudget();
  });

  it("refuses a request without a signed-in person", async () => {
    expect((await SELF.fetch(INSTITUTIONS)).status).toBe(401);
  });

  it("serves the Owner, uncached", async () => {
    const response = await serviceFetch(INSTITUTIONS);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual({
      institutions: [],
      slotsUsed: 0,
      slotLimit: 10,
      plaidEnvironment: null,
    });
  });

  it.each(["administrator", "member", "viewer"] as const)(
    "refuses the %s: Budget is the Owner's alone",
    async (role) => {
      const response = await serviceFetch(INSTITUTIONS, {
        as: { userId: USER_IDS[role], role },
      });
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ code: "permission_required" });
    }
  );

  it("refuses a bot service even on a person's behalf", async () => {
    const response = await serviceFetch(INSTITUTIONS, { service: "slack-bot", actor: "slack:U1" });
    expect(response.status).toBe(403);
  });

  it("forwards the request body to Budget", async () => {
    const body = JSON.stringify({ name: "Budget route test" });
    const response = await serviceFetch("https://cp.test/budget/categories", {
      method: "POST",
      body,
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ category: { name: "Budget route test" } });
  });

  it("passes path parameters through to Budget", async () => {
    const response = await serviceFetch("https://cp.test/budget/rules/no-such-rule", {
      method: "DELETE",
    });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "No such rule" });
  });

  it("says when Plaid is not set up instead of calling it", async () => {
    const response = await serviceFetch("https://cp.test/budget/plaid/link-token", {
      method: "POST",
      body: JSON.stringify({ kind: "bank" }),
    });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: "Plaid is not set up",
      code: "plaid_not_configured",
    });
  });

  it("says Budget is not set up on a deployment without its database", async () => {
    const response = await serviceFetchWithBindings({ BUDGET_DB: undefined }, INSTITUTIONS);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual(BUDGET_NOT_CONFIGURED);
  });

  it("still checks the permission on a deployment without Budget", async () => {
    const response = await serviceFetchWithBindings({ BUDGET_DB: undefined }, INSTITUTIONS, {
      as: { userId: USER_IDS.member, role: "member" },
    });
    expect(response.status).toBe(403);
  });
});

describe("Plaid webhook route", () => {
  beforeEach(cleanBudget);

  const webhook = (headers: Record<string, string> = {}) =>
    routeRequest(
      new Request("https://cp.test/budget/webhooks/plaid", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          webhook_type: "TRANSACTIONS",
          webhook_code: "SYNC_UPDATES_AVAILABLE",
        }),
      }),
      { ...env, ...PLAID_BINDINGS },
      createExecutionContext()
    );

  it("needs no sign-in, but refuses a webhook without Plaid's signature", async () => {
    expect((await webhook()).status).toBe(401);
  });

  it("refuses a signature that is not a Plaid JWT", async () => {
    expect((await webhook({ "Plaid-Verification": "not-a-jwt" })).status).toBe(401);
  });

  it("refuses an unsigned webhook while Plaid is not set up", async () => {
    const response = await SELF.fetch("https://cp.test/budget/webhooks/plaid", {
      method: "POST",
      body: "{}",
    });
    expect(response.status).toBe(401);
  });
});

describe("Budget advisor runner routes", () => {
  it("need no sign-in, but refuse a request without the turn's token", async () => {
    const response = await SELF.fetch("https://cp.test/budget/advisor/turns/missing/context");
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "This turn is not open to that token" });
  });

  it("refuse a token that belongs to no turn", async () => {
    const response = await SELF.fetch("https://cp.test/budget/advisor/turns/missing/finish", {
      method: "POST",
      headers: { Authorization: "Bearer not-a-turn-token", "Content-Type": "application/json" },
      body: JSON.stringify({ answer: "Hello" }),
    });
    expect(response.status).toBe(401);
  });

  it("keep the owner's chat routes behind sign-in", async () => {
    expect((await SELF.fetch("https://cp.test/budget/advisor/chats")).status).toBe(401);
  });

  it("refuse an agent run's routes without that run's token", async () => {
    const response = await SELF.fetch("https://cp.test/budget/agent-runs/missing/finish", {
      method: "POST",
      headers: { Authorization: "Bearer not-a-run-token", "Content-Type": "application/json" },
      body: JSON.stringify({ answer: "Done" }),
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "This run is not open to that token" });
  });

  it("keep the rule suggestions behind sign-in", async () => {
    expect((await SELF.fetch("https://cp.test/budget/rule-suggestions")).status).toBe(401);
  });

  it("keep recurring payments behind sign-in", async () => {
    expect((await SELF.fetch("https://cp.test/budget/recurring")).status).toBe(401);
    const dismiss = await SELF.fetch("https://cp.test/budget/recurring/alerts/a/dismiss", {
      method: "POST",
    });
    expect(dismiss.status).toBe(401);
  });
});

describe("Budget with a personal access token", () => {
  beforeEach(async () => {
    await seedTokenOwners();
    await cleanBudget();
    await env.DB.prepare(
      "UPDATE user_role_assignments SET role_id = 'role_builtin_owner' WHERE user_id = ?"
    )
      .bind(OWNER)
      .run();
  });
  afterEach(async () => {
    await cleanD1Tables();
    await cleanBudget();
  });

  it("serves the Owner's token whose grant names budget.access", async () => {
    const token = await issueToken(OWNER, ["budget.access"]);
    const response = await withToken(token, "/budget/institutions");
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toMatchObject({ institutions: [] });
  });

  it("refuses the Owner's token whose grant leaves budget.access out", async () => {
    const token = await issueToken(OWNER, ["sessions.read"]);
    await expectRefusal(await withToken(token, "/budget/institutions"), 403, "permission_required");
  });

  it("refuses a token naming budget.access whose holder is not the Owner", async () => {
    const token = await issueToken(ADMIN, ["budget.access"]);
    await expectRefusal(await withToken(token, "/budget/institutions"), 403, "permission_required");
  });
});
