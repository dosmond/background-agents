import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type {
  AdvisorChatResponse,
  AdvisorChatsResponse,
  InstitutionsResponse,
  RecurringResponse,
  TransactionsResponse,
} from "../../src/api-types";
import { budgetRecurringReviewStatements, budgetSeedStatements } from "../../scripts/seed.mjs";
import { runDetection } from "../../src/recurring/store";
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

  // Month ends, a short month and a year end, since the seed is built from the day it runs.
  it.each(["2026-03-20", "2026-12-15", "2026-01-31", "2026-03-01", "2026-12-31"])(
    "has recurring payments of every kind, with an alert of each kind, on %s",
    async (day) => {
      const now = new Date(`${day}T12:00:00Z`);
      await seed(now);
      await runDetection(env.DB, now);
      await env.DB.batch(budgetRecurringReviewStatements(now).map((sql) => env.DB.prepare(sql)));
      await runDetection(env.DB, now);
      const app = testApp({}, { withoutPlaid: true, now });
      const recurring = (await (
        await app.api(`/budget/recurring?today=${day}`)
      ).json()) as RecurringResponse;
      expect(recurring.series.map((series) => series.name).sort()).toEqual([
        "Car Loan Payment",
        "City Power and Light",
        "CloudBox Storage",
        "Fibre Internet",
        "Maple Street Apartments",
        "PowerGym",
        "Shield Insurance",
        "Streamflix",
        "Tunewave",
      ]);
      expect(new Set(recurring.series.map((series) => series.kind))).toEqual(
        new Set(["bill", "loan", "subscription"])
      );
      expect(recurring.series.find((series) => series.name === "CloudBox Storage")?.cadence).toBe(
        "yearly"
      );
      expect(recurring.review.map((series) => series.name)).toEqual(["Paws and Whiskers"]);
      expect(recurring.reviewingCount).toBe(0);
      expect(recurring.alerts.map((alert) => `${alert.kind}:${alert.seriesName}`).sort()).toEqual([
        "missed_charge:PowerGym",
        "new_subscription:Tunewave",
        "price_change:Streamflix",
      ]);
      expect(recurring.upcoming.items.length).toBeGreaterThan(0);
    }
  );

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
