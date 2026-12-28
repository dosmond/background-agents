import type {
  ApiInstitution,
  ApiNetWorthPoint,
  MonthOverviewResponse,
} from "@open-inspect/budget-advisor/api-types";
import {
  formatLongDate,
  formatMonthName,
  formatRelative,
  formatWholeCents,
} from "@/lib/budget-format";

// What the Overview says and draws, worked out from the API's figures. Pure, so it is tested here.

export function daysInMonth(month: string): number {
  const [year, monthNumber] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
}

/** "Monday 14 December · 17 days left in the month". */
export function overviewNote(today: string): string {
  const left = daysInMonth(today.slice(0, 7)) - Number(today.slice(8, 10));
  const rest =
    left === 0
      ? "the last day of the month"
      : `${left} ${left === 1 ? "day" : "days"} left in the month`;
  return `${formatLongDate(today)} · ${rest}`;
}

function lowerFirst(name: string): string {
  return name.charAt(0).toLowerCase() + name.slice(1);
}

function listOf(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export interface MonthComparison {
  /** The emphasised start: "$331 more", "$120 less" or "About the same". */
  lead: string;
  /** The rest of the sentence, starting with a space. */
  rest: string;
}

/**
 * How this month so far compares with last month by the same day, and which categories made the
 * difference: the fewest (at most three) that together make up three quarters of it.
 */
export function monthComparison(month: MonthOverviewResponse): MonthComparison {
  const previousName = formatMonthName(month.previousMonth);
  const difference = month.spentCents - month.previousSpentCents;
  if (Math.abs(difference) < 100) {
    return { lead: "About the same", rest: ` as by this day in ${previousName}.` };
  }
  const more = difference > 0;
  const changes = month.categories
    .map((category) => ({
      name: category.categoryName,
      change: (category.spentCents - category.previousSpentCents) * (more ? 1 : -1),
    }))
    .filter((category) => category.change > 0)
    .sort((a, b) => b.change - a.change);
  const total = changes.reduce((sum, category) => sum + category.change, 0);
  const drivers: string[] = [];
  let covered = 0;
  for (const category of changes) {
    if (drivers.length === 3 || covered >= total * 0.75) break;
    drivers.push(lowerFirst(category.name));
    covered += category.change;
  }
  const named = listOf(drivers);
  const capitalised = named.charAt(0).toUpperCase() + named.slice(1);
  const why =
    drivers.length === 0
      ? ""
      : more
        ? ` ${capitalised} ${drivers.length === 1 ? "accounts" : "account"} for most of it.`
        : ` Most of the drop is in ${named}.`;
  return {
    lead: `${formatWholeCents(Math.abs(difference))} ${more ? "more" : "less"}`,
    rest: ` than by this day in ${previousName}.${why}`,
  };
}

/**
 * Round axis values from 0 (or below, for a negative low) to at least `high`, in about
 * `intervals` steps of 1, 2, 2.5 or 5 times a power of ten.
 */
export function niceTicks(low: number, high: number, intervals = 4): number[] {
  if (!(high > low)) return [low];
  const rough = (high - low) / intervals;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 2.5, 5, 10].find((factor) => factor * magnitude >= rough) ?? 10) * magnitude;
  const ticks: number[] = [];
  for (let tick = Math.floor(low / step) * step; tick < high + step; tick += step) {
    ticks.push(Math.round(tick));
    if (tick >= high) break;
  }
  return ticks;
}

/** Where a value sits on an axis from `min` (100%) up to `max` (0%), as a CSS percentage. */
export function fromTop(value: number, min: number, max: number): number {
  return max === min ? 100 : ((max - value) / (max - min)) * 100;
}

export interface DailyChart {
  /** Polyline points in a 0–100 box, for this month so far and the month before. */
  current: string;
  previous: string;
  /** The axis, from the top value down to 0. */
  ticks: number[];
  /** Where the last point of each line is, in percent of the box. */
  currentEnd: { x: number; y: number };
  previousEnd: { y: number };
  /** How far down the line at this month's income goes, in percent; null before any arrives. */
  incomeY: number | null;
  /** Day-of-month labels and where they go across. */
  days: Array<{ day: number; x: number }>;
}

/** The running-total lines of the month chart and the income they are set against, on one scale. */
export function dailyChart(month: MonthOverviewResponse): DailyChart {
  const length = Math.max(daysInMonth(month.month), month.previousDailySpending.length);
  const top = Math.max(
    0,
    month.incomeCents,
    ...month.dailySpending,
    ...month.previousDailySpending
  );
  const ticks = niceTicks(0, top, 3).reverse();
  const max = ticks[0] ?? 0;
  const x = (index: number) => (index / (length - 1)) * 100;
  const y = (value: number) => fromTop(Math.max(0, value), 0, max);
  const points = (values: number[]) =>
    values.map((value, index) => `${x(index).toFixed(2)},${y(value).toFixed(2)}`).join(" ");
  const last = month.dailySpending.length - 1;
  return {
    current: points(month.dailySpending),
    previous: points(month.previousDailySpending),
    ticks,
    currentEnd: { x: x(last), y: y(month.dailySpending[last] ?? 0) },
    previousEnd: { y: y(month.previousDailySpending.at(-1) ?? 0) },
    incomeY: month.incomeCents > 0 ? y(month.incomeCents) : null,
    days: [1, 8, 15, 22, 29].filter((day) => day <= length).map((day) => ({ day, x: x(day - 1) })),
  };
}

export interface CategoryBar {
  id: string;
  name: string;
  spentCents: number;
  differenceCents: number;
  /** Bar length and the last-month marker, as percentages of the largest figure on screen. */
  now: number;
  before: number;
}

/** The category rows, scaled so the largest figure this month or last fills the width. */
export function categoryBars(month: MonthOverviewResponse): CategoryBar[] {
  const max = Math.max(
    1,
    ...month.categories.flatMap((category) => [category.spentCents, category.previousSpentCents])
  );
  const share = (cents: number) => Math.round((Math.max(0, cents) / max) * 10000) / 100;
  return month.categories
    .filter((category) => category.spentCents > 0)
    .map((category) => ({
      id: category.categoryId,
      name: category.categoryName,
      spentCents: category.spentCents,
      differenceCents: category.spentCents - category.previousSpentCents,
      now: share(category.spentCents),
      before: share(category.previousSpentCents),
    }));
}

/** "Up $1,240 in 30 days." from the point 30 days before the last, or null without one. */
export function netWorthChange(points: readonly ApiNetWorthPoint[]): string | null {
  const last = points.at(-1);
  if (!last) return null;
  const since = new Date(`${last.date}T00:00:00Z`);
  since.setUTCDate(since.getUTCDate() - 30);
  const start = since.toISOString().slice(0, 10);
  const earlier = [...points].reverse().find((point) => point.date <= start);
  if (!earlier) return null;
  const change = last.netWorthCents - earlier.netWorthCents;
  if (Math.abs(change) < 100) return "About the same as 30 days ago.";
  return `${change > 0 ? "Up" : "Down"} ${formatWholeCents(Math.abs(change))} in 30 days.`;
}

export interface AttentionItem {
  key: string;
  title: string;
  detail: string;
  action: { label: string; href: string };
}

/** Connections that need the owner, then transactions still to sort. */
export function attentionItems(
  institutions: readonly ApiInstitution[],
  month: MonthOverviewResponse,
  now: Date
): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const institution of institutions) {
    const accounts = listOf(institution.accounts.map((account) => account.name));
    const since = institution.lastSyncedAt
      ? `has had no new transactions since ${formatRelative(institution.lastSyncedAt, now)}`
      : "has not synced yet";
    const detail = accounts ? `${accounts} ${since}.` : `It ${since}.`;
    if (institution.status === "needs_repair") {
      items.push({
        key: institution.id,
        title: `${institution.name} needs you to sign in again`,
        detail,
        action: { label: "Repair", href: "/budget/accounts" },
      });
    } else if (institution.status === "error" || institution.isStale) {
      items.push({
        key: institution.id,
        title: `${institution.name} is not syncing`,
        detail,
        action: { label: "Check", href: "/budget/accounts" },
      });
    }
  }
  const { count, spentCents } = month.uncategorised;
  if (count > 0) {
    items.push({
      key: "uncategorised",
      title: `${count} ${count === 1 ? "transaction has" : "transactions have"} no category`,
      detail: `${formatWholeCents(spentCents)} is waiting to be sorted.`,
      action: {
        label: "Review",
        href: "/budget/transactions?uncategorised=true",
      },
    });
  }
  return items;
}
