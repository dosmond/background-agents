import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { runAgentsJob } from "../../../src/agents/jobs";
import { refreshRuleSuggestions } from "../../../src/agents/rule-suggestions";
import type { RuleSuggestionsResponse, TransactionsResponse } from "../../../src/api-types";
import { CATEGORISER_BATCH_SIZE, CATEGORISER_MODEL } from "../../../src/constants";
import { applyTransactions } from "../../../src/ledger/transactions";
import { categorize } from "../../../src/ledger/categorize";
import {
  plaidTransaction,
  resetLedger,
  seedAccount,
  seedInstitution,
  seedTransaction,
} from "../helpers";
import { NOW, testApp, type TestApp } from "./harness";

let accountId: string;

beforeEach(async () => {
  await resetLedger();
  accountId = await seedAccount(await seedInstitution(), { name: "Rewards Card" });
});

function runner(app: TestApp, runId: string, token: string) {
  const headers = { Authorization: `Bearer ${token}` };
  return {
    context: () => app.api(`/budget/agent-runs/${runId}/context`, { headers }),
    tool: (name: string, input: unknown = {}) =>
      app.api(`/budget/agent-runs/${runId}/tools/${name}`, {
        method: "POST",
        headers,
        body: JSON.stringify(input),
      }),
    finish: (body: unknown) =>
      app.api(`/budget/agent-runs/${runId}/finish`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      }),
  };
}

async function row(id: string) {
  return env.DB.prepare(
    `SELECT category_id, category_source, category_reason, agent_reviewed
     FROM transactions WHERE id = ?`
  )
    .bind(id)
    .first<{
      category_id: string;
      category_source: string;
      category_reason: string | null;
      agent_reviewed: number;
    }>();
}

/** Starts a categorise run through the job and returns the runner's view of it. */
async function startRun(app: TestApp) {
  expect(await runAgentsJob(app.deps)).toMatchObject({ categorise: "started" });
  const started = app.advisor.runs.at(-1)!;
  return { ...started, runner: runner(app, started.runId, started.token) };
}

describe("which transactions the categoriser gets", () => {
  it("takes uncategorised rows, Other, and rows Plaid was unsure of, oldest first", async () => {
    const uncategorised = await seedTransaction(accountId, { postedDate: "2026-03-02" });
    const other = await seedTransaction(accountId, {
      postedDate: "2026-03-01",
      categoryId: "other",
      categorySource: "plaid",
    });
    const unsure = await seedTransaction(accountId, {
      postedDate: "2026-03-03",
      categoryId: "shopping",
      categorySource: "plaid",
      plaidCategoryConfidence: "LOW",
    });
    // Left alone: a confident Plaid category, the owner's, a rule's, a transfer.
    await seedTransaction(accountId, {
      categoryId: "shopping",
      categorySource: "plaid",
      plaidCategoryConfidence: "HIGH",
    });
    await seedTransaction(accountId, { categoryId: "travel", categorySource: "manual" });
    await seedTransaction(accountId, { categoryId: "travel", categorySource: "rule" });
    await seedTransaction(accountId, { transferGroupId: "manual:x" });

    const app = testApp();
    const { runner: run } = await startRun(app);
    const response = await run.tool("pending_transactions");
    const { result } = (await response.json()) as { result: Array<{ id: string }> };
    expect(result.map((item) => item.id)).toEqual([other, uncategorised, unsure]);
  });

  it("gives at most one batch to a run", async () => {
    for (let index = 0; index < CATEGORISER_BATCH_SIZE + 5; index++) {
      await seedTransaction(accountId);
    }
    const app = testApp();
    const { runner: run } = await startRun(app);
    const { result } = (await (await run.tool("pending_transactions")).json()) as {
      result: unknown[];
    };
    expect(result).toHaveLength(CATEGORISER_BATCH_SIZE);
  });

  it("starts nothing when there is nothing to do, a run is open, or no subscription", async () => {
    const app = testApp();
    expect(await runAgentsJob(app.deps)).toMatchObject({ categorise: "nothing_to_do" });

    await seedTransaction(accountId);
    app.advisor.credential = null;
    expect(await runAgentsJob(app.deps)).toMatchObject({ categorise: "no_subscription" });

    app.advisor.credential = "claude-setup-token";
    expect(await runAgentsJob(app.deps)).toMatchObject({ categorise: "started" });
    expect(await runAgentsJob(app.deps)).toMatchObject({ categorise: "busy" });
    expect(app.advisor.runs).toHaveLength(1);
  });

  it("closes a run the runner would not take, so the next job can try again", async () => {
    await seedTransaction(accountId);
    const app = testApp();
    app.advisor.failStart = true;
    expect(await runAgentsJob(app.deps)).toMatchObject({ categorise: "failed" });
    app.advisor.failStart = false;
    expect(await runAgentsJob(app.deps)).toMatchObject({ categorise: "started" });
  });

  it("does nothing on a host without the runner", async () => {
    await seedTransaction(accountId);
    const app = testApp({}, { withoutAdvisor: true });
    expect(await runAgentsJob(app.deps)).toMatchObject({ categorise: "unavailable" });
  });
});

describe("a categorise run", () => {
  it("gives the runner Haiku, the categoriser's tools and the owner's token", async () => {
    await seedTransaction(accountId);
    const app = testApp();
    const { runner: run } = await startRun(app);
    const response = await run.context();
    expect(response.status).toBe(200);
    const context = (await response.json()) as {
      model: string;
      tools: Array<{ name: string }>;
      claudeToken: string;
      prompt: string;
    };
    expect(context.model).toBe(CATEGORISER_MODEL);
    expect(context.tools.map((tool) => tool.name)).toEqual([
      "pending_transactions",
      "categories",
      "merchant_history",
      "set_categories",
    ]);
    expect(context.claudeToken).toBe("claude-setup-token");
    expect(context.prompt).toContain("1 transactions");
  });

  it("refuses another run's token, and any token once the run has finished", async () => {
    await seedTransaction(accountId);
    const app = testApp();
    const { runId, runner: run } = await startRun(app);
    expect((await runner(app, runId, "not-the-token").context()).status).toBe(401);
    expect((await run.finish({ answer: "Categorised 0." })).status).toBe(200);
    expect((await run.context()).status).toBe(401);
    expect((await run.tool("categories")).status).toBe(401);
  });

  it("saves categories with their reasons, only for its own rows, and never over the owner's", async () => {
    const mine = await seedTransaction(accountId, { merchantName: "Streamflix" });
    const decidedMeanwhile = await seedTransaction(accountId, { merchantName: "Corner Shop" });
    const app = testApp();
    const { runner: run } = await startRun(app);
    const notInRun = await seedTransaction(accountId, { merchantName: "Later" });
    await env.DB.prepare(
      "UPDATE transactions SET category_id = 'groceries', category_source = 'manual' WHERE id = ?"
    )
      .bind(decidedMeanwhile)
      .run();

    const response = await run.tool("set_categories", {
      decisions: [
        { transactionId: mine, categoryId: "entertainment", reason: "Streaming service" },
        { transactionId: decidedMeanwhile, categoryId: "shopping", reason: "A shop" },
        { transactionId: notInRun, categoryId: "shopping", reason: "Guess" },
      ],
    });
    expect(await response.json()).toEqual({
      result: { saved: 1, skipped: 2, notInThisRun: [notInRun] },
    });
    expect(await row(mine)).toMatchObject({
      category_id: "entertainment",
      category_source: "agent",
      category_reason: "Streaming service",
    });
    expect(await row(decidedMeanwhile)).toMatchObject({
      category_id: "groceries",
      category_source: "manual",
    });
    expect(await row(notInRun)).toMatchObject({ category_source: "none" });
  });

  it("hands input mistakes back to the model as tool errors", async () => {
    const id = await seedTransaction(accountId);
    const app = testApp();
    const { runner: run } = await startRun(app);
    for (const decisions of [
      [{ transactionId: id, categoryId: "no-such-category", reason: "x" }],
      [{ transactionId: id, categoryId: "uncategorised", reason: "x" }],
      [{ transactionId: id, categoryId: "shopping", reason: " " }],
      [],
    ]) {
      const body = (await (await run.tool("set_categories", { decisions })).json()) as {
        toolError?: string;
      };
      expect(body.toolError).toBeTruthy();
    }
    expect(await row(id)).toMatchObject({ category_source: "none" });
  });

  it("tells the model how the owner categorised a merchant before", async () => {
    await seedTransaction(accountId, {
      merchantName: "Corner Shop",
      categoryId: "groceries",
      categorySource: "manual",
    });
    await seedTransaction(accountId, { merchantName: "Corner Shop" });
    const app = testApp();
    const { runner: run } = await startRun(app);
    const { result } = (await (
      await run.tool("merchant_history", { merchantKey: "corner shop" })
    ).json()) as { result: unknown };
    expect(result).toEqual([{ category: "Groceries", chosenBy: "manual", transactions: 1 }]);
  });

  it("on finishing, marks its rows as looked at and queues more work while some waits", async () => {
    const ids: string[] = [];
    for (let index = 0; index < CATEGORISER_BATCH_SIZE + 1; index++) {
      ids.push(
        await seedTransaction(accountId, {
          postedDate: `2026-01-${String((index % 28) + 1).padStart(2, "0")}`,
        })
      );
    }
    const app = testApp();
    const { runner: run } = await startRun(app);
    expect((await run.finish({ answer: "Categorised 0, left 100." })).status).toBe(200);

    const reviewed = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM transactions WHERE agent_reviewed = 1"
    ).first<{ n: number }>();
    expect(reviewed?.n).toBe(CATEGORISER_BATCH_SIZE);

    // The next run starts at once and gets the one row left, never the rows already looked at.
    expect(app.advisor.runs).toHaveLength(2);
    const started = app.advisor.runs[1]!;
    const next = runner(app, started.runId, started.token);
    const { result } = (await (await next.tool("pending_transactions")).json()) as {
      result: unknown[];
    };
    expect(result).toHaveLength(1);
    await next.finish({ answer: "Done." });
    expect(app.advisor.runs).toHaveLength(2);
  });

  it("marks nothing when the run fails, so its rows are tried again", async () => {
    const id = await seedTransaction(accountId);
    const app = testApp();
    const { runner: run } = await startRun(app);
    expect((await run.finish({ errorCode: "timed_out" })).status).toBe(200);
    expect(await row(id)).toMatchObject({ agent_reviewed: 0 });
    expect(app.advisor.runs).toHaveLength(1);
    expect(await runAgentsJob(app.deps)).toMatchObject({ categorise: "started" });
  });
});

describe("the categoriser's choices in the ledger", () => {
  it("survive Plaid sending the row again, but give way to a rule", async () => {
    const accountIds = new Map([["plaid-acct", accountId]]);
    await applyTransactions(env.DB, accountIds, {
      added: [plaidTransaction({ plaidTransactionId: "p1", merchantName: "Streamflix" })],
      modified: [],
      removedIds: [],
    });
    const { id } = (await env.DB.prepare("SELECT id FROM transactions").first<{ id: string }>())!;
    await env.DB.prepare(
      `UPDATE transactions SET category_id = 'entertainment', category_source = 'agent',
         category_reason = 'Streaming service' WHERE id = ?`
    )
      .bind(id)
      .run();

    const applied = await applyTransactions(env.DB, accountIds, {
      added: [],
      modified: [
        plaidTransaction({
          plaidTransactionId: "p1",
          merchantName: "Streamflix",
          plaidCategory: "GENERAL_MERCHANDISE_OTHER",
          plaidCategoryPrimary: "GENERAL_MERCHANDISE",
        }),
      ],
      removedIds: [],
    });
    await categorize(env.DB, applied.touchedIds);
    expect(await row(id)).toMatchObject({ category_id: "entertainment", category_source: "agent" });

    const app = testApp();
    await app.api(`/budget/transactions/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ categoryId: "shopping", saveRule: true }),
    });
    expect(await row(id)).toMatchObject({
      category_id: "shopping",
      category_source: "manual",
      category_reason: null,
    });
  });

  it("carry from a pending row to the posted row that replaces it", async () => {
    const accountIds = new Map([["plaid-acct", accountId]]);
    await applyTransactions(env.DB, accountIds, {
      added: [plaidTransaction({ plaidTransactionId: "pending-1", isPending: true })],
      modified: [],
      removedIds: [],
    });
    await env.DB.prepare(
      `UPDATE transactions SET category_id = 'dining', category_source = 'agent',
         category_reason = 'A cafe', agent_reviewed = 1`
    ).run();
    await applyTransactions(env.DB, accountIds, {
      added: [
        plaidTransaction({
          plaidTransactionId: "posted-1",
          pendingPlaidTransactionId: "pending-1",
        }),
      ],
      modified: [],
      removedIds: [],
    });
    const posted = await env.DB.prepare(
      `SELECT category_id, category_source, category_reason, agent_reviewed FROM transactions
       WHERE plaid_transaction_id = 'posted-1'`
    ).first();
    expect(posted).toEqual({
      category_id: "dining",
      category_source: "agent",
      category_reason: "A cafe",
      agent_reviewed: 1,
    });
  });

  it("show as Claude's, with the reason, in the transactions list", async () => {
    await seedTransaction(accountId, {
      categoryId: "entertainment",
      categorySource: "agent",
      categoryReason: "Streaming service",
    });
    const app = testApp();
    const body = (await (
      await app.api("/budget/transactions?from=2026-03-01&to=2026-03-31")
    ).json()) as TransactionsResponse;
    expect(body.items[0]).toMatchObject({
      categorySource: "agent",
      categoryReason: "Streaming service",
    });
  });
});

describe("rule suggestions", () => {
  async function suggestions(app: TestApp) {
    const response = await app.api("/budget/rule-suggestions");
    expect(response.status).toBe(200);
    return ((await response.json()) as RuleSuggestionsResponse).suggestions;
  }

  async function seedAgreeing(
    count: number,
    merchantName = "Streamflix",
    categoryId = "entertainment"
  ) {
    for (let index = 0; index < count; index++) {
      await seedTransaction(accountId, {
        merchantName,
        categoryId,
        categorySource: index === 0 ? "manual" : "agent",
      });
    }
  }

  it("suggests a rule once three of a merchant's choices agree, and not before", async () => {
    await seedAgreeing(2);
    const app = testApp();
    await refreshRuleSuggestions(env.DB, NOW);
    expect(await suggestions(app)).toEqual([]);

    await seedAgreeing(1);
    await refreshRuleSuggestions(env.DB, NOW);
    expect(await suggestions(app)).toEqual([
      expect.objectContaining({
        merchantKey: "streamflix",
        merchantName: "Streamflix",
        categoryId: "entertainment",
        categoryName: "Entertainment",
        transactionCount: 3,
      }),
    ]);
  });

  it("drops a suggestion once the merchant's choices disagree", async () => {
    await seedAgreeing(3);
    await refreshRuleSuggestions(env.DB, NOW);
    await seedTransaction(accountId, {
      merchantName: "Streamflix",
      categoryId: "shopping",
      categorySource: "manual",
    });
    await refreshRuleSuggestions(env.DB, NOW);
    expect(await suggestions(testApp())).toEqual([]);
  });

  it("saves the rule when accepted, and applies it to the merchant's other rows", async () => {
    await seedAgreeing(3);
    const plaidRow = await seedTransaction(accountId, {
      merchantName: "Streamflix",
      categoryId: "shopping",
      categorySource: "plaid",
    });
    await refreshRuleSuggestions(env.DB, NOW);
    const app = testApp();
    const [suggestion] = await suggestions(app);
    const response = await app.api(`/budget/rule-suggestions/${suggestion!.id}/accept`, {
      method: "POST",
    });
    expect(response.status).toBe(200);
    expect(await row(plaidRow)).toMatchObject({
      category_id: "entertainment",
      category_source: "rule",
    });
    expect(await suggestions(app)).toEqual([]);
    await refreshRuleSuggestions(env.DB, NOW);
    expect(await suggestions(app)).toEqual([]);
  });

  it("never offers a dismissed suggestion again", async () => {
    await seedAgreeing(3);
    await refreshRuleSuggestions(env.DB, NOW);
    const app = testApp();
    const [suggestion] = await suggestions(app);
    expect(
      (await app.api(`/budget/rule-suggestions/${suggestion!.id}/dismiss`, { method: "POST" }))
        .status
    ).toBe(200);
    await seedAgreeing(1);
    await refreshRuleSuggestions(env.DB, NOW);
    expect(await suggestions(app)).toEqual([]);
    expect(
      (await app.api(`/budget/rule-suggestions/${suggestion!.id}/dismiss`, { method: "POST" }))
        .status
    ).toBe(404);
  });

  it("refreshes when the owner changes a category by hand", async () => {
    await seedAgreeing(2);
    const third = await seedTransaction(accountId, { merchantName: "Streamflix" });
    const app = testApp();
    await app.api(`/budget/transactions/${third}`, {
      method: "PATCH",
      body: JSON.stringify({ categoryId: "entertainment" }),
    });
    expect(await suggestions(app)).toHaveLength(1);
  });
});
