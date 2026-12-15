/**
 * Budget's recurring payments as the app shows them: what an alert says, how a series' amount and
 * cadence read, the list grouped by kind, and what the owner can say about a series. Amounts are
 * positive cents: money out.
 */

import { formatCents, shortDate } from "./budget";
import type {
  RecurringAlert,
  RecurringCadence,
  RecurringCharge,
  RecurringDue,
  RecurringKind,
  RecurringSeries,
  RecurringSeriesPatch,
} from "./budget-types";

/** How many upcoming charges the overview's card lists. */
export const OVERVIEW_UPCOMING_COUNT = 3;

/** How many of a series' charges its bar chart shows, the newest. */
export const CHARGE_BAR_COUNT = 12;

export const RECURRING_KINDS: readonly RecurringKind[] = ["subscription", "bill", "loan", "other"];

/** "Subscription", as a series' kind reads on its own. */
export const KIND_LABELS: Record<RecurringKind, string> = {
  subscription: "Subscription",
  bill: "Bill",
  loan: "Loan",
  other: "Other",
};

/** "Subscriptions", as a heading over the series of a kind. */
const KIND_HEADINGS: Record<RecurringKind, string> = {
  subscription: "Subscriptions",
  bill: "Bills",
  loan: "Loans",
  other: "Other",
};

const CADENCE_LABELS: Record<RecurringCadence, string> = {
  weekly: "Weekly",
  biweekly: "Every 2 weeks",
  monthly: "Monthly",
  quarterly: "Every 3 months",
  yearly: "Yearly",
};

export function cadenceLabel(cadence: RecurringCadence): string {
  return CADENCE_LABELS[cadence];
}

/** "$15.99", or "about $84.20" for a bill whose amount changes from charge to charge. */
export function recurringAmount(
  series: Pick<RecurringSeries, "amountKind" | "typicalAmountCents">
) {
  const amount = formatCents(series.typicalAmountCents);
  return series.amountKind === "variable" ? `about ${amount}` : amount;
}

/** What an alert says, in a line: "Streamflix went up: $15.99 → $17.99". */
export function alertText(alert: RecurringAlert): string {
  switch (alert.kind) {
    case "price_change": {
      const before = alert.previousAmountCents;
      const after = alert.newAmountCents;
      if (before === null || after === null) return `${alert.seriesName} changed its price`;
      const direction = after > before ? "went up" : "went down";
      return `${alert.seriesName} ${direction}: ${formatCents(before)} → ${formatCents(after)}`;
    }
    case "missed_charge":
      return `${alert.seriesName} didn't charge on ${shortDate(alert.expectedDate ?? alert.date)}`;
    case "new_subscription":
      return `New subscription: ${alert.seriesName}`;
  }
}

/** The line under an alert: what the owner might do about it. */
export function alertDetail(alert: RecurringAlert): string {
  switch (alert.kind) {
    case "price_change":
      return `From the charge on ${shortDate(alert.date)}.`;
    case "missed_charge":
      return "If you cancelled it, say so and Budget stops expecting it.";
    case "new_subscription":
      return `First charged ${shortDate(alert.date)}.`;
  }
}

/** Days from `from` to `to`, both YYYY-MM-DD. */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

/** How long before or after today a date needs its year to read right. */
const DATE_WITH_YEAR_AFTER_DAYS = 183;

/** "14 Dec", or "25 Nov 2027" for a date half a year or more away in another year. */
export function dateLabel(date: string, today: string): string {
  const far =
    date.slice(0, 4) !== today.slice(0, 4) &&
    Math.abs(daysBetween(today, date)) >= DATE_WITH_YEAR_AFTER_DAYS;
  return far ? `${shortDate(date)} ${date.slice(0, 4)}` : shortDate(date);
}

/** "Today", "Tomorrow", "In 5 days", or "14 Dec" from a week out. */
export function dueLabel(date: string, today: string): string {
  const days = daysBetween(today, date);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days > 1 && days < 7) return `In ${days} days`;
  return dateLabel(date, today);
}

/**
 * An upcoming charge's amount, hedged like its series' when that one varies. The upcoming list
 * does not say whether an amount varies, so it is looked up among the series.
 */
export function upcomingAmount(
  due: Pick<RecurringDue, "seriesId" | "amountCents">,
  series: readonly Pick<RecurringSeries, "id" | "amountKind">[]
): string {
  const amountKind = series.find((item) => item.id === due.seriesId)?.amountKind ?? "fixed";
  return recurringAmount({ amountKind, typicalAmountCents: due.amountCents });
}

export interface KindGroup {
  kind: RecurringKind;
  title: string;
  items: RecurringSeries[];
}

/** Series under a heading per kind, in the order subscriptions, bills, loans, other; empty kinds left out. */
export function groupByKind(series: readonly RecurringSeries[]): KindGroup[] {
  return RECURRING_KINDS.map((kind) => ({
    kind,
    title: KIND_HEADINGS[kind],
    items: series.filter((item) => item.kind === kind),
  })).filter((group) => group.items.length > 0);
}

/**
 * A series row's second line: "Monthly · next 3 Jan", the charge that is late, or for one that may
 * have stopped, its last charge and how many it missed.
 */
export function seriesDetail(series: RecurringSeries, today: string): string {
  const cadence = cadenceLabel(series.cadence);
  const last = dateLabel(series.lastChargeDate, today);
  if (series.status === "cancelled") return `${cadence} · last ${last}`;
  if (series.mayHaveEnded) return `${cadence} · last ${last} · ${series.missedCycles} missed`;
  // The next date stays on the first charge that did not come.
  if (series.missedCycles > 0)
    return `${cadence} · due ${dateLabel(series.nextExpectedDate, today)}, not charged`;
  return `${cadence} · next ${dateLabel(series.nextExpectedDate, today)}`;
}

/**
 * When a series charges, under its amount on its own screen: the next charge and what it comes to
 * a month, the charge that is late, or for one that has stopped, its last charge.
 */
export function seriesTiming(series: RecurringSeries, today: string): string {
  const last = dateLabel(series.lastChargeDate, today);
  if (series.status !== "active" || series.mayHaveEnded) return `Last charged ${last}`;
  const next = dateLabel(series.nextExpectedDate, today);
  if (series.missedCycles > 0) return `Due ${next}, not charged yet · last charged ${last}`;
  return `Next ${next} · ${formatCents(series.monthlyAmountCents)} a month`;
}

export interface SeriesAction {
  status: NonNullable<RecurringSeriesPatch["status"]>;
  label: string;
}

/**
 * What the owner can say about a series in its status: a running one was cancelled or never
 * recurred; one Claude was unsure of, or one cancelled, recurs after all.
 */
export function seriesActions(status: RecurringSeries["status"]): SeriesAction[] {
  const recurring: SeriesAction = { status: "active", label: "Recurring" };
  const cancelled: SeriesAction = { status: "cancelled", label: "Cancelled" };
  const notRecurring: SeriesAction = { status: "not_recurring", label: "Not recurring" };
  switch (status) {
    case "active":
      return [cancelled, notRecurring];
    case "cancelled":
      return [recurring, notRecurring];
    case "not_recurring":
      return [recurring];
    case "unsure":
    case "candidate":
      return [recurring, notRecurring];
  }
}

/** Where a series stands, for its screen: null when it is simply running. */
export function statusLabel(series: RecurringSeries): string | null {
  switch (series.status) {
    case "cancelled":
      return "Cancelled";
    case "not_recurring":
      return "Not recurring";
    case "unsure":
      return "Needs your review";
    case "candidate":
      return "Claude is reviewing it";
    case "active":
      return series.mayHaveEnded ? "May have ended" : null;
  }
}

export interface ChargeBar {
  date: string;
  amountCents: number;
  /** Against the largest charge shown, 0–1. */
  fraction: number;
}

/** The newest `count` charges, oldest first, each against the largest. Charges come newest first. */
export function chargeBars(
  charges: readonly RecurringCharge[],
  count = CHARGE_BAR_COUNT
): ChargeBar[] {
  const shown = charges.slice(0, count).reverse();
  const max = Math.max(0, ...shown.map((charge) => charge.amountCents));
  return shown.map((charge) => ({
    date: charge.date,
    amountCents: charge.amountCents,
    fraction: max > 0 ? Math.max(0, charge.amountCents) / max : 0,
  }));
}
