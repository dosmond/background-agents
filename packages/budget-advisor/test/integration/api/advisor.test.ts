import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { createWeeklyBrief } from "../../../src/api/advisor";
import type { AdvisorChatResponse, AdvisorChatsResponse } from "../../../src/api-types";
import { ADVISOR_TURN_DEADLINE_MS, MAX_ADVISOR_QUESTION_LENGTH } from "../../../src/constants";
import type { BudgetDeps } from "../../../src/deps";
import { resetLedger, seedAccount, seedConnectedInstitution, seedTransaction } from "../helpers";
import { json, NOW, testApp, type TestApp } from "./harness";

beforeEach(resetLedger);

const TODAY = "2026-03-20";

async function ask(app: TestApp, question = "Why am I spending more?") {
  const response = await app.api("/budget/advisor/chats", json({ question, today: TODAY }));
  expect(response.status).toBe(201);
  const { chatId, turnId } = (await response.json()) as { chatId: string; turnId: string };
  const started = app.advisor.started.at(-1)!;
  expect(started.turnId).toBe(turnId);
  return { chatId, turnId, token: started.token };
}

function runner(app: TestApp, turnId: string, token: string) {
  const headers = { Authorization: `Bearer ${token}` };
  return {
    context: () => app.api(`/budget/advisor/turns/${turnId}/context`, { headers }),
    tool: (name: string, input: unknown = {}) =>
      app.api(`/budget/advisor/turns/${turnId}/tools/${name}`, {
        method: "POST",
        headers,
        body: JSON.stringify(input),
      }),
    finish: (body: unknown) =>
      app.api(`/budget/advisor/turns/${turnId}/finish`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      }),
  };
}

async function chat(app: TestApp, chatId: string): Promise<AdvisorChatResponse> {
  const response = await app.api(`/budget/advisor/chats/${chatId}`);
  expect(response.status).toBe(200);
  return (await response.json()) as AdvisorChatResponse;
}

async function seedSpending() {
  const institution = await seedConnectedInstitution();
  const card = await seedAccount(institution, { type: "credit", name: "Rewards Card" });
  const hidden = await seedAccount(institution, { name: "Joint", isHidden: true });
  for (const [date, cents] of [
    ["2026-03-02", -7221],
    ["2026-03-09", -6840],
    ["2026-03-13", -7327],
  ] as const) {
    await seedTransaction(card, {
      postedDate: date,
      amountCents: cents,
      merchantName: "Green Grocer",
      categoryId: "groceries",
      categorySource: "plaid",
    });
  }
  await seedTransaction(card, {
    postedDate: "2026-02-10",
    amountCents: -6000,
    merchantName: "Green Grocer",
    categoryId: "groceries",
  });
  // None of these count as spending.
  await seedTransaction(card, {
    postedDate: "2026-03-05",
    amountCents: -50000,
    transferGroupId: "pair:1",
  });
  await seedTransaction(hidden, {
    postedDate: "2026-03-05",
    amountCents: -9900,
    categoryId: "groceries",
  });
  await seedTransaction(card, {
    postedDate: "2026-03-01",
    amountCents: 400000,
    categoryId: "income",
  });
}

describe("advisor chats", () => {
  it("lists nothing at first, and says when the advisor cannot run", async () => {
    const body = (await (
      await testApp().api("/budget/advisor/chats")
    ).json()) as AdvisorChatsResponse;
    expect(body).toEqual({ chats: [], unavailable: null });
    const without = testApp({}, { withoutAdvisor: true });
    expect(await (await without.api("/budget/advisor/chats")).json()).toEqual({
      chats: [],
      unavailable: "not_configured",
    });
    const refused = await without.api("/budget/advisor/chats", json({ question: "Hi" }));
    expect(refused.status).toBe(503);
    expect(await refused.json()).toMatchObject({ code: "advisor_not_configured" });
  });

  it("starts a chat with its question and hands the turn to the runner", async () => {
    const app = testApp();
    const { chatId, turnId, token } = await ask(
      app,
      "Why am I spending more than last month?\nThanks"
    );
    expect(token.length).toBeGreaterThan(30);
    const body = await chat(app, chatId);
    expect(body.chat).toMatchObject({
      kind: "chat",
      title: "Why am I spending more than last month?",
      answering: true,
      weekOf: null,
    });
    expect(body.turns).toMatchObject([
      { id: turnId, status: "pending", answer: null, steps: [], blocks: [], followUps: [] },
    ]);
    // The token itself is never stored or shown.
    const row = await env.DB.prepare("SELECT token_hash FROM advisor_turns WHERE id = ?")
      .bind(turnId)
      .first<{ token_hash: string }>();
    expect(row!.token_hash).not.toContain(token);
    expect(JSON.stringify(body)).not.toContain(token);
  });

  it("refuses an empty or overlong question and a far-off date", async () => {
    const app = testApp();
    for (const body of [
      { question: "  " },
      { question: "x".repeat(MAX_ADVISOR_QUESTION_LENGTH + 1) },
      { question: "Hi", today: "2026-03-25" },
    ]) {
      expect((await app.api("/budget/advisor/chats", json(body))).status).toBe(400);
    }
    expect(app.advisor.started).toEqual([]);
  });

  it("closes the turn when the runner cannot take it", async () => {
    const app = testApp();
    app.advisor.failStart = true;
    const response = await app.api("/budget/advisor/chats", json({ question: "Hi" }));
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ code: "advisor_unavailable" });
    const [summary] = (
      (await (await app.api("/budget/advisor/chats")).json()) as AdvisorChatsResponse
    ).chats;
    const body = await chat(app, summary!.id);
    expect(body.turns[0]).toMatchObject({ status: "failed", errorCode: "runner_unavailable" });
  });

  it("deletes a chat, and its runner's token stops working", async () => {
    const app = testApp();
    const { chatId, turnId, token } = await ask(app);
    expect((await app.api(`/budget/advisor/chats/${chatId}`, { method: "DELETE" })).status).toBe(
      200
    );
    expect((await app.api(`/budget/advisor/chats/${chatId}`)).status).toBe(404);
    expect((await runner(app, turnId, token).context()).status).toBe(401);
  });
});

describe("the runner's routes", () => {
  it("gives the runner its context, the Claude token included, only with the turn's token", async () => {
    const app = testApp();
    const { chatId, turnId, token } = await ask(app);
    expect((await runner(app, turnId, "wrong").context()).status).toBe(401);
    expect((await app.api(`/budget/advisor/turns/${turnId}/context`)).status).toBe(401);

    const response = await runner(app, turnId, token).context();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const context = (await response.json()) as {
      model: string;
      systemPrompt: string;
      prompt: string;
      tools: Array<{ name: string; inputSchema: unknown }>;
      claudeToken: string;
    };
    expect(context).toMatchObject({
      model: "claude-test",
      prompt: "Why am I spending more?",
      claudeToken: "claude-setup-token",
    });
    expect(context.systemPrompt).toContain(`Today is ${TODAY}`);
    expect(context.tools.map((tool) => tool.name)).toContain("get_spending");
    expect((await chat(app, chatId)).turns[0]!.status).toBe("running");
  });

  it("fails the turn when no Claude subscription is connected", async () => {
    const app = testApp();
    app.advisor.credential = null;
    const { chatId, turnId, token } = await ask(app);
    expect((await runner(app, turnId, token).context()).status).toBe(409);
    expect((await chat(app, chatId)).turns[0]).toMatchObject({
      status: "failed",
      errorCode: "subscription_unavailable",
    });
  });

  it("runs ledger queries as Budget counts them, and records what it looked at", async () => {
    await seedSpending();
    const app = testApp();
    const { chatId, turnId, token } = await ask(app);
    const response = await runner(app, turnId, token).tool("get_spending", {
      from: "2026-03-01",
      to: "2026-03-20",
      group_by: "category",
    });
    expect(response.status).toBe(200);
    const { result } = (await response.json()) as { result: Record<string, unknown> };
    expect(result).toMatchObject({
      total_spent: 213.88,
      transaction_count: 3,
      groups: [{ category: "Groceries", spent: 213.88, transactions: 3 }],
    });
    expect((await chat(app, chatId)).turns[0]!.steps).toEqual([
      { summary: "Spending from 1 to 20 March, by category: 3 transactions.", transactionCount: 3 },
    ]);
  });

  it("returns a mistake in the input to the model, and refuses unknown tools", async () => {
    const app = testApp();
    const { turnId, token } = await ask(app);
    const bad = await runner(app, turnId, token).tool("get_spending", { from: "March" });
    expect(bad.status).toBe(200);
    expect(await bad.json()).toEqual({ toolError: "from must be a date in YYYY-MM-DD form" });
    const unknownCategory = await runner(app, turnId, token).tool("find_transactions", {
      category: "Yachts",
    });
    expect(await unknownCategory.json()).toMatchObject({
      toolError: expect.stringContaining("Yachts"),
    });
    expect((await runner(app, turnId, token).tool("transfer_money")).status).toBe(404);
  });

  it("keeps account numbers out of what it returns", async () => {
    const institution = await seedConnectedInstitution();
    const account = await seedAccount(institution, { name: "Everyday" });
    await env.DB.prepare(
      "UPDATE accounts SET mask = '4321', current_balance_cents = 120000 WHERE id = ?"
    )
      .bind(account)
      .run();
    const app = testApp();
    const { turnId, token } = await ask(app);
    const text = await (await runner(app, turnId, token).tool("list_accounts")).text();
    expect(text).toContain("Everyday");
    expect(text).toContain("1200");
    expect(text).not.toContain("4321");
    expect(text).not.toMatch(/plaid|token|encrypted/i);
  });

  it("stores shown blocks and follow-ups, then the answer, and retires the token", async () => {
    await seedSpending();
    const app = testApp();
    const { chatId, turnId, token } = await ask(app);
    const run = runner(app, turnId, token);
    const shown = (await (
      await run.tool("show_transactions", { title: "Green Grocer", search: "Green Grocer" })
    ).json()) as { result: { marker: string; matching: number } };
    expect(shown.result).toMatchObject({ marker: "{{block:1}}", matching: 4 });
    const chart = (await (await run.tool("show_spending_by_day", { month: "2026-03" })).json()) as {
      result: Record<string, unknown>;
    };
    expect(chart.result).toMatchObject({
      marker: "{{block:2}}",
      spent_so_far: 213.88,
      previous_month_total: 60,
      // February had nothing after the 20th.
      projected_total: 213.88,
    });
    await run.tool("suggest_follow_ups", { questions: ["Set a limit", " ", "Show February"] });
    expect((await run.finish({ answer: "You spent **$214**.\n\n{{block:1}}" })).status).toBe(200);

    const body = await chat(app, chatId);
    expect(body.chat.answering).toBe(false);
    expect(body.turns[0]).toMatchObject({
      status: "done",
      answer: "You spent **$214**.\n\n{{block:1}}",
      followUps: ["Set a limit", "Show February"],
    });
    expect(body.turns[0]!.blocks.map((entry) => [entry.number, entry.block.kind])).toEqual([
      [1, "transactions"],
      [2, "spending_by_day"],
    ]);
    expect(body.turns[0]!.blocks[0]!.block).toMatchObject({
      count: 4,
      totalCents: -27388,
      query: "q=Green+Grocer&dates=all",
    });
    expect((await run.tool("list_categories")).status).toBe(401);
    expect((await run.finish({ answer: "again" })).status).toBe(401);
  });

  it("records a runner's failure", async () => {
    const app = testApp();
    const { chatId, turnId, token } = await ask(app);
    expect((await runner(app, turnId, token).finish({ errorCode: "Not A Code" })).status).toBe(400);
    expect((await runner(app, turnId, token).finish({ errorCode: "model_error" })).status).toBe(
      200
    );
    expect((await chat(app, chatId)).turns[0]).toMatchObject({
      status: "failed",
      errorCode: "model_error",
      answer: null,
    });
  });

  it("marks a turn the runner never finished as timed out, and stops its token", async () => {
    const app = testApp();
    const { chatId, turnId, token } = await ask(app);
    const later = testApp({}, { now: new Date(NOW.getTime() + ADVISOR_TURN_DEADLINE_MS + 1000) });
    expect((await runner(later, turnId, token).context()).status).toBe(401);
    expect((await chat(later, chatId)).turns[0]).toMatchObject({
      status: "failed",
      errorCode: "timed_out",
    });
  });
});

describe("follow-up questions", () => {
  it("waits for the last answer, then carries the conversation into the next turn", async () => {
    const app = testApp();
    const { chatId, turnId, token } = await ask(app, "How much on groceries?");
    const followUp = () =>
      app.api(`/budget/advisor/chats/${chatId}/turns`, json({ question: "And last month?" }));
    expect((await followUp()).status).toBe(409);

    await runner(app, turnId, token).finish({ answer: "About **$214** so far." });
    const response = await followUp();
    expect(response.status).toBe(201);
    const next = app.advisor.started.at(-1)!;
    const context = (await (await runner(app, next.turnId, next.token).context()).json()) as {
      prompt: string;
    };
    expect(context.prompt).toContain("How much on groceries?");
    expect(context.prompt).toContain("About **$214** so far.");
    expect(context.prompt).toMatch(/The owner now asks:\nAnd last month\?$/);
    // The first turn's token does not open the second.
    expect((await runner(app, next.turnId, token).context()).status).toBe(401);
    expect((await chat(app, chatId)).turns.map((turn) => turn.question)).toEqual([
      "How much on groceries?",
      "And last month?",
    ]);
  });
});

describe("the weekly brief", () => {
  function deps(app: TestApp, overrides: Partial<BudgetDeps> = {}): BudgetDeps {
    return {
      db: env.DB,
      plaid: null,
      advisor: {
        model: "claude-test",
        startRun: async ({ runPath, token }) =>
          void app.advisor.started.push({ turnId: runPath.split("/").pop()!, token }),
        credential: async () => "claude-setup-token",
      },
      enqueueSync: async () => {},
      verifyWebhook: async () => false,
      now: () => NOW,
      ...overrides,
    };
  }

  it("starts one brief a week, titled by its Monday", async () => {
    const app = testApp();
    expect(await createWeeklyBrief(deps(app))).toBe("created");
    expect(await createWeeklyBrief(deps(app))).toBe("exists");
    const { chats } = (await (
      await app.api("/budget/advisor/chats")
    ).json()) as AdvisorChatsResponse;
    expect(chats).toMatchObject([
      { kind: "brief", title: "Week of 16 March", weekOf: "2026-03-16", answering: true },
    ]);
    expect(app.advisor.started).toHaveLength(1);
    const body = await chat(app, chats[0]!.id);
    expect(body.turns[0]!.question).toContain("2026-03-09 to 2026-03-15");
  });

  it("does nothing without the advisor, and reports a runner that will not start", async () => {
    const app = testApp();
    expect(await createWeeklyBrief(deps(app, { advisor: null }))).toBe("unavailable");
    const failing = deps(app, {
      advisor: {
        model: "claude-test",
        startRun: async () => {
          throw new Error("down");
        },
        credential: async () => null,
      },
    });
    expect(await createWeeklyBrief(failing)).toBe("failed");
  });
});
