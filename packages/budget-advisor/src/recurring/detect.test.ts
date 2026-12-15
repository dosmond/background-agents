import { describe, expect, it } from "vitest";
import {
  addMonthsClamped,
  detectGroup,
  detectSeries,
  dueDates,
  missedCycles,
  overdueDate,
  priceChange,
  type Charge,
} from "./detect";

let sequence = 0;
function charge(date: string, amountCents: number, overrides: Partial<Charge> = {}): Charge {
  sequence += 1;
  return {
    id: `c${sequence}`,
    date,
    amountCents,
    groupKey: "merchant",
    name: "Merchant",
    accountId: "acc",
    categoryId: "entertainment",
    logoUrl: null,
    website: null,
    ...overrides,
  };
}

const THRESHOLDS = { fraction: 0.05, minCents: 100 };

describe("detectGroup", () => {
  it("finds a monthly subscription and when it is next due", () => {
    const [series, ...rest] = detectGroup("merchant", [
      charge("2026-09-15", 1599),
      charge("2026-10-15", 1599),
      charge("2026-11-14", 1599),
      charge("2026-12-15", 1599),
    ]);
    expect(rest).toEqual([]);
    expect(series).toMatchObject({
      cadence: "monthly",
      amountKind: "fixed",
      typicalAmountCents: 1599,
      monthlyAmountCents: 1599,
      firstChargeDate: "2026-09-15",
      lastChargeDate: "2026-12-15",
      nextExpectedDate: "2027-01-15",
    });
  });

  it("needs three charges in a row for a monthly one", () => {
    expect(detectGroup("m", [charge("2026-10-15", 999), charge("2026-11-15", 999)])).toEqual([]);
  });

  it.each([
    ["weekly", ["2026-11-03", "2026-11-10", "2026-11-17"], 500, "2026-11-24", 2167],
    ["biweekly", ["2026-10-02", "2026-10-16", "2026-10-30"], 2000, "2026-11-13", 4333],
    ["quarterly", ["2026-03-10", "2026-06-10", "2026-09-09"], 3000, "2026-12-10", 1000],
    ["yearly", ["2025-02-20", "2026-02-21"], 12000, "2027-02-21", 1000],
  ] as const)("finds a %s series", (cadence, dates, amount, next, monthly) => {
    const [series] = detectGroup(
      "m",
      dates.map((date) => charge(date, amount))
    );
    expect(series).toMatchObject({
      cadence,
      nextExpectedDate: next,
      monthlyAmountCents: monthly,
    });
  });

  it("splits one merchant's two subscriptions by amount", () => {
    const dates = ["2026-09-03", "2026-10-03", "2026-11-03", "2026-12-03"];
    const found = detectGroup("apple", [
      ...dates.map((date) => charge(date, 299)),
      ...dates.map((date) => charge(addMonthsClamped(date, 0, 20), 1099)),
    ]);
    expect(found.map((series) => series.typicalAmountCents).sort((a, b) => a - b)).toEqual([
      299, 1099,
    ]);
  });

  it("keeps a series going through a price change", () => {
    const [series, ...rest] = detectGroup("m", [
      charge("2026-08-15", 1599),
      charge("2026-09-15", 1599),
      charge("2026-10-15", 1599),
      charge("2026-11-15", 1799),
    ]);
    expect(rest).toEqual([]);
    expect(series!.charges).toHaveLength(4);
    expect(series!.lastChargeDate).toBe("2026-11-15");
    // The new price from its first charge, not after it outnumbers the old one.
    expect(series).toMatchObject({ amountKind: "fixed", typicalAmountCents: 1799 });
  });

  it("finds a bill whose amount varies, at a monthly cadence", () => {
    const [series] = detectGroup("power", [
      charge("2026-08-20", 9100),
      charge("2026-09-21", 14800),
      charge("2026-10-20", 7600),
      charge("2026-11-19", 11200),
    ]);
    expect(series).toMatchObject({ cadence: "monthly", amountKind: "variable" });
    expect(series!.typicalAmountCents).toBe(11200);
  });

  it("keeps a varying bill whole when some months' amounts happen to match", () => {
    // 9000 a quarter apart would look like a quarterly charge on its own.
    const detected = detectGroup("power", [
      charge("2026-01-20", 9000),
      charge("2026-02-20", 15500),
      charge("2026-03-20", 7400),
      charge("2026-04-20", 9010),
      charge("2026-05-20", 12100),
      charge("2026-06-20", 7350),
      charge("2026-07-20", 9020),
    ]);
    expect(detected).toHaveLength(1);
    expect(detected[0]).toMatchObject({ cadence: "monthly", amountKind: "variable" });
    expect(detected[0]!.charges).toHaveLength(7);
  });

  it("finds nothing in spending that comes and goes", () => {
    expect(
      detectGroup("grocer", [
        charge("2026-11-02", 4500),
        charge("2026-11-05", 8100),
        charge("2026-11-19", 6200),
        charge("2026-12-01", 12000),
      ])
    ).toEqual([]);
  });

  it("clamps a month-end subscription to short months and returns to the 31st", () => {
    const [series] = detectGroup("m", [
      charge("2026-12-31", 500),
      charge("2027-01-31", 500),
      charge("2027-02-28", 500),
    ]);
    expect(series!.nextExpectedDate).toBe("2027-03-31");
  });
});

describe("detectSeries", () => {
  it("looks at each merchant group on its own", () => {
    const dates = ["2026-09-01", "2026-10-01", "2026-11-01"];
    const found = detectSeries([
      ...dates.map((date) => charge(date, 1000, { groupKey: "a" })),
      ...dates.map((date) => charge(date, 2000, { groupKey: "b" })),
    ]);
    expect(found.map((series) => series.groupKey).sort()).toEqual(["a", "b"]);
  });
});

describe("addMonthsClamped", () => {
  it("clamps to the month's last day", () => {
    expect(addMonthsClamped("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonthsClamped("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonthsClamped("2027-02-28", 1, 31)).toBe("2027-03-31");
    expect(addMonthsClamped("2026-11-30", 2, 30)).toBe("2027-01-30");
  });
});

describe("missed charges", () => {
  it("counts none until the grace days pass, then one per cycle", () => {
    expect(missedCycles("monthly", "2026-12-01", "2026-12-06")).toBe(0);
    expect(missedCycles("monthly", "2026-12-01", "2026-12-07")).toBe(1);
    expect(missedCycles("monthly", "2026-12-01", "2027-01-06")).toBe(2);
    expect(missedCycles("weekly", "2026-12-01", "2026-12-04")).toBe(1);
    expect(missedCycles("yearly", "2026-12-01", "2026-12-16")).toBe(0);
  });

  it("dates a miss on the first overdue day", () => {
    expect(overdueDate("monthly", "2026-12-01")).toBe("2026-12-07");
  });
});

describe("priceChange", () => {
  const months = ["2026-07-15", "2026-08-15", "2026-09-15", "2026-10-15"];

  it("reports the charge where the price moved", () => {
    expect(
      priceChange(
        [...months.map((date) => charge(date, 1599)), charge("2026-11-15", 1799)],
        THRESHOLDS
      )
    ).toEqual({ previousCents: 1599, newCents: 1799, date: "2026-11-15" });
  });

  it("reports it once, not again at the next charge at the new price", () => {
    expect(
      priceChange(
        [
          ...months.map((date) => charge(date, 1599)),
          charge("2026-11-15", 1799),
          charge("2026-12-15", 1799),
        ],
        THRESHOLDS
      )
    ).toBeNull();
  });

  it("ignores changes within 5% or within a dollar", () => {
    const small = (amount: number, base: number) =>
      priceChange(
        [...months.map((date) => charge(date, base)), charge("2026-11-15", amount)],
        THRESHOLDS
      );
    expect(small(1649, 1599)).toBeNull();
    expect(small(380, 299)).toBeNull();
    expect(small(450, 299)).not.toBeNull();
    expect(small(10_400, 10_000)).toBeNull();
    expect(small(150, 100)).toBeNull();
  });
});

describe("dueDates", () => {
  it("lists every due date in the window", () => {
    expect(dueDates("weekly", "2026-12-16", "2026-12-15", "2027-01-05")).toEqual([
      "2026-12-16",
      "2026-12-23",
      "2026-12-30",
    ]);
    expect(dueDates("monthly", "2026-12-31", "2026-12-15", "2027-03-01")).toEqual([
      "2026-12-31",
      "2027-01-31",
      "2027-02-28",
    ]);
    expect(dueDates("yearly", "2027-06-01", "2026-12-15", "2027-01-14")).toEqual([]);
  });
});
