import { describe, expect, it } from "vitest";
import type { ApiTransaction } from "@open-inspect/budget-advisor/api-types";
import {
  buildTransactionSearch,
  groupByDay,
  parseTransactionView,
  presetRange,
  summarySentence,
  transactionCategory,
  viewFilters,
} from "./budget-transactions";

const TODAY = "2026-12-14";

function transaction(overrides: Partial<ApiTransaction>): ApiTransaction {
  return {
    id: "tx",
    accountId: "acc-card",
    accountName: "Rewards Card",
    postedDate: TODAY,
    amountCents: -1000,
    merchantName: "Green Grocer",
    description: "GREEN GROCER 4821",
    logoUrl: null,
    website: null,
    isPending: false,
    categoryId: "cat-groceries",
    categoryName: "Groceries",
    categorySource: "plaid",
    categoryReason: null,
    isTransfer: false,
    notes: null,
    ...overrides,
  };
}

describe("the transaction view in the address", () => {
  it("reads the defaults from an empty address and writes nothing back", () => {
    const view = parseTransactionView(new URLSearchParams());
    expect(view).toEqual({
      q: "",
      accountId: null,
      categoryId: null,
      dates: "month",
      from: null,
      to: null,
      uncategorised: false,
      open: null,
    });
    expect(buildTransactionSearch(view)).toBe("");
  });

  it("survives a round trip", () => {
    const search = "q=coffee&account=acc-1&category=cat-2&dates=year&uncategorised=true&open=tx-9";
    expect(buildTransactionSearch(parseTransactionView(new URLSearchParams(search)))).toBe(search);
  });

  it("treats explicit dates as a custom range and ignores malformed ones", () => {
    const custom = parseTransactionView(new URLSearchParams("from=2026-12-01&dates=year"));
    expect(custom).toMatchObject({ dates: "custom", from: "2026-12-01", to: null });
    expect(buildTransactionSearch(custom)).toBe("from=2026-12-01");
    expect(parseTransactionView(new URLSearchParams("from=yesterday&dates=soon")).dates).toBe(
      "month"
    );
  });
});

describe("presetRange", () => {
  it("covers each preset from today", () => {
    expect(presetRange("month", TODAY)).toEqual({ from: "2026-12-01", to: null });
    expect(presetRange("last-month", TODAY)).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(presetRange("last-month", "2026-01-05")).toEqual({
      from: "2025-12-01",
      to: "2025-12-31",
    });
    expect(presetRange("3-months", TODAY)).toEqual({ from: "2026-10-01", to: null });
    expect(presetRange("year", TODAY)).toEqual({ from: "2026-01-01", to: null });
    expect(presetRange("all", TODAY)).toEqual({ from: null, to: null });
  });
});

describe("viewFilters", () => {
  it("asks the API for exactly what the view shows", () => {
    const view = parseTransactionView(
      new URLSearchParams("q=coffee&account=acc-1&dates=last-month&uncategorised=true&open=tx-1")
    );
    expect(viewFilters(view, TODAY)).toEqual({
      q: "coffee",
      accountId: "acc-1",
      categoryId: undefined,
      from: "2026-11-01",
      to: "2026-11-30",
      uncategorised: true,
    });
  });
});

describe("groupByDay", () => {
  it("groups consecutive dates and leaves transfers out of each day's total", () => {
    const days = groupByDay([
      transaction({ id: "a", amountCents: -1840 }),
      transaction({ id: "b", amountCents: -447 }),
      transaction({ id: "c", postedDate: "2026-12-11", amountCents: -60000, isTransfer: true }),
      transaction({ id: "d", postedDate: "2026-12-11", amountCents: 60000, isTransfer: true }),
      transaction({ id: "e", postedDate: "2026-12-11", amountCents: -6500 }),
    ]);
    expect(days.map((day) => [day.date, day.totalCents, day.items.length])).toEqual([
      [TODAY, -2287, 2],
      ["2026-12-11", -6500, 3],
    ]);
  });
});

describe("summarySentence", () => {
  const summary = { count: 38, spentCents: 294100, receivedCents: 310000 };

  it("names the period the list covers", () => {
    const view = parseTransactionView(new URLSearchParams());
    expect(summarySentence(summary, view, TODAY)).toBe(
      "38 in December so far. $2,941.00 spent and $3,100.00 received."
    );
    expect(
      summarySentence(summary, { ...view, dates: "last-month" }, TODAY).startsWith(
        "38 in November."
      )
    ).toBe(true);
  });
});

describe("transactionCategory", () => {
  it("names transfers and uncategorised transactions plainly", () => {
    expect(transactionCategory(transaction({}))).toBe("Groceries");
    expect(transactionCategory(transaction({ isTransfer: true }))).toBe("Transfer");
    expect(
      transactionCategory(transaction({ categorySource: "none", categoryName: "Uncategorised" }))
    ).toBe("No category");
  });
});
