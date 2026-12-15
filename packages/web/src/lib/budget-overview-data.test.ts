import { describe, expect, it } from "vitest";
import { cashflowByMonth, monthEnds, netWorthInMonths, recentMonths } from "./budget-overview-data";

const point = (date: string, netWorthCents: number) => ({
  date,
  netWorthCents,
  byType: { depository: netWorthCents, investment: 0, other: 0, credit: 0, loan: 0 },
});

describe("recentMonths", () => {
  it("counts back across a year boundary, oldest first", () => {
    expect(recentMonths("2026-02-14", 4)).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
  });

  it("returns just this month for a count of one", () => {
    expect(recentMonths("2026-02-14", 1)).toEqual(["2026-02"]);
  });
});

describe("cashflowByMonth", () => {
  it("returns a row for every month", () => {
    const rows = cashflowByMonth(
      [{ month: "2026-02", incomeCents: 10, spendingCents: 4 }],
      ["2026-01", "2026-02"]
    );
    expect(rows).toEqual([
      { month: "2026-01", incomeCents: 0, spendingCents: 0 },
      { month: "2026-02", incomeCents: 10, spendingCents: 4 },
    ]);
  });
});

describe("net worth helpers", () => {
  const points = [point("2026-01-30", 1), point("2026-01-31", 2), point("2026-02-01", 3)];

  it("keeps the points in the months asked for", () => {
    expect(netWorthInMonths(points, ["2026-02"]).map((p) => p.date)).toEqual(["2026-02-01"]);
    expect(netWorthInMonths(points, [])).toEqual([]);
  });

  it("takes the last point of each month", () => {
    expect(monthEnds(points).map((p) => p.date)).toEqual(["2026-01-31", "2026-02-01"]);
  });
});
