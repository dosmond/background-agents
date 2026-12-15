import type { ApiTransaction, ApiTransactionSummary } from "@open-inspect/budget-advisor/api-types";
import type { TransactionFilters } from "@/hooks/use-budget";
import { formatCents, formatDayMonth, formatMonthName } from "@/lib/budget-format";

// The Transactions page keeps its filters and the open transaction in the address, so a reload or
// a shared link shows the same thing.

export const DATE_PRESETS = ["month", "last-month", "3-months", "year", "all"] as const;
export type DatePreset = (typeof DATE_PRESETS)[number];

export interface TransactionView {
  q: string;
  accountId: string | null;
  categoryId: string | null;
  /** A preset, or `custom` when the address gives `from` or `to` (links from the Overview). */
  dates: DatePreset | "custom";
  from: string | null;
  to: string | null;
  uncategorised: boolean;
  /** The transaction shown beside the list (or instead of it, on phones). */
  open: string | null;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isoDate(value: string | null): string | null {
  return value && ISO_DATE.test(value) ? value : null;
}

export function parseTransactionView(params: URLSearchParams): TransactionView {
  const from = isoDate(params.get("from"));
  const to = isoDate(params.get("to"));
  const preset = DATE_PRESETS.find((candidate) => candidate === params.get("dates"));
  return {
    q: params.get("q") ?? "",
    accountId: params.get("account") || null,
    categoryId: params.get("category") || null,
    dates: from || to ? "custom" : (preset ?? "month"),
    from,
    to,
    uncategorised: params.get("uncategorised") === "true",
    open: params.get("open") || null,
  };
}

/** The address query for a view; defaults are left out. */
export function buildTransactionSearch(view: TransactionView): string {
  const params = new URLSearchParams();
  if (view.q) params.set("q", view.q);
  if (view.accountId) params.set("account", view.accountId);
  if (view.categoryId) params.set("category", view.categoryId);
  if (view.dates === "custom") {
    if (view.from) params.set("from", view.from);
    if (view.to) params.set("to", view.to);
  } else if (view.dates !== "month") {
    params.set("dates", view.dates);
  }
  if (view.uncategorised) params.set("uncategorised", "true");
  if (view.open) params.set("open", view.open);
  return params.toString();
}

function shiftMonth(month: string, months: number): string {
  const [year, monthNumber] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, monthNumber - 1 + months, 1)).toISOString().slice(0, 7);
}

function lastDayOf(month: string): string {
  const [year, monthNumber] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
}

/** The dates a preset covers, seen from `today`; open ends are null. */
export function presetRange(
  preset: DatePreset,
  today: string
): { from: string | null; to: string | null } {
  const month = today.slice(0, 7);
  switch (preset) {
    case "month":
      return { from: `${month}-01`, to: null };
    case "last-month": {
      const last = shiftMonth(month, -1);
      return { from: `${last}-01`, to: lastDayOf(last) };
    }
    case "3-months":
      return { from: `${shiftMonth(month, -2)}-01`, to: null };
    case "year":
      return { from: `${today.slice(0, 4)}-01-01`, to: null };
    case "all":
      return { from: null, to: null };
  }
}

export function presetLabel(preset: DatePreset, today: string): string {
  const month = today.slice(0, 7);
  switch (preset) {
    case "month":
      return formatMonthName(month);
    case "last-month":
      return formatMonthName(shiftMonth(month, -1));
    case "3-months":
      return "Last 3 months";
    case "year":
      return "This year";
    case "all":
      return "All time";
  }
}

/** The filters the API is asked for. */
export function viewFilters(view: TransactionView, today: string): TransactionFilters {
  const range =
    view.dates === "custom" ? { from: view.from, to: view.to } : presetRange(view.dates, today);
  return {
    q: view.q || undefined,
    accountId: view.accountId ?? undefined,
    categoryId: view.categoryId ?? undefined,
    from: range.from ?? undefined,
    to: range.to ?? undefined,
    uncategorised: view.uncategorised || undefined,
  };
}

/** "38 in December so far. $2,941.00 spent and $3,100.00 received." */
export function summarySentence(
  summary: ApiTransactionSummary,
  view: TransactionView,
  today: string
): string {
  const scope =
    view.dates === "custom"
      ? "in these dates"
      : view.dates === "month"
        ? `in ${presetLabel("month", today)} so far`
        : view.dates === "last-month"
          ? `in ${presetLabel("last-month", today)}`
          : view.dates === "3-months"
            ? "in the last 3 months"
            : view.dates === "year"
              ? "this year"
              : "in all";
  return `${summary.count} ${scope}. ${formatCents(summary.spentCents)} spent and ${formatCents(summary.receivedCents)} received.`;
}

export interface TransactionDay {
  date: string;
  /** What the day's transactions add up to, transfers left out. */
  totalCents: number;
  items: ApiTransaction[];
}

/** Consecutive transactions on the same date, in the order given (newest first). */
export function groupByDay(items: readonly ApiTransaction[]): TransactionDay[] {
  const days: TransactionDay[] = [];
  for (const item of items) {
    let day = days[days.length - 1];
    if (!day || day.date !== item.postedDate) {
      day = { date: item.postedDate, totalCents: 0, items: [] };
      days.push(day);
    }
    day.items.push(item);
    if (!item.isTransfer) day.totalCents += item.amountCents;
  }
  return days;
}

/** The merchant as the list shows it. */
export function transactionTitle(transaction: ApiTransaction): string {
  return transaction.merchantName ?? transaction.description;
}

/** A transaction still waiting for its owner to give it a category. */
export function isUncategorised(transaction: ApiTransaction): boolean {
  return !transaction.isTransfer && transaction.categorySource === "none";
}

/** The category as the list shows it: "Transfer", "No category", or its name. */
export function transactionCategory(transaction: ApiTransaction): string {
  if (transaction.isTransfer) return "Transfer";
  if (isUncategorised(transaction)) return "No category";
  return transaction.categoryName;
}

/** The custom range as the Dates control names it: "1 December to today". */
export function customRangeLabel(from: string | null, to: string | null): string {
  return `${from ? formatDayMonth(from) : "The start"} to ${to ? formatDayMonth(to) : "today"}`;
}
