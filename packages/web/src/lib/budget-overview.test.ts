import { describe, expect, it } from "vitest";
import type { ApiInstitution, MonthOverviewResponse } from "@open-inspect/budget-advisor/api-types";
import {
  attentionItems,
  categoryBars,
  dailyChart,
  monthComparison,
  netWorthChange,
  niceTicks,
  overviewNote,
} from "./budget-overview";

function month(overrides: Partial<MonthOverviewResponse> = {}): MonthOverviewResponse {
  return {
    month: "2026-12",
    previousMonth: "2026-11",
    throughDate: "2026-12-14",
    dailySpending: [100, 200],
    previousDailySpending: Array.from({ length: 30 }, (_, index) => (index + 1) * 100),
    spentCents: 294100,
    previousSpentCents: 261000,
    incomeCents: 310000,
    uncategorised: { count: 0, spentCents: 0 },
    categories: [],
    ...overrides,
  };
}

const category = (categoryName: string, spentCents: number, previousSpentCents: number) => ({
  categoryId: categoryName.toLowerCase(),
  categoryName,
  spentCents,
  previousSpentCents,
});

describe("overviewNote", () => {
  it("counts the days left, and names the last day", () => {
    expect(overviewNote("2026-12-14")).toBe("Monday 14 December · 17 days left in the month");
    expect(overviewNote("2026-12-30")).toBe("Wednesday 30 December · 1 day left in the month");
    expect(overviewNote("2026-12-31")).toBe("Thursday 31 December · the last day of the month");
  });
});

describe("monthComparison", () => {
  it("says how much more, and names the categories behind most of it", () => {
    const result = monthComparison(
      month({
        categories: [
          category("Groceries", 28900, 20100),
          category("Utilities", 6500, 0),
          category("Shopping", 8400, 2600),
          category("Dining and drinks", 14800, 13600),
          category("Housing", 185000, 185000),
        ],
      })
    );
    expect(result).toEqual({
      lead: "$331 more",
      rest: " than by this day in November. Groceries, utilities and shopping account for most of it.",
    });
  });

  it("says how much less, and where the drop is", () => {
    const result = monthComparison(
      month({
        spentCents: 100000,
        previousSpentCents: 150000,
        categories: [category("Travel", 0, 45000), category("Dining and drinks", 5000, 10000)],
      })
    );
    expect(result).toEqual({
      lead: "$500 less",
      rest: " than by this day in November. Most of the drop is in travel.",
    });
  });

  it("calls a difference under a dollar the same", () => {
    expect(monthComparison(month({ spentCents: 1050, previousSpentCents: 1000 }))).toEqual({
      lead: "About the same",
      rest: " as by this day in November.",
    });
  });

  it("names one category in the singular", () => {
    const result = monthComparison(month({ categories: [category("Groceries", 40000, 5000)] }));
    expect(result.rest).toBe(" than by this day in November. Groceries accounts for most of it.");
  });
});

describe("charts", () => {
  it("chooses round axis values", () => {
    expect(niceTicks(0, 451200, 3)).toEqual([0, 200000, 400000, 600000]);
    expect(niceTicks(4_561_200, 6_912_000)).toEqual([4_000_000, 5_000_000, 6_000_000, 7_000_000]);
    expect(niceTicks(500, 500)).toEqual([500]);
  });

  it("draws both months on one scale across the longer month", () => {
    const chart = dailyChart(month({ incomeCents: 0 }));
    expect(chart.incomeY).toBeNull();
    expect(chart.ticks).toEqual([3000, 2000, 1000, 0]);
    expect(chart.current.split(" ")).toHaveLength(2);
    expect(chart.previous.split(" ")).toHaveLength(30);
    expect(chart.days.map((day) => day.day)).toEqual([1, 8, 15, 22, 29]);
    expect(chart.currentEnd.x).toBeCloseTo(100 / 30);
  });

  it("puts this month's income on the same scale, making room for it", () => {
    const chart = dailyChart(month({ incomeCents: 4500 }));
    expect(chart.ticks).toEqual([6000, 4000, 2000, 0]);
    expect(chart.incomeY).toBe(25);
    expect(chart.previousEnd.y).toBe(50);
  });

  it("scales category bars to the largest figure and leaves out categories with nothing spent", () => {
    const bars = categoryBars(
      month({
        categories: [
          category("Housing", 185000, 185000),
          category("Groceries", 28900, 20100),
          category("Travel", 0, 5000),
        ],
      })
    );
    expect(bars.map((bar) => [bar.name, bar.now, bar.before, bar.differenceCents])).toEqual([
      ["Housing", 100, 100, 0],
      ["Groceries", 15.62, 10.86, 8800],
    ]);
  });
});

describe("netWorthChange", () => {
  const point = (date: string, netWorthCents: number) => ({
    date,
    netWorthCents,
    byType: { depository: 0, investment: 0, other: 0, credit: 0, loan: 0 },
  });

  it("compares with 30 days before, or says nothing without that much history", () => {
    expect(netWorthChange([point("2026-11-14", 6711000), point("2026-12-14", 6835000)])).toBe(
      "Up $1,240 in 30 days."
    );
    expect(netWorthChange([point("2026-11-14", 6835000), point("2026-12-14", 6711000)])).toBe(
      "Down $1,240 in 30 days."
    );
    expect(netWorthChange([point("2026-12-01", 1), point("2026-12-14", 2)])).toBeNull();
    expect(netWorthChange([])).toBeNull();
  });
});

describe("attentionItems", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  const institution = (overrides: Partial<ApiInstitution>): ApiInstitution => ({
    id: "demo-card",
    name: "Demo Card Co",
    status: "ok",
    lastSyncedAt: "2026-12-11T12:00:00Z",
    createdAt: "2025-06-01T00:00:00Z",
    isStale: false,
    accounts: [
      {
        id: "a",
        name: "Rewards Card",
        officialName: null,
        type: "credit",
        subtype: null,
        mask: "9012",
        currentBalanceCents: 0,
        availableBalanceCents: null,
        isHidden: false,
      },
    ],
    lastRun: null,
    ...overrides,
  });

  it("asks for a repair, a stalled sync and uncategorised transactions", () => {
    const items = attentionItems(
      [
        institution({ status: "needs_repair" }),
        institution({ id: "bank", name: "Demo Bank", isStale: true, accounts: [] }),
        institution({ id: "fine", name: "Fine Bank" }),
      ],
      month({ uncategorised: { count: 2, spentCents: 2400 } }),
      now
    );
    expect(items).toEqual([
      {
        key: "demo-card",
        title: "Demo Card Co needs you to sign in again",
        detail: "Rewards Card has had no new transactions since 3 days ago.",
        action: { label: "Repair", href: "/budget/accounts" },
      },
      {
        key: "bank",
        title: "Demo Bank is not syncing",
        detail: "It has had no new transactions since 3 days ago.",
        action: { label: "Check", href: "/budget/accounts" },
      },
      {
        key: "uncategorised",
        title: "2 transactions have no category",
        detail: "$24 is waiting to be sorted.",
        action: {
          label: "Review",
          href: "/budget/transactions?uncategorised=true",
        },
      },
    ]);
  });

  it("is empty when nothing needs the owner", () => {
    expect(attentionItems([institution({})], month(), now)).toEqual([]);
  });
});
