import type { AccountType } from "@open-inspect/budget-advisor/api-types";

// Money is integer cents. Amounts out are negative and take a true minus sign, as on the boards.
const MINUS = "−";

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const wholeCurrency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});
const compactCurrency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 1,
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
  return withSign(cents, wholeCurrency.format(Math.abs(cents) / 100));
}

/** "+$88", "−$12" or "Same": a difference between two whole-dollar totals. */
export function formatDifference(cents: number): string {
  const rounded = Math.round(cents / 100) * 100;
  if (rounded === 0) return "Same";
  return rounded > 0 ? `+${formatWholeCents(rounded)}` : formatWholeCents(rounded);
}

/** "$12.9K": for chart axes. */
export function formatCompactCents(cents: number): string {
  return withSign(cents, compactCurrency.format(Math.abs(cents) / 100));
}

function utcDate(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00Z`);
}

const dayMonth = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});
const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" });
const monthName = new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" });
const shortMonth = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" });
const monthYear = new Intl.DateTimeFormat("en-GB", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** "13 December". */
export function formatDayMonth(isoDate: string): string {
  return dayMonth.format(utcDate(isoDate));
}

/** "Monday 14 December". */
export function formatLongDate(isoDate: string): string {
  return `${weekday.format(utcDate(isoDate))} ${formatDayMonth(isoDate)}`;
}

/** "December" for "2026-12". */
export function formatMonthName(month: string): string {
  return monthName.format(utcDate(`${month}-01`));
}

/** "Dec"; January carries its year ("Jan 2026") so a chart shows where the year turns. */
export function formatMonthTick(month: string): string {
  const date = utcDate(`${month}-01`);
  return month.endsWith("-01") ? monthYear.format(date) : shortMonth.format(date);
}

export interface DayHeading {
  /** "Today", "Yesterday", a weekday within the last week, or the full date. */
  label: string;
  /** The date beside the label, or null when the label already is the date. */
  detail: string | null;
}

/** How the transaction list names a day, seen from `today`. */
export function dayHeading(isoDate: string, today: string): DayHeading {
  const days = Math.round((utcDate(today).getTime() - utcDate(isoDate).getTime()) / 86_400_000);
  if (days === 0) return { label: "Today", detail: formatLongDate(isoDate) };
  if (days === 1) return { label: "Yesterday", detail: formatLongDate(isoDate) };
  if (days > 1 && days < 7) {
    return { label: weekday.format(utcDate(isoDate)), detail: formatDayMonth(isoDate) };
  }
  return { label: formatLongDate(isoDate), detail: null };
}

/** "Today", "Yesterday" or "12 December": a short date inside a sentence. */
export function shortDay(isoDate: string, today: string): string {
  const { label, detail } = dayHeading(isoDate, today);
  return detail === null || label === "Today" || label === "Yesterday"
    ? label
    : formatDayMonth(isoDate);
}

/** Today's date where the viewer is, as "YYYY-MM-DD". */
export function localIsoDate(now: Date): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** "just now", "5 minutes ago", "3 days ago". */
export function formatRelative(isoTimestamp: string, now: Date): string {
  const elapsedMs = Math.max(0, now.getTime() - Date.parse(isoTimestamp));
  if (elapsedMs < MINUTE_MS) return "just now";
  const [count, unit] =
    elapsedMs < HOUR_MS
      ? [Math.floor(elapsedMs / MINUTE_MS), "minute"]
      : elapsedMs < DAY_MS
        ? [Math.floor(elapsedMs / HOUR_MS), "hour"]
        : [Math.floor(elapsedMs / DAY_MS), "day"];
  return `${count} ${unit}${count === 1 ? "" : "s"} ago`;
}

/** What the accounts of each type are called together, in totals. */
export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  depository: "Cash",
  investment: "Investments",
  other: "Other assets",
  credit: "Credit cards",
  loan: "Loans",
};
