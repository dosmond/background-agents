import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ApiCategory,
  InstitutionsResponse,
  MonthOverviewResponse,
  TransactionsResponse,
} from "../../../src/api-types";
import { PLAID_TRIAL_ITEM_LIMIT, STALE_AFTER_MS } from "../../../src/constants";
import { decryptToken } from "../../../src/crypto/tokens";
import { plaidError } from "../fake-plaid";
import {
  count,
  institutionRow,
  resetLedger,
  seedAccount,
  seedConnectedInstitution,
  seedInstitution,
  seedTransaction,
  transactionRow,
} from "../helpers";
import { createBudgetApi } from "../../../src/app";
import { json, NOW, testApp } from "./harness";

beforeEach(resetLedger);

const patch = (body: unknown) => ({ method: "PATCH", body: JSON.stringify(body) });

describe("POST /api/plaid/link-token", () => {
  it("returns a link token for a new bank connection", async () => {
    const app = testApp({ linkToken: "link-sandbox-1" });
    const response = await app.api("/budget/plaid/link-token", json({ kind: "bank" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ linkToken: "link-sandbox-1" });
    expect(app.plaid.callsTo("createLinkToken")).toEqual([[{ kind: "bank" }]]);
  });

  it("passes on Plaid's error code and logs Plaid's explanation", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const app = testApp({ linkToken: plaidError("INVALID_FIELD", "INVALID_REQUEST") });
    const response = await app.api("/budget/plaid/link-token", json({ kind: "bank" }));
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      error: "Plaid could not complete the request",
      code: "INVALID_FIELD",
    });
    expect(log.mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual({
      event: "budget.plaid_error",
      path: "/budget/plaid/link-token",
      code: "INVALID_FIELD",
      message: "fake INVALID_FIELD",
    });
    log.mockRestore();
  });

  it("uses update mode, with the stored token, to repair a connection", async () => {
    const institutionId = await seedConnectedInstitution({ status: "needs_repair" });
    const app = testApp();
    const response = await app.api("/budget/plaid/link-token", json({ institutionId }));
    expect(response.status).toBe(200);
    expect(app.plaid.callsTo("createLinkToken")).toEqual([[{ accessToken: "access-token" }]]);
  });

  it("allows a repair when every connection slot is used", async () => {
    for (let i = 0; i < PLAID_TRIAL_ITEM_LIMIT; i++) await seedConnectedInstitution();
    const institutionId = await seedConnectedInstitution();
    const response = await testApp().api("/budget/plaid/link-token", json({ institutionId }));
    expect(response.status).toBe(200);
  });

  it("refuses a new connection when every slot is used, counting disconnected ones", async () => {
    for (let i = 0; i < PLAID_TRIAL_ITEM_LIMIT - 1; i++) await seedConnectedInstitution();
    await seedInstitution({ status: "disconnected" });
    const app = testApp();
    const response = await app.api("/budget/plaid/link-token", json({ kind: "bank" }));
    expect(response.status).toBe(409);
    expect(app.plaid.calls).toEqual([]);
  });

  it.each([
    ["an unknown kind", { kind: "crypto" }],
    ["no kind", {}],
    ["an empty institution id", { institutionId: "" }],
  ])("refuses %s", async (_label, body) => {
    const response = await testApp().api("/budget/plaid/link-token", json(body));
    expect(response.status).toBe(400);
  });

  it("answers 404 for an institution that does not exist", async () => {
    const response = await testApp().api(
      "/budget/plaid/link-token",
      json({ institutionId: "nope" })
    );
    expect(response.status).toBe(404);
  });

  it("refuses to repair a disconnected institution", async () => {
    const institutionId = await seedConnectedInstitution();
    await env.DB.prepare(
      "UPDATE institutions SET status = 'disconnected', access_token_encrypted = NULL WHERE id = ?"
    )
      .bind(institutionId)
      .run();
    const response = await testApp().api("/budget/plaid/link-token", json({ institutionId }));
    expect(response.status).toBe(409);
  });

  it("refuses a body that is not JSON", async () => {
    const response = await testApp().api("/budget/plaid/link-token", { method: "POST", body: "{" });
    expect(response.status).toBe(400);
  });
});

describe("POST /api/plaid/exchange", () => {
  it("stores the token encrypted, queues the first sync and never returns the token", async () => {
    const app = testApp({ exchange: { accessToken: "access-secret-xyz", itemId: "item-new" } });
    const response = await app.api(
      "/budget/plaid/exchange",
      json({ publicToken: "public-1", institutionName: "First Bank" })
    );
    expect(response.status).toBe(201);
    const text = await response.text();
    expect(text).not.toContain("access-secret-xyz");
    const { institutionId } = JSON.parse(text) as { institutionId: string };

    const row = await env.DB.prepare("SELECT * FROM institutions WHERE id = ?")
      .bind(institutionId)
      .first<{
        name: string;
        plaid_item_id: string;
        access_token_encrypted: string;
        status: string;
      }>();
    expect(row).toMatchObject({ name: "First Bank", plaid_item_id: "item-new", status: "ok" });
    expect(row?.access_token_encrypted).not.toContain("access-secret-xyz");
    expect(await decryptToken(row!.access_token_encrypted, env.TEST_TOKEN_ENCRYPTION_KEY)).toBe(
      "access-secret-xyz"
    );
    expect(app.queued).toEqual([{ institutionId, trigger: "initial" }]);
  });

  it("stores nothing when Plaid refuses the exchange", async () => {
    const app = testApp({ exchange: plaidError("INVALID_PUBLIC_TOKEN", "INVALID_INPUT") });
    const response = await app.api("/budget/plaid/exchange", json({ publicToken: "bad" }));
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ code: "INVALID_PUBLIC_TOKEN" });
    expect(await count("institutions")).toBe(0);
    expect(app.queued).toEqual([]);
  });

  it("refuses a missing public token", async () => {
    const app = testApp();
    expect((await app.api("/budget/plaid/exchange", json({}))).status).toBe(400);
    expect(app.plaid.calls).toEqual([]);
  });
});

describe("GET /api/institutions", () => {
  it("lists institutions with accounts, the latest run, staleness and slot use", async () => {
    const fresh = await seedConnectedInstitution({ lastSyncedAt: NOW.toISOString() });
    const stale = await seedConnectedInstitution({
      lastSyncedAt: new Date(NOW.getTime() - STALE_AFTER_MS - 1000).toISOString(),
    });
    const never = await seedConnectedInstitution();
    const gone = await seedInstitution({ status: "disconnected" });
    const accountId = await seedAccount(fresh, { name: "Everyday" });
    await env.DB.prepare(
      `INSERT INTO sync_runs (id, institution_id, triggered_by, started_at, finished_at, outcome, added, modified, removed)
       VALUES ('run-1', ?, 'cron', '2026-03-20T10:00:00Z', '2026-03-20T10:00:05Z', 'ok', 3, 1, 0)`
    )
      .bind(fresh)
      .run();

    const response = await testApp().api("/budget/institutions");
    expect(response.status).toBe(200);
    const text = await response.text();
    const body = JSON.parse(text) as InstitutionsResponse;
    const byId = new Map(body.institutions.map((institution) => [institution.id, institution]));

    expect(body.slotsUsed).toBe(4);
    expect(body.slotLimit).toBe(PLAID_TRIAL_ITEM_LIMIT);
    expect(body.plaidEnvironment).toBe("sandbox");
    expect(byId.get(fresh)).toMatchObject({
      isStale: false,
      status: "ok",
      accounts: [{ id: accountId, name: "Everyday", isHidden: false }],
      lastRun: { triggeredBy: "cron", outcome: "ok", added: 3, modified: 1, removed: 0 },
    });
    expect(byId.get(stale)?.isStale).toBe(true);
    expect(byId.get(never)).toMatchObject({ isStale: true, lastRun: null, accounts: [] });
    expect(byId.get(gone)).toMatchObject({ isStale: false, status: "disconnected" });

    // Nothing about the Plaid connection itself leaves the Worker.
    expect(text).not.toMatch(/token|cursor|item-/i);
  });
});

describe("POST /api/institutions/:id/sync", () => {
  it("queues a manual sync", async () => {
    const institutionId = await seedConnectedInstitution();
    const app = testApp();
    const response = await app.api(`/budget/institutions/${institutionId}/sync`, {
      method: "POST",
    });
    expect(response.status).toBe(202);
    expect(app.queued).toEqual([{ institutionId, trigger: "manual" }]);
  });

  it("answers 404 for an unknown institution and 409 for a disconnected one", async () => {
    const gone = await seedInstitution({ status: "disconnected" });
    const app = testApp();
    expect((await app.api("/budget/institutions/nope/sync", { method: "POST" })).status).toBe(404);
    expect((await app.api(`/budget/institutions/${gone}/sync`, { method: "POST" })).status).toBe(
      409
    );
    expect(app.queued).toEqual([]);
  });
});

describe("POST /api/institutions/:id/sandbox/reset-login", () => {
  const resetLogin = (app: ReturnType<typeof testApp>, id: string) =>
    app.api(`/budget/institutions/${id}/sandbox/reset-login`, { method: "POST" });

  it("asks Plaid's sandbox to expire the sign-in, and changes nothing itself", async () => {
    const institutionId = await seedConnectedInstitution();
    const app = testApp();
    expect((await resetLogin(app, institutionId)).status).toBe(200);
    expect(app.plaid.callsTo("resetSandboxLogin")).toEqual([["access-token"]]);
    expect(await institutionRow(institutionId)).toMatchObject({ status: "ok" });
    expect(app.queued).toEqual([]);
  });

  it("does not exist against production Plaid", async () => {
    const institutionId = await seedConnectedInstitution();
    const app = testApp({}, { plaidEnvironment: "production" });
    expect((await resetLogin(app, institutionId)).status).toBe(404);
    expect(app.plaid.calls).toEqual([]);
    const body = (await (await app.api("/budget/institutions")).json()) as InstitutionsResponse;
    expect(body.plaidEnvironment).toBe("production");
  });

  it("answers 404 for an unknown institution and 409 for a disconnected one", async () => {
    const gone = await seedInstitution({ status: "disconnected" });
    const app = testApp();
    expect((await resetLogin(app, "nope")).status).toBe(404);
    expect((await resetLogin(app, gone)).status).toBe(409);
    expect(app.plaid.calls).toEqual([]);
  });

  it("answers 503 without Plaid, and the list says there is none", async () => {
    const institutionId = await seedConnectedInstitution();
    const app = testApp({}, { withoutPlaid: true });
    expect((await resetLogin(app, institutionId)).status).toBe(503);
    const body = (await (await app.api("/budget/institutions")).json()) as InstitutionsResponse;
    expect(body.plaidEnvironment).toBeNull();
  });
});

describe("DELETE /api/institutions/:id", () => {
  async function seedWithHistory() {
    const institutionId = await seedConnectedInstitution();
    const accountId = await seedAccount(institutionId);
    const transactionId = await seedTransaction(accountId);
    return { institutionId, accountId, transactionId };
  }

  it("revokes the connection at Plaid, forgets the token and keeps history when asked", async () => {
    const { institutionId, transactionId } = await seedWithHistory();
    const app = testApp();
    const response = await app.api(`/budget/institutions/${institutionId}?keepHistory=true`, {
      method: "DELETE",
    });
    expect(response.status).toBe(200);
    expect(app.plaid.callsTo("removeItem")).toEqual([["access-token"]]);
    expect(await institutionRow(institutionId)).toMatchObject({
      status: "disconnected",
      access_token_encrypted: null,
      transactions_cursor: null,
    });
    expect(await transactionRow(transactionId)).not.toBeNull();
  });

  it("deletes the history when asked, and still counts the slot", async () => {
    const { institutionId, transactionId } = await seedWithHistory();
    const app = testApp();
    await app.api(`/budget/institutions/${institutionId}?keepHistory=false`, { method: "DELETE" });
    expect(await transactionRow(transactionId)).toBeNull();
    expect(await count("accounts")).toBe(0);
    const body = (await (await app.api("/budget/institutions")).json()) as InstitutionsResponse;
    expect(body.slotsUsed).toBe(1);
  });

  it("dissolves a transfer pair that lost one side", async () => {
    const { institutionId, accountId } = await seedWithHistory();
    const other = await seedAccount(await seedConnectedInstitution());
    await seedTransaction(accountId, { amountCents: -5000, transferGroupId: "pair:1" });
    const kept = await seedTransaction(other, { amountCents: 5000, transferGroupId: "pair:1" });
    await testApp().api(`/budget/institutions/${institutionId}?keepHistory=false`, {
      method: "DELETE",
    });
    expect((await transactionRow(kept))?.transfer_group_id).toBeNull();
  });

  it("requires keepHistory to be stated", async () => {
    const { institutionId } = await seedWithHistory();
    const app = testApp();
    const response = await app.api(`/budget/institutions/${institutionId}`, { method: "DELETE" });
    expect(response.status).toBe(400);
    expect(app.plaid.calls).toEqual([]);
    expect((await institutionRow(institutionId))?.status).toBe("ok");
  });

  it("keeps the token and the history when Plaid cannot be reached", async () => {
    const { institutionId, transactionId } = await seedWithHistory();
    const app = testApp({ removeItem: plaidError("INTERNAL_SERVER_ERROR", "API_ERROR", 500) });
    const response = await app.api(`/budget/institutions/${institutionId}?keepHistory=false`, {
      method: "DELETE",
    });
    expect(response.status).toBe(502);
    const row = await institutionRow(institutionId);
    expect(row?.status).toBe("ok");
    expect(row?.access_token_encrypted).not.toBeNull();
    expect(await transactionRow(transactionId)).not.toBeNull();
  });

  it("goes ahead when Plaid says the connection is already gone", async () => {
    const { institutionId } = await seedWithHistory();
    const app = testApp({ removeItem: plaidError("ITEM_NOT_FOUND", "INVALID_INPUT") });
    const response = await app.api(`/budget/institutions/${institutionId}?keepHistory=true`, {
      method: "DELETE",
    });
    expect(response.status).toBe(200);
    expect((await institutionRow(institutionId))?.status).toBe("disconnected");
  });

  it("answers 404 for an unknown institution", async () => {
    const response = await testApp().api("/budget/institutions/nope?keepHistory=true", {
      method: "DELETE",
    });
    expect(response.status).toBe(404);
  });
});

describe("PATCH /api/accounts/:id", () => {
  it("hides and shows an account", async () => {
    const accountId = await seedAccount(await seedConnectedInstitution());
    const app = testApp();
    expect((await app.api(`/budget/accounts/${accountId}`, patch({ isHidden: true }))).status).toBe(
      200
    );
    const hidden = await env.DB.prepare("SELECT is_hidden FROM accounts WHERE id = ?")
      .bind(accountId)
      .first<{ is_hidden: number }>();
    expect(hidden?.is_hidden).toBe(1);
  });

  it("refuses a bad value and an unknown account", async () => {
    const accountId = await seedAccount(await seedConnectedInstitution());
    const app = testApp();
    expect(
      (await app.api(`/budget/accounts/${accountId}`, patch({ isHidden: "yes" }))).status
    ).toBe(400);
    expect((await app.api(`/budget/accounts/${accountId}`, patch({}))).status).toBe(400);
    expect((await app.api("/budget/accounts/nope", patch({ isHidden: true }))).status).toBe(404);
  });
});

describe("GET /api/transactions", () => {
  async function seedThree() {
    const accountId = await seedAccount(await seedConnectedInstitution(), { name: "Everyday" });
    const coffee = await seedTransaction(accountId, {
      postedDate: "2026-03-10",
      merchantName: "Blue Bottle",
      categoryId: "dining",
      categorySource: "plaid",
    });
    const rent = await seedTransaction(accountId, {
      postedDate: "2026-03-01",
      merchantName: "Landlord",
      amountCents: -200000,
      categoryId: "housing",
      categorySource: "rule",
    });
    const mystery = await seedTransaction(accountId, {
      postedDate: "2026-02-20",
      merchantName: null,
      description: "POS 4471 UNKNOWN",
    });
    return { accountId, coffee, rent, mystery };
  }

  const list = async (query = "") =>
    (await (await testApp().api(`/budget/transactions${query}`)).json()) as TransactionsResponse;

  it("lists newest first with category and account names", async () => {
    const { coffee, rent, mystery } = await seedThree();
    const body = await list();
    expect(body.items.map((item) => item.id)).toEqual([coffee, rent, mystery]);
    expect(body.items[0]).toMatchObject({
      accountName: "Everyday",
      categoryId: "dining",
      categoryName: "Dining and drinks",
      amountCents: -1000,
      isTransfer: false,
    });
    expect(body.nextCursor).toBeNull();
  });

  it("pages with a cursor without repeating or skipping", async () => {
    const { coffee, rent, mystery } = await seedThree();
    const first = await list("?limit=2");
    expect(first.items.map((item) => item.id)).toEqual([coffee, rent]);
    expect(first.nextCursor).not.toBeNull();
    const second = await list(`?limit=2&cursor=${encodeURIComponent(first.nextCursor!)}`);
    expect(second.items.map((item) => item.id)).toEqual([mystery]);
    expect(second.nextCursor).toBeNull();
  });

  it("filters by search text, category, date range and uncategorised", async () => {
    const { coffee, rent, mystery } = await seedThree();
    expect((await list("?q=bottle")).items.map((item) => item.id)).toEqual([coffee]);
    expect((await list("?categoryId=housing")).items.map((item) => item.id)).toEqual([rent]);
    expect((await list("?from=2026-03-01&to=2026-03-05")).items.map((item) => item.id)).toEqual([
      rent,
    ]);
    expect((await list("?uncategorised=true")).items.map((item) => item.id)).toEqual([mystery]);
  });

  it("sums everything the filters match on the first page only", async () => {
    const { accountId } = await seedThree();
    await seedTransaction(accountId, {
      postedDate: "2026-03-12",
      amountCents: 310000,
      categoryId: "income",
      categorySource: "plaid",
    });
    await seedTransaction(accountId, {
      postedDate: "2026-03-13",
      amountCents: -60000,
      categoryId: "transfers",
      transferGroupId: "pair:1",
    });
    const first = await list("?from=2026-03-01&limit=2");
    expect(first.summary).toEqual({ count: 4, spentCents: 201000, receivedCents: 310000 });
    const second = await list(
      `?from=2026-03-01&limit=2&cursor=${encodeURIComponent(first.nextCursor!)}`
    );
    expect(second.summary).toBeNull();
  });

  it.each([
    "?limit=0",
    "?limit=1000",
    "?limit=abc",
    "?from=2026-13-01",
    "?to=yesterday",
    "?uncategorised=maybe",
    "?cursor=garbage",
  ])("refuses %s", async (query) => {
    expect((await testApp().api(`/budget/transactions${query}`)).status).toBe(400);
  });
});

describe("GET /api/transactions/:id", () => {
  it("returns the transaction, its account ending and the merchant's year so far", async () => {
    const institutionId = await seedConnectedInstitution();
    const accountId = await seedAccount(institutionId, { name: "Rewards Card" });
    await env.DB.prepare("UPDATE accounts SET mask = '9012' WHERE id = ?").bind(accountId).run();
    const groceries = { merchantName: "Green Grocer", categoryId: "groceries" } as const;
    const id = await seedTransaction(accountId, {
      ...groceries,
      postedDate: "2026-03-13",
      amountCents: -7327,
      description: "GREEN GROCER 4821",
    });
    await seedTransaction(accountId, {
      ...groceries,
      postedDate: "2026-01-05",
      amountCents: -2673,
    });
    await seedTransaction(accountId, {
      ...groceries,
      postedDate: "2025-12-30",
      amountCents: -5000,
    });
    await seedTransaction(accountId, { merchantName: "Corner Market", postedDate: "2026-03-01" });

    const response = await testApp().api(`/budget/transactions/${id}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      transaction: { id, description: "GREEN GROCER 4821", accountName: "Rewards Card" },
      accountMask: "9012",
      merchant: {
        name: "Green Grocer",
        year: "2026",
        visits: 2,
        spentCents: 10000,
        // NOW is in March: three months so far.
        monthlyAverageCents: 3333,
      },
    });
  });

  it("answers 404 for an unknown id", async () => {
    expect((await testApp().api("/budget/transactions/nope")).status).toBe(404);
  });
});

describe("PATCH /api/transactions/:id", () => {
  async function seedOne() {
    const accountId = await seedAccount(await seedConnectedInstitution());
    return { accountId, id: await seedTransaction(accountId, { merchantName: "Corner Shop" }) };
  }

  it("sets a category by hand", async () => {
    const { id } = await seedOne();
    const response = await testApp().api(
      `/budget/transactions/${id}`,
      patch({ categoryId: "groceries" })
    );
    expect(response.status).toBe(200);
    expect(await transactionRow(id)).toMatchObject({
      category_id: "groceries",
      category_source: "manual",
    });
    expect(await count("category_rules")).toBe(0);
  });

  it("saves a rule for the merchant when asked", async () => {
    const { id } = await seedOne();
    await testApp().api(
      `/budget/transactions/${id}`,
      patch({ categoryId: "groceries", saveRule: true })
    );
    const rule = await env.DB.prepare(
      "SELECT merchant_key, category_id FROM category_rules"
    ).first();
    expect(rule).toEqual({ merchant_key: "corner shop", category_id: "groceries" });
  });

  it("sets and clears notes", async () => {
    const { id } = await seedOne();
    const app = testApp();
    await app.api(`/budget/transactions/${id}`, patch({ notes: "split with Sam" }));
    expect((await transactionRow(id))?.notes).toBe("split with Sam");
    await app.api(`/budget/transactions/${id}`, patch({ notes: null }));
    expect((await transactionRow(id))?.notes).toBeNull();
  });

  it("marks and unmarks a transfer", async () => {
    const { id } = await seedOne();
    const app = testApp();
    await app.api(`/budget/transactions/${id}`, patch({ isTransfer: true }));
    expect((await transactionRow(id))?.transfer_group_id).toMatch(/^manual:/);
    await app.api(`/budget/transactions/${id}`, patch({ isTransfer: false }));
    expect(await transactionRow(id)).toMatchObject({ transfer_group_id: null, never_pair: 1 });
  });

  it.each([
    ["nothing to change", {}],
    ["an unknown category", { categoryId: "no-such-category" }],
    ["saveRule without a category", { saveRule: true, notes: "x" }],
    ["notes that are not text", { notes: 5 }],
    ["isTransfer that is not a boolean", { isTransfer: "yes" }],
  ])("refuses %s and changes nothing", async (_label, body) => {
    const { id } = await seedOne();
    const before = await transactionRow(id);
    expect((await testApp().api(`/budget/transactions/${id}`, patch(body))).status).toBe(400);
    expect(await transactionRow(id)).toEqual(before);
  });

  it("answers 404 for an unknown transaction", async () => {
    const response = await testApp().api("/budget/transactions/nope", patch({ notes: "x" }));
    expect(response.status).toBe(404);
  });
});

describe("categories and rules", () => {
  it("lists the seeded categories", async () => {
    const body = (await (await testApp().api("/budget/categories")).json()) as {
      categories: ApiCategory[];
    };
    expect(body.categories.map((category) => category.id)).toContain("groceries");
    expect(body.categories.find((category) => category.id === "income")?.isIncome).toBe(true);
  });

  it("creates a category and refuses a duplicate name", async () => {
    const app = testApp();
    const created = await app.api("/budget/categories", json({ name: "Pets" }));
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({
      category: { name: "Pets", stance: "flexible", isIncome: false, parentId: null },
    });
    expect((await app.api("/budget/categories", json({ name: "Pets" }))).status).toBe(409);
  });

  it("refuses a category with no name or an unknown parent", async () => {
    const app = testApp();
    expect((await app.api("/budget/categories", json({ name: "  " }))).status).toBe(400);
    expect(
      (await app.api("/budget/categories", json({ name: "Pets", parentId: "nope" }))).status
    ).toBe(400);
  });

  it("changes a category's stance and name", async () => {
    const app = testApp();
    const response = await app.api("/budget/categories/dining", patch({ stance: "minimise" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ category: { id: "dining", stance: "minimise" } });
    expect((await app.api("/budget/categories/dining", patch({ stance: "ignore" }))).status).toBe(
      400
    );
    expect((await app.api("/budget/categories/nope", patch({ stance: "minimise" }))).status).toBe(
      404
    );
    expect((await app.api("/budget/categories/dining", patch({ name: "Groceries" }))).status).toBe(
      409
    );
  });

  it("lists and deletes rules", async () => {
    const accountId = await seedAccount(await seedConnectedInstitution());
    const id = await seedTransaction(accountId, { merchantName: "Corner Shop" });
    const app = testApp();
    await app.api(`/budget/transactions/${id}`, patch({ categoryId: "groceries", saveRule: true }));

    const body = (await (await app.api("/budget/rules")).json()) as {
      rules: Array<{ id: string; merchantKey: string; categoryName: string }>;
    };
    expect(body.rules).toMatchObject([{ merchantKey: "corner shop", categoryName: "Groceries" }]);

    const ruleId = body.rules[0]!.id;
    expect((await app.api(`/budget/rules/${ruleId}`, { method: "DELETE" })).status).toBe(200);
    expect((await app.api(`/budget/rules/${ruleId}`, { method: "DELETE" })).status).toBe(404);
  });
});

describe("overview", () => {
  it("returns spending, cashflow and net worth for a range", async () => {
    const institutionId = await seedConnectedInstitution();
    const accountId = await seedAccount(institutionId);
    await seedTransaction(accountId, {
      postedDate: "2026-03-10",
      amountCents: -2500,
      categoryId: "dining",
    });
    await seedTransaction(accountId, {
      postedDate: "2026-03-12",
      amountCents: 300000,
      categoryId: "income",
    });
    await seedTransaction(accountId, {
      postedDate: "2026-03-13",
      amountCents: -90000,
      transferGroupId: "pair:1",
    });
    await env.DB.prepare(
      "INSERT INTO balance_snapshots (account_id, as_of_date, balance_cents) VALUES (?, '2026-03-15', 500000)"
    )
      .bind(accountId)
      .run();
    const app = testApp();
    const range = "?from=2026-03-01&to=2026-03-31";

    const spending = (await (await app.api(`/budget/overview/spending${range}`)).json()) as {
      spending: Array<{ categoryId: string }>;
    };
    expect(spending.spending.map((row) => row.categoryId)).toEqual(["dining"]);

    const cashflow = (await (await app.api(`/budget/overview/cashflow${range}`)).json()) as {
      cashflow: unknown[];
    };
    expect(cashflow.cashflow).toHaveLength(1);

    const netWorth = (await (await app.api(`/budget/overview/net-worth${range}`)).json()) as {
      netWorth: unknown[];
    };
    expect(netWorth.netWorth.length).toBeGreaterThan(0);
  });

  it("returns this month so far against last month, by default and by name", async () => {
    const accountId = await seedAccount(await seedConnectedInstitution());
    await seedTransaction(accountId, { postedDate: "2026-03-02", categoryId: "dining" });
    const app = testApp();
    const current = (await (
      await app.api("/budget/overview/month")
    ).json()) as MonthOverviewResponse;
    expect(current).toMatchObject({
      month: "2026-03",
      throughDate: "2026-03-20",
      spentCents: 1000,
    });
    const february = (await (
      await app.api("/budget/overview/month?month=2026-02")
    ).json()) as MonthOverviewResponse;
    expect(february).toMatchObject({ month: "2026-02", throughDate: "2026-02-28", spentCents: 0 });
  });

  it("uses the viewer's date when it is within a day of the server's", async () => {
    const app = testApp();
    const late = (await (
      await app.api("/budget/overview/month?today=2026-03-19")
    ).json()) as MonthOverviewResponse;
    expect(late.throughDate).toBe("2026-03-19");
    expect((await app.api("/budget/overview/month?today=2026-03-22")).status).toBe(400);
  });

  it.each(["?month=2026-04", "?month=2026-13", "?month=March", "?today=soon"])(
    "refuses the month %s",
    async (query) => {
      expect((await testApp().api(`/budget/overview/month${query}`)).status).toBe(400);
    }
  );

  it.each([
    "",
    "?from=2026-03-01",
    "?from=2026-03-31&to=2026-03-01",
    "?from=2020-01-01&to=2026-03-01",
    "?from=March&to=April",
  ])("refuses the range %s", async (query) => {
    for (const path of ["spending", "cashflow", "net-worth"]) {
      expect((await testApp().api(`/budget/overview/${path}${query}`)).status).toBe(400);
    }
  });
});

describe("errors", () => {
  it("answers unknown routes with JSON", async () => {
    const response = await testApp().api("/budget/no-such-route");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "No such Budget route" });
  });
});

describe("a host without Plaid settings", () => {
  const notConfigured = { error: "Plaid is not set up", code: "plaid_not_configured" };

  it.each([
    ["/budget/plaid/link-token", json({ kind: "bank" })],
    ["/budget/plaid/exchange", json({ publicToken: "public-token" })],
  ])("answers 503 to %s", async (path, init) => {
    const response = await testApp({}, { withoutPlaid: true }).api(path, init);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual(notConfigured);
  });

  it("answers 503 to a sync instead of queueing one that cannot run", async () => {
    const institutionId = await seedConnectedInstitution();
    const app = testApp({}, { withoutPlaid: true });
    const response = await app.api(`/budget/institutions/${institutionId}/sync`, {
      method: "POST",
    });
    expect(response.status).toBe(503);
    expect(app.queued).toEqual([]);
  });

  it("answers 503 to disconnecting an institution it would have to revoke at Plaid", async () => {
    const institutionId = await seedConnectedInstitution();
    const response = await testApp({}, { withoutPlaid: true }).api(
      `/budget/institutions/${institutionId}?keepHistory=true`,
      { method: "DELETE" }
    );
    expect(response.status).toBe(503);
    expect((await institutionRow(institutionId))!.status).toBe("ok");
  });

  it("still reads the ledger", async () => {
    await seedConnectedInstitution();
    const app = testApp({}, { withoutPlaid: true });
    for (const path of [
      "/budget/institutions",
      "/budget/categories",
      "/budget/rules",
      "/budget/transactions",
      "/budget/overview/spending?from=2026-03-01&to=2026-03-31",
    ]) {
      expect((await app.api(path)).status, path).toBe(200);
    }
  });
});

describe("the route list a host mounts", () => {
  const routes = createBudgetApi().routes;

  it("uses only literal and :param segments under /budget", () => {
    for (const route of routes) {
      expect(route.path, route.path).toMatch(/^\/budget(\/([A-Za-z0-9_-]+|:\w+))+$/);
    }
  });

  it("has no middleware, so every entry is a route", () => {
    expect(routes.map((route) => route.method)).not.toContain("ALL");
  });

  it("registers each method and path once", () => {
    const keys = routes.map((route) => `${route.method} ${route.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
