import { describe, expect, it } from "vitest";

import {
  appendPage,
  attentionItems,
  formatAxisCents,
  formatCents,
  formatDifference,
  formatSignedCents,
  formatWholeCents,
  monthChart,
  monthHeadline,
  niceTicks,
  shortDate,
  transactionSections,
  transactionsPath,
  merchantInitial,
  transactionTitle,
} from "./budget";
import type {
  BudgetInstitution,
  BudgetTransaction,
  MonthOverviewResponse,
  TransactionsResponse,
} from "./budget-types";

const MONTH: MonthOverviewResponse = {
  month: "2026-12",
  previousMonth: "2026-11",
  throughDate: "2026-12-14",
  dailySpending: [1_000, 5_000, 12_000],
  previousDailySpending: [2_000, 4_000, 6_000, 20_000],
  spentCents: 131_200,
  previousSpentCents: 122_400,
  incomeCents: 640_000,
  uncategorised: { count: 0, spentCents: 0 },
  categories: [],
};

function transaction(overrides: Partial<BudgetTransaction> = {}): BudgetTransaction {
  return {
    id: "t1",
    accountId: "a1",
    accountName: "Checking",
    postedDate: "2026-12-14",
    amountCents: -1_250,
    merchantName: "Corner Cafe",
    description: "CORNER CAFE 0042",
    logoUrl: null,
    isPending: false,
    categoryId: "c1",
    categoryName: "Eating out",
    categorySource: "plaid",
    categoryReason: null,
    isTransfer: false,
    ...overrides,
  };
}

function institution(overrides: Partial<BudgetInstitution> = {}): BudgetInstitution {
  return {
    id: "i1",
    name: "First Bank",
    status: "ok",
    lastSyncedAt: "2026-12-10T08:00:00.000Z",
    isStale: false,
    accounts: [{ id: "a1", name: "Checking" }],
    ...overrides,
  };
}

describe("money", () => {
  it("writes money out with a true minus sign", () => {
    expect(formatCents(-123_456)).toBe("−$1,234.56");
    expect(formatCents(600)).toBe("$6.00");
    expect(formatSignedCents(60_000)).toBe("+$600.00");
    expect(formatSignedCents(-1_250)).toBe("−$12.50");
    expect(formatWholeCents(123_456)).toBe("$1,235");
  });

  it("writes a difference in whole dollars, or Same", () => {
    expect(formatDifference(8_800)).toBe("+$88");
    expect(formatDifference(-1_200)).toBe("−$12");
    expect(formatDifference(40)).toBe("Same");
  });

  it("writes axis values short", () => {
    expect(formatAxisCents(0)).toBe("$0");
    expect(formatAxisCents(42_000)).toBe("$420");
    expect(formatAxisCents(150_000)).toBe("$1.5K");
    expect(formatAxisCents(200_000)).toBe("$2K");
  });

  it("writes a short date", () => {
    expect(shortDate("2026-12-04")).toBe("4 Dec");
  });
});

describe("monthHeadline", () => {
  it("compares the month so far with the last by the same day", () => {
    expect(monthHeadline(MONTH)).toEqual({
      label: "December so far",
      spentCents: 131_200,
      differenceCents: 8_800,
      comparison: "$88 more than November by the 14th",
      tone: "ahead",
      incomeCents: 640_000,
    });
  });

  it("says less, or the same, in words", () => {
    expect(monthHeadline({ ...MONTH, spentCents: 100_000 }).comparison).toBe(
      "$224 less than November by the 14th"
    );
    expect(
      monthHeadline({ ...MONTH, spentCents: 122_420, throughDate: "2026-12-02" })
    ).toMatchObject({ comparison: "The same as November by the 2nd", tone: "level" });
    expect(monthHeadline({ ...MONTH, throughDate: "2026-12-11" }).comparison).toContain("11th");
  });
});

describe("niceTicks and monthChart", () => {
  it("rounds the axis up past the highest value", () => {
    expect(niceTicks(0, 20_000, 3)).toEqual([0, 10_000, 20_000]);
    expect(niceTicks(0, 0)).toEqual([0]);
  });

  it("puts both months on one scale, x by day of month", () => {
    const chart = monthChart({ ...MONTH, incomeCents: 0 });
    expect(chart.incomeY).toBeNull();
    expect(chart.ticks).toEqual([20_000, 10_000, 0]);
    // December has 31 days: day 3 sits 2/30 of the way across.
    expect(chart.current[2]).toEqual({ x: (2 / 30) * 100, y: 40 });
    expect(chart.previous[3]).toEqual({ x: (3 / 30) * 100, y: 0 });
    expect(chart.current[0]!.x).toBe(0);
  });

  it("puts this month's income on the same scale, making room for it", () => {
    const chart = monthChart({ ...MONTH, incomeCents: 45_000 });
    expect(chart.ticks).toEqual([60_000, 40_000, 20_000, 0]);
    expect(chart.incomeY).toBe(25);
  });
});

describe("attentionItems", () => {
  it("lists connections that need the owner, then uncategorised transactions", () => {
    const items = attentionItems(
      [
        institution(),
        institution({ id: "i2", name: "Card Co", status: "needs_repair" }),
        institution({ id: "i3", name: "Old Bank", isStale: true }),
        institution({ id: "i4", name: "Gone Bank", status: "disconnected" }),
      ],
      { uncategorised: { count: 3, spentCents: 4_200 } }
    );
    expect(items.map((item) => [item.key, item.title, item.tone])).toEqual([
      ["i2", "Card Co needs you to sign in again", "warning"],
      ["i3", "Old Bank is not syncing", "danger"],
      ["uncategorised", "3 transactions have no category", "warning"],
    ]);
    expect(items[0]!.detail).toBe("Last synced 10 Dec. Fix it on the web.");
    expect(items[2]!.detail).toBe("$42 is waiting to be sorted.");
  });

  it("is empty when all is well", () => {
    expect(attentionItems([institution()], MONTH)).toEqual([]);
    expect(attentionItems([], null)).toEqual([]);
  });
});

describe("transactions", () => {
  it("names a transaction by its merchant, or its statement text", () => {
    expect(transactionTitle(transaction())).toBe("Corner Cafe");
    expect(transactionTitle(transaction({ merchantName: null }))).toBe("CORNER CAFE 0042");
  });

  it("shows a merchant without a logo by its first letter or digit", () => {
    expect(merchantInitial("  corner cafe")).toBe("C");
    expect(merchantInitial("#7-Eleven")).toBe("7");
    expect(merchantInitial("***")).toBe("·");
  });

  it("builds the list's path from the filters that are set", () => {
    expect(transactionsPath({})).toBe("/budget/transactions?limit=50");
    expect(transactionsPath({ q: "  cafe ", cursor: "abc" })).toBe(
      "/budget/transactions?q=cafe&cursor=abc&limit=50"
    );
    expect(transactionsPath({ from: "2026-12-01", to: "2026-12-14", limit: 6 })).toBe(
      "/budget/transactions?from=2026-12-01&to=2026-12-14&limit=6"
    );
  });

  it("adds a page after the rows already shown, once each, keeping the totals", () => {
    const first: TransactionsResponse = {
      items: [transaction({ id: "a" }), transaction({ id: "b" })],
      nextCursor: "c1",
      summary: { count: 3, spentCents: 3_750, receivedCents: 0 },
    };
    const next = appendPage(first, {
      items: [transaction({ id: "b" }), transaction({ id: "c" })],
      nextCursor: null,
      summary: null,
    });
    expect(next.items.map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(next.nextCursor).toBeNull();
    expect(next.summary).toEqual(first.summary);
  });

  it("groups transactions under their day, today by name", () => {
    const sections = transactionSections(
      [
        transaction({ id: "a" }),
        transaction({ id: "b", postedDate: "2026-12-12" }),
        transaction({ id: "c", postedDate: "2026-12-12" }),
      ],
      "2026-12-14"
    );
    expect(sections.map((section) => [section.title, section.data.length])).toEqual([
      ["Today", 1],
      ["12 Dec", 2],
    ]);
  });
});
