import type {
  ApiRecurringAlert,
  ApiRecurringDue,
  ApiRecurringSeries,
  RecurringCadence,
  RecurringKind,
  RecurringStatus,
} from "@open-inspect/budget-advisor/api-types";
import { formatCents, formatDayMonth, formatWholeCents } from "@/lib/budget-format";

// What the Recurring page says about a payment, worked out from the API's figures. Pure, so it is
// tested here.

export const RECURRING_KINDS: readonly RecurringKind[] = ["subscription", "bill", "loan", "other"];

export const RECURRING_KIND_LABELS: Record<RecurringKind, { one: string; many: string }> = {
  subscription: { one: "Subscription", many: "Subscriptions" },
  bill: { one: "Bill", many: "Bills" },
  loan: { one: "Loan", many: "Loans" },
  other: { one: "Other", many: "Other" },
};

export const CADENCE_LABELS: Record<RecurringCadence, string> = {
  weekly: "Weekly",
  biweekly: "Every two weeks",
  monthly: "Monthly",
  quarterly: "Every three months",
  yearly: "Yearly",
};

/** How often, after an amount: "$10.99 a month". */
const CADENCE_PER: Record<RecurringCadence, string> = {
  weekly: "a week",
  biweekly: "every two weeks",
  monthly: "a month",
  quarterly: "a quarter",
  yearly: "a year",
};

export const RECURRING_STATUS_LABELS: Record<RecurringStatus, string> = {
  candidate: "Waiting for Claude's review",
  unsure: "Needs your review",
  active: "Recurring",
  not_recurring: "Not recurring",
  cancelled: "Cancelled",
};

/** "$15.99", or "about $96" for a bill whose amount changes. */
export function recurringAmount(series: ApiRecurringSeries): string {
  return series.amountKind === "variable"
    ? `about ${formatWholeCents(series.typicalAmountCents)}`
    : formatCents(series.typicalAmountCents);
}

/** "$15.99 a month", or "about $96 a month". */
export function recurringAmountPer(series: ApiRecurringSeries): string {
  return `${recurringAmount(series)} ${CADENCE_PER[series.cadence]}`;
}

/**
 * An alert as a sentence. A new subscription's amount comes from its series, when the page has
 * it, since the alert carries none.
 */
export function alertSentence(
  alert: ApiRecurringAlert,
  series: ApiRecurringSeries | undefined
): string {
  switch (alert.kind) {
    case "price_change": {
      const before = alert.previousAmountCents;
      const after = alert.newAmountCents;
      if (before === null || after === null) {
        return `${alert.seriesName} changed its price on ${formatDayMonth(alert.date)}`;
      }
      const direction = after > before ? "went up" : "went down";
      return `${alert.seriesName} ${direction}: ${formatCents(before)} → ${formatCents(after)} on ${formatDayMonth(alert.date)}`;
    }
    case "missed_charge":
      return `${alert.seriesName} didn't charge — due around ${formatDayMonth(alert.expectedDate ?? alert.date)}`;
    case "new_subscription":
      return series
        ? `New subscription: ${alert.seriesName}, ${recurringAmountPer(series)}`
        : `New subscription: ${alert.seriesName}`;
  }
}

export interface RecurringGroup {
  kind: RecurringKind;
  label: string;
  items: ApiRecurringSeries[];
}

/** The series by kind, in the kinds' order, biggest monthly amount first; empty kinds left out. */
export function groupByKind(series: ApiRecurringSeries[]): RecurringGroup[] {
  return RECURRING_KINDS.map((kind) => ({
    kind,
    label: RECURRING_KIND_LABELS[kind].many,
    items: series
      .filter((item) => item.kind === kind)
      .sort((a, b) => b.monthlyAmountCents - a.monthlyAmountCents || a.name.localeCompare(b.name)),
  })).filter((group) => group.items.length > 0);
}

export interface UpcomingDay {
  date: string;
  items: ApiRecurringDue[];
}

/** Charges due, a day at a time, soonest first. */
export function groupUpcoming(items: ApiRecurringDue[]): UpcomingDay[] {
  const days: UpcomingDay[] = [];
  for (const item of [...items].sort((a, b) => a.date.localeCompare(b.date))) {
    const last = days.at(-1);
    if (last?.date === item.date) last.items.push(item);
    else days.push({ date: item.date, items: [item] });
  }
  return days;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** "Today", "Tomorrow" or "18 December": when a charge is due, seen from `today`. */
export function dueDay(isoDate: string, today: string): string {
  const days = daysBetween(today, isoDate);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  return formatDayMonth(isoDate);
}

/** Dates further ahead than this carry their year: a yearly renewal's, say. */
const NEXT_DATE_YEAR_AFTER_DAYS = 180;

/**
 * When a payment is next expected, seen from `today`: "Next 12 January", "Next 25 November 2027"
 * far ahead, or "Missed 5 December" once the date has passed without a charge.
 */
export function nextChargeText(series: ApiRecurringSeries, today: string): string {
  const days = daysBetween(today, series.nextExpectedDate);
  if (days < 0) return `Missed ${formatDayMonth(series.nextExpectedDate)}`;
  const date = formatDayMonth(series.nextExpectedDate);
  return days > NEXT_DATE_YEAR_AFTER_DAYS
    ? `Next ${date} ${series.nextExpectedDate.slice(0, 4)}`
    : `Next ${date}`;
}

/**
 * A charge due, as an amount: "$65.00", or "about $79" for a bill that varies. The due item does
 * not say whether its bill varies, so its series, when listed, does.
 */
export function dueAmount(item: ApiRecurringDue, series: ApiRecurringSeries[]): string {
  const variable = series.some(
    (candidate) => candidate.id === item.seriesId && candidate.amountKind === "variable"
  );
  return variable ? `about ${formatWholeCents(item.amountCents)}` : formatCents(item.amountCents);
}

/** "13 December", or "13 December 2025" outside `today`'s year. */
export function chargeDate(isoDate: string, today: string): string {
  const dayMonth = formatDayMonth(isoDate);
  return isoDate.slice(0, 4) === today.slice(0, 4)
    ? dayMonth
    : `${dayMonth} ${isoDate.slice(0, 4)}`;
}

/** "1 payment", "3 payments". */
export function paymentCount(count: number): string {
  return `${count} ${count === 1 ? "payment" : "payments"}`;
}

/** Whether there is anything at all to show, including payments Claude is still reviewing. */
export function hasRecurring(data: {
  series: unknown[];
  review: unknown[];
  cancelled: unknown[];
  alerts: unknown[];
  reviewingCount: number;
}): boolean {
  return (
    data.series.length + data.review.length + data.cancelled.length + data.alerts.length > 0 ||
    data.reviewingCount > 0
  );
}
