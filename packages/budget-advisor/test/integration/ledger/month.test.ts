import { env as testEnv } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { monthOverview } from "../../../src/ledger/month";
import { resetLedger, seedAccount, seedInstitution, seedTransaction } from "../helpers";

let checking: string;
let savings: string;

beforeEach(async () => {
  await resetLedger();
  const institution = await seedInstitution();
  checking = await seedAccount(institution);
  savings = await seedAccount(institution, { name: "Savings" });
});

const spend = (postedDate: string, amountCents: number, categoryId = "groceries") =>
  seedTransaction(checking, { postedDate, amountCents, categoryId, categorySource: "plaid" });

describe("monthOverview", () => {
  it("compares the month so far with the month before by the same day", async () => {
    await spend("2026-02-03", -1000);
    await spend("2026-02-10", -2000);
    await spend("2026-02-20", -9000); // after the 14th: in February's line, not its comparison
    await spend("2026-03-02", -500);
    await spend("2026-03-14", -1500, "dining");
    await spend("2026-03-15", -7000); // after today

    const overview = await monthOverview(env(), "2026-03", "2026-03-14");

    expect(overview).toMatchObject({
      month: "2026-03",
      previousMonth: "2026-02",
      throughDate: "2026-03-14",
      spentCents: 2000,
      previousSpentCents: 3000,
    });
    expect(overview.dailySpending).toHaveLength(14);
    expect(overview.dailySpending.slice(0, 3)).toEqual([0, 500, 500]);
    expect(overview.dailySpending.at(-1)).toBe(2000);
    expect(overview.previousDailySpending).toHaveLength(28);
    expect(overview.previousDailySpending.at(-1)).toBe(12000);
    expect(overview.categories).toEqual([
      {
        categoryId: "dining",
        categoryName: expect.any(String),
        spentCents: 1500,
        previousSpentCents: 0,
      },
      {
        categoryId: "groceries",
        categoryName: expect.any(String),
        spentCents: 500,
        previousSpentCents: 3000,
      },
    ]);
  });

  it("counts income and uncategorised spending, and leaves out transfers and hidden accounts", async () => {
    await seedTransaction(checking, {
      postedDate: "2026-03-05",
      amountCents: 310000,
      categoryId: "income",
      categorySource: "plaid",
    });
    await seedTransaction(checking, { postedDate: "2026-03-06", amountCents: -1520 });
    await seedTransaction(checking, { postedDate: "2026-03-07", amountCents: -480 });
    await seedTransaction(checking, {
      postedDate: "2026-03-08",
      amountCents: -60000,
      categoryId: "transfers",
      transferGroupId: "pair:1",
    });
    await seedTransaction(savings, {
      postedDate: "2026-03-08",
      amountCents: 60000,
      categoryId: "transfers",
      transferGroupId: "pair:1",
    });
    const hidden = await seedAccount(await seedInstitution(), { isHidden: true });
    await seedTransaction(hidden, { postedDate: "2026-03-09", amountCents: -99900 });

    const overview = await monthOverview(env(), "2026-03", "2026-03-20");

    expect(overview.incomeCents).toBe(310000);
    expect(overview.uncategorised).toEqual({ count: 2, spentCents: 2000 });
    expect(overview.spentCents).toBe(2000);
    expect(overview.categories.map((category) => category.categoryId)).toEqual(["uncategorised"]);
  });

  it("covers a past month in full and compares a long month with a short one's last day", async () => {
    await spend("2026-02-28", -1000);
    await spend("2026-03-31", -400);

    const overview = await monthOverview(env(), "2026-03", "2026-05-02");

    expect(overview.throughDate).toBe("2026-03-31");
    expect(overview.dailySpending).toHaveLength(31);
    expect(overview.spentCents).toBe(400);
    expect(overview.previousSpentCents).toBe(1000);
  });

  it("is all zeroes for an empty ledger, and January compares with December", async () => {
    const overview = await monthOverview(env(), "2026-01", "2026-01-01");
    expect(overview).toMatchObject({
      previousMonth: "2025-12",
      dailySpending: [0],
      spentCents: 0,
      previousSpentCents: 0,
      incomeCents: 0,
      uncategorised: { count: 0, spentCents: 0 },
      categories: [],
    });
    expect(overview.previousDailySpending).toHaveLength(31);
  });
});

function env() {
  return testEnv.DB;
}
