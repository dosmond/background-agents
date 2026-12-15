import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type {
  AdvisorChatResponse,
  AdvisorChatsResponse,
  InstitutionsResponse,
  TransactionsResponse,
} from "../../src/api-types";
import { budgetSeedStatements } from "../../scripts/seed.mjs";
import { NOW, testApp } from "./api/harness";
import { resetLedger } from "./helpers";

beforeEach(resetLedger);

async function seed(today: Date): Promise<void> {
  await env.DB.batch(budgetSeedStatements(today).map((sql) => env.DB.prepare(sql)));
}

describe("the made-up development ledger", () => {
  it("fits the schema and fills the screens", async () => {
    await seed(NOW);
    const app = testApp({}, { withoutPlaid: true });

    const { institutions } = (await (
      await app.api("/budget/institutions")
    ).json()) as InstitutionsResponse;
    expect(institutions.map((institution) => institution.name).sort()).toEqual([
      "Demo Bank",
      "Demo Brokerage",
      "Demo Card Co",
    ]);

    const { items } = (await (
      await app.api("/budget/transactions")
    ).json()) as TransactionsResponse;
    expect(items.length).toBeGreaterThan(0);

    const netWorth = await app.api("/budget/overview/net-worth?from=2026-01-01&to=2026-03-20");
    expect(((await netWorth.json()) as { netWorth: unknown[] }).netWorth.length).toBeGreaterThan(0);

    const { chats } = (await (
      await app.api("/budget/advisor/chats")
    ).json()) as AdvisorChatsResponse;
    expect(chats.map((chat) => chat.kind).sort()).toEqual(["brief", "chat", "chat"]);
    const chat = (await (
      await app.api("/budget/advisor/chats/seed-chat-month")
    ).json()) as AdvisorChatResponse;
    expect(chat.turns[0]!.blocks.map((entry) => entry.block.kind)).toEqual([
      "spending_by_day",
      "category_comparison",
      "transactions",
    ]);
  });

  it("replaces what was there, and is the same ledger for the same day", async () => {
    await seed(NOW);
    const first = await env.DB.prepare("SELECT COUNT(*) AS n FROM transactions").first<{
      n: number;
    }>();
    await seed(NOW);
    const second = await env.DB.prepare("SELECT COUNT(*) AS n FROM transactions").first<{
      n: number;
    }>();
    expect(second).toEqual(first);
    expect(budgetSeedStatements(NOW)).toEqual(budgetSeedStatements(NOW));
  });
});
