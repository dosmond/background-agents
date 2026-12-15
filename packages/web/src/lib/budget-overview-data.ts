import type { ApiMonthlyCashflow, ApiNetWorthPoint } from "@open-inspect/budget-advisor/api-types";

// Ported from the standalone Budget app's overview helpers.

/** How much history the Overview loads. Every period it offers is cut from this. */
export const OVERVIEW_HISTORY_MONTHS = 24;
export const PERIOD_MONTHS = [3, 6, 12, OVERVIEW_HISTORY_MONTHS] as const;
export type PeriodMonths = (typeof PERIOD_MONTHS)[number];
export const DEFAULT_PERIOD_MONTHS: PeriodMonths = 12;

/** The last `count` months up to and including the month of `today`, oldest first. */
export function recentMonths(today: string, count: number): string[] {
  const year = Number(today.slice(0, 4));
  const monthIndex = Number(today.slice(5, 7)) - 1;
  const months: string[] = [];
  for (let back = count - 1; back >= 0; back--) {
    const total = year * 12 + monthIndex - back;
    months.push(`${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`);
  }
  return months;
}

/** One row per month, with zeros for months that had no activity. */
export function cashflowByMonth(
  cashflow: readonly ApiMonthlyCashflow[],
  months: readonly string[]
): ApiMonthlyCashflow[] {
  const byMonth = new Map(cashflow.map((row) => [row.month, row]));
  return months.map((month) => byMonth.get(month) ?? { month, incomeCents: 0, spendingCents: 0 });
}

/** The points that fall in the given months. */
export function netWorthInMonths(
  points: readonly ApiNetWorthPoint[],
  months: readonly string[]
): ApiNetWorthPoint[] {
  const first = months[0];
  return first ? points.filter((point) => point.date >= `${first}-01`) : [];
}

/** The last point of each month, for the table view. */
export function monthEnds(points: readonly ApiNetWorthPoint[]): ApiNetWorthPoint[] {
  const byMonth = new Map<string, ApiNetWorthPoint>();
  for (const point of points) byMonth.set(point.date.slice(0, 7), point);
  return [...byMonth.values()];
}
