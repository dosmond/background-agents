/**
 * Budget's figures as the app shows them: money, dates, this month against the last, and what
 * needs the owner's attention. Kept in step with the web app's packages/web/src/lib/budget-*.ts.
 */

import type {
  BudgetInstitution,
  BudgetTransaction,
  MonthOverviewResponse,
  TransactionsResponse,
} from "./budget-types";

/** How many transactions one page of the list asks for. */
export const TRANSACTIONS_PAGE_LIMIT = 50;

/** How many of this month's transactions the overview shows. */
export const OVERVIEW_TRANSACTION_COUNT = 6;

// Money out takes a true minus sign, as on the web app.
const MINUS = "−";

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const wholeCurrency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

function withSign(cents: number, text: string): string {
  return cents < 0 ? `${MINUS}${text}` : text;
}

/** "$1,234.56", or "−$1,234.56". */
export function formatCents(cents: number): string {
  return withSign(cents, currency.format(Math.abs(cents) / 100));
}

/** Like `formatCents`, with a plus sign on money in: "+$600.00". */
export function formatSignedCents(cents: number): string {
  return cents > 0 ? `+${formatCents(cents)}` : formatCents(cents);
}

/** "$1,235": for totals, where cents are noise. */
export function formatWholeCents(cents: number): string {
  return withSign(cents, wholeCurrency.format(Math.round(Math.abs(cents) / 100)));
}

/** "+$88", "−$12" or "Same": a difference between two whole-dollar totals. */
export function formatDifference(cents: number): string {
  const rounded = Math.round(cents / 100) * 100;
  if (rounded === 0) return "Same";
  return rounded > 0 ? `+${formatWholeCents(rounded)}` : formatWholeCents(rounded);
}

/** "$1.3K", "$420": for chart axes. */
export function formatAxisCents(cents: number): string {
  const dollars = Math.round(cents / 100);
  if (Math.abs(dollars) < 1000) return withSign(cents, `$${Math.abs(dollars)}`);
  const thousands = Math.abs(dollars) / 1000;
  const text = Number.isInteger(thousands) ? `${thousands}` : thousands.toFixed(1);
  return withSign(cents, `$${text.replace(/\.0$/, "")}K`);
}

/** Today's date where the phone is, as YYYY-MM-DD. */
export function localIsoDate(now: Date): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/** "December" for "2026-12". */
export function monthName(month: string): string {
  return MONTH_NAMES[Number(month.slice(5, 7)) - 1] ?? month;
}

/** "14 Dec" for "2026-12-14". */
export function shortDate(isoDate: string): string {
  const name = MONTH_NAMES[Number(isoDate.slice(5, 7)) - 1];
  return name ? `${Number(isoDate.slice(8, 10))} ${name.slice(0, 3)}` : isoDate;
}

export function daysInMonth(month: string): number {
  const [year, monthNumber] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
}

/** Round axis values from `low` to at least `high`, about `intervals` steps apart. */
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

export interface MonthHeadline {
  /** "December so far". */
  label: string;
  spentCents: number;
  /** Spent this month less spent last month by the same day; positive is more. */
  differenceCents: number;
  /** "$88 more than November by the 14th", or "The same as November by the 14th". */
  comparison: string;
  /** Whether this month is ahead of the last, behind it, or level with it. */
  tone: "ahead" | "behind" | "level";
  incomeCents: number;
}

function ordinal(day: number): string {
  const tens = day % 100;
  if (tens >= 11 && tens <= 13) return `${day}th`;
  return `${day}${["th", "st", "nd", "rd"][day % 10] ?? "th"}`;
}

/** The overview's headline: this month so far against the last by the same day. */
export function monthHeadline(month: MonthOverviewResponse): MonthHeadline {
  const differenceCents = month.spentCents - month.previousSpentCents;
  const day = ordinal(Number(month.throughDate.slice(8, 10)));
  const previous = monthName(month.previousMonth);
  const rounded = Math.round(differenceCents / 100) * 100;
  const comparison =
    rounded === 0
      ? `The same as ${previous} by the ${day}`
      : `${formatWholeCents(Math.abs(rounded))} ${rounded > 0 ? "more" : "less"} than ${previous} by the ${day}`;
  return {
    label: `${monthName(month.month)} so far`,
    spentCents: month.spentCents,
    differenceCents,
    comparison,
    tone: rounded > 0 ? "ahead" : rounded < 0 ? "behind" : "level",
    incomeCents: month.incomeCents,
  };
}

/** A point on a chart, in a 0–100 box: x across, y down. */
export interface ChartPoint {
  x: number;
  y: number;
}

/** A day-of-month label under a chart, and where it goes across (0–100). */
export interface DayLabel {
  day: number;
  x: number;
}

export interface MonthChart {
  /** Points in a 0–100 box (x across, y down), for this month so far and the month before. */
  current: ChartPoint[];
  previous: ChartPoint[];
  /** How far down the line at this month's income goes, 0–100; null before any arrives. */
  incomeY: number | null;
  /** Axis values from the top down to 0. */
  ticks: number[];
  /** Day-of-month labels and where they go across, 0–100. */
  days: DayLabel[];
}

/** Labels for the 1st, 8th, 15th, 22nd and 29th of a month `length` days long. */
export function dayLabels(length: number): DayLabel[] {
  return [1, 8, 15, 22, 29]
    .filter((day) => day <= length)
    .map((day) => ({ day, x: ((day - 1) / Math.max(1, length - 1)) * 100 }));
}

/**
 * Running totals on one scale: x by day of month (0–100), y from `max` (0) down to nothing (100).
 * `offset` starts the line that many days in.
 */
export function chartPoints(values: readonly number[], length: number, max: number, offset = 0) {
  const span = Math.max(1, length - 1);
  return values.map((value, index) => ({
    x: ((index + offset) / span) * 100,
    y: max > 0 ? ((max - Math.max(0, value)) / max) * 100 : 100,
  }));
}

/** The overview's running-total lines and the income they are set against, on one scale. */
export function monthChart(month: MonthOverviewResponse): MonthChart {
  const length = Math.max(daysInMonth(month.month), month.previousDailySpending.length, 2);
  const top = Math.max(
    0,
    month.incomeCents,
    ...month.dailySpending,
    ...month.previousDailySpending
  );
  const ticks = niceTicks(0, top, 3).reverse();
  const max = ticks[0] ?? 0;
  return {
    current: chartPoints(month.dailySpending, length, max),
    previous: chartPoints(month.previousDailySpending, length, max),
    incomeY: month.incomeCents > 0 ? ((max - month.incomeCents) / max) * 100 : null,
    ticks,
    days: dayLabels(length),
  };
}

export interface AttentionItem {
  key: string;
  title: string;
  detail: string;
  tone: "warning" | "danger";
}

/** Connections that need the owner, then transactions waiting for a category. */
export function attentionItems(
  institutions: readonly BudgetInstitution[],
  month: Pick<MonthOverviewResponse, "uncategorised"> | null
): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const institution of institutions) {
    if (institution.status === "disconnected") continue;
    const detail = institution.lastSyncedAt
      ? `Last synced ${shortDate(institution.lastSyncedAt.slice(0, 10))}. Fix it on the web.`
      : "Not synced yet. Fix it on the web.";
    if (institution.status === "needs_repair") {
      items.push({
        key: institution.id,
        title: `${institution.name} needs you to sign in again`,
        detail,
        tone: "warning",
      });
    } else if (institution.status === "error" || institution.isStale) {
      items.push({
        key: institution.id,
        title: `${institution.name} is not syncing`,
        detail,
        tone: "danger",
      });
    }
  }
  const count = month?.uncategorised.count ?? 0;
  if (month && count > 0) {
    items.push({
      key: "uncategorised",
      title: `${count} ${count === 1 ? "transaction has" : "transactions have"} no category`,
      detail: `${formatWholeCents(month.uncategorised.spentCents)} is waiting to be sorted.`,
      tone: "warning",
    });
  }
  return items;
}

/** What a transaction row is called: the merchant, or the statement text without one. */
export function transactionTitle(transaction: BudgetTransaction): string {
  return transaction.merchantName?.trim() || transaction.description;
}

/** The letter a merchant without a logo is shown by: its name's first letter or digit. */
export function merchantInitial(name: string): string {
  const letter = name.trim().match(/[\p{L}\p{N}]/u)?.[0];
  return letter ? letter.toUpperCase() : "·";
}

export interface TransactionQuery {
  q?: string;
  from?: string;
  to?: string;
  cursor?: string | null;
  limit?: number;
}

/** `/budget/transactions?…`, with only the filters that are set. */
export function transactionsPath(query: TransactionQuery): string {
  const params = new URLSearchParams();
  const q = query.q?.trim();
  if (q) params.set("q", q);
  if (query.from) params.set("from", query.from);
  if (query.to) params.set("to", query.to);
  if (query.cursor) params.set("cursor", query.cursor);
  params.set("limit", String(query.limit ?? TRANSACTIONS_PAGE_LIMIT));
  return `/budget/transactions?${params.toString()}`;
}

/** The list after loading another page: earlier rows kept, the page's new ones added after. */
export function appendPage(
  current: TransactionsResponse,
  page: TransactionsResponse
): TransactionsResponse {
  const seen = new Set(current.items.map((item) => item.id));
  return {
    items: [...current.items, ...page.items.filter((item) => !seen.has(item.id))],
    nextCursor: page.nextCursor,
    summary: current.summary,
  };
}

export interface TransactionSection {
  title: string;
  data: BudgetTransaction[];
}

/** Transactions under a heading per day, newest first, as the server returns them. */
export function transactionSections(
  items: readonly BudgetTransaction[],
  today: string
): TransactionSection[] {
  const sections: TransactionSection[] = [];
  for (const item of items) {
    const title = item.postedDate === today ? "Today" : shortDate(item.postedDate);
    const last = sections[sections.length - 1];
    if (last && last.title === title) last.data.push(item);
    else sections.push({ title, data: [item] });
  }
  return sections;
}
