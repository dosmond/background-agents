import { RECURRING_AMOUNT_TOLERANCE } from "../constants";
import { addDays } from "../ledger/db";

/**
 * Recurring detection, as plain functions over charges: no database, no model. Charges from one
 * merchant are clustered by amount, and each cluster is checked for a steady cadence. What it
 * finds is a candidate; Claude and the owner decide what it really is (store.ts, review.ts).
 */

export const CADENCES = ["weekly", "biweekly", "monthly", "quarterly", "yearly"] as const;
export type Cadence = (typeof CADENCES)[number];

export type AmountKind = "fixed" | "variable";

/** One outgoing charge. `amountCents` is positive. */
export interface Charge {
  id: string;
  date: string;
  amountCents: number;
  /** Plaid's merchant entity id, else the merchant key: the merchant group the charge is in. */
  groupKey: string;
  name: string;
  accountId: string;
  categoryId: string;
  logoUrl: string | null;
  website: string | null;
}

export interface DetectedSeries {
  groupKey: string;
  cadence: Cadence;
  amountKind: AmountKind;
  /** Oldest first. */
  charges: Charge[];
  typicalAmountCents: number;
  monthlyAmountCents: number;
  firstChargeDate: string;
  lastChargeDate: string;
  nextExpectedDate: string;
}

interface CadenceRule {
  /** Whether a charge on `next` follows one on `previous` at this cadence. */
  fits(previous: string, next: string): boolean;
  /** Charges in a row, at this cadence, that make a series. */
  needed: number;
  /** Days after the expected date before a charge counts as missed. */
  graceDays: number;
  /** About how many days one cycle lasts, for counting missed cycles. */
  days: number;
  /** The monthly equivalent of one charge. */
  monthly(amountCents: number): number;
}

function dayNumber(isoDate: string): number {
  return Math.round(Date.parse(`${isoDate}T00:00:00Z`) / 86_400_000);
}

export function daysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from);
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

/** `isoDate` moved by whole months, on `anchorDay` clamped to the month's last day. */
export function addMonthsClamped(isoDate: string, months: number, anchorDay?: number): string {
  const [year, month, day] = isoDate.split("-").map(Number) as [number, number, number];
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = daysInMonth(target.getUTCFullYear(), target.getUTCMonth());
  target.setUTCDate(Math.min(anchorDay ?? day, lastDay));
  return target.toISOString().slice(0, 10);
}

const gapWithin = (low: number, high: number) => (previous: string, next: string) => {
  const gap = daysBetween(previous, next);
  return gap >= low && gap <= high;
};

export const CADENCE_RULES: Record<Cadence, CadenceRule> = {
  weekly: {
    fits: gapWithin(5, 9),
    needed: 3,
    graceDays: 2,
    days: 7,
    monthly: (c) => (c * 52) / 12,
  },
  biweekly: {
    fits: gapWithin(11, 17),
    needed: 3,
    graceDays: 3,
    days: 14,
    monthly: (c) => (c * 26) / 12,
  },
  monthly: {
    // The same day of the next month, give or take four days.
    fits: (previous, next) =>
      Math.abs(daysBetween(addMonthsClamped(previous, 1), next)) <= 4 &&
      daysBetween(previous, next) > 0,
    needed: 3,
    graceDays: 5,
    days: 30,
    monthly: (c) => c,
  },
  quarterly: {
    fits: gapWithin(81, 101),
    needed: 2,
    graceDays: 10,
    days: 91,
    monthly: (c) => c / 3,
  },
  yearly: {
    fits: gapWithin(350, 380),
    needed: 2,
    graceDays: 15,
    days: 365,
    monthly: (c) => c / 12,
  },
};

/** Cadences a bill whose amount varies may have: monthly or slower. */
const VARIABLE_CADENCES: readonly Cadence[] = ["monthly", "quarterly", "yearly"];

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]!
    : Math.round((sorted[middle - 1]! + sorted[middle]!) / 2);
}

export function withinTolerance(amountCents: number, referenceCents: number): boolean {
  return Math.abs(amountCents - referenceCents) <= referenceCents * RECURRING_AMOUNT_TOLERANCE;
}

/** Charges clustered by amount: each joins a cluster when within tolerance of its median. */
export function clusterByAmount(charges: readonly Charge[]): Charge[][] {
  const clusters: Charge[][] = [];
  for (const charge of [...charges].sort((a, b) => a.amountCents - b.amountCents)) {
    const last = clusters.at(-1);
    if (last && withinTolerance(charge.amountCents, median(last.map((c) => c.amountCents)))) {
      last.push(charge);
    } else {
      clusters.push([charge]);
    }
  }
  return clusters.map((cluster) => byDate(cluster));
}

function byDate(charges: readonly Charge[]): Charge[] {
  const sorted = [...charges].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)
  );
  // Two charges on one day break any cadence; the second is a duplicate for our purposes.
  return sorted.filter((charge, index) => index === 0 || charge.date !== sorted[index - 1]!.date);
}

/** The newest run of charges in which every gap fits the cadence. */
function steadyTail(charges: readonly Charge[], rule: CadenceRule): Charge[] {
  let start = charges.length - 1;
  while (start > 0 && rule.fits(charges[start - 1]!.date, charges[start]!.date)) start -= 1;
  return charges.slice(Math.max(start, 0));
}

function findCadence(
  charges: readonly Charge[],
  cadences: readonly Cadence[]
): { cadence: Cadence; charges: Charge[] } | null {
  for (const cadence of cadences) {
    const tail = steadyTail(charges, CADENCE_RULES[cadence]);
    if (tail.length >= CADENCE_RULES[cadence].needed) return { cadence, charges: tail };
  }
  return null;
}

/** When the next charge is due: one cycle after the last, on the usual day for a monthly one. */
export function nextExpectedDate(cadence: Cadence, charges: readonly Charge[]): string {
  const last = charges.at(-1)!.date;
  switch (cadence) {
    case "weekly":
      return addDays(last, 7);
    case "biweekly":
      return addDays(last, 14);
    case "quarterly":
      return addMonthsClamped(last, 3, usualDay(charges));
    case "yearly":
      return addMonthsClamped(last, 12, usualDay(charges));
    case "monthly":
      return addMonthsClamped(last, 1, usualDay(charges));
  }
}

/**
 * The day of the month the charges usually land on. A charge on the last day of a short month
 * was clamped, so the latest few charges' highest day is the one to aim for.
 */
function usualDay(charges: readonly Charge[]): number {
  const days = charges.slice(-3).map((charge) => Number(charge.date.slice(8, 10)));
  return Math.max(...days);
}

/**
 * What a charge usually comes to. A fixed price is the current one: the newest charges at the
 * latest charge's price, so a price change shows from its first charge. A varying bill is the
 * median of its latest three.
 */
function typicalAmount(amountKind: AmountKind, charges: readonly Charge[]): number {
  const recent = charges.slice(-3);
  if (amountKind === "variable") return median(recent.map((charge) => charge.amountCents));
  const latest = charges.at(-1)!.amountCents;
  const current: number[] = [];
  for (const charge of [...recent].reverse()) {
    if (!withinTolerance(charge.amountCents, latest)) break;
    current.push(charge.amountCents);
  }
  return median(current);
}

function seriesOf(
  groupKey: string,
  cadence: Cadence,
  amountKind: AmountKind,
  charges: Charge[]
): DetectedSeries {
  const typical = typicalAmount(amountKind, charges);
  return {
    groupKey,
    cadence,
    amountKind,
    charges,
    typicalAmountCents: typical,
    monthlyAmountCents: Math.round(CADENCE_RULES[cadence].monthly(typical)),
    firstChargeDate: charges[0]!.date,
    lastChargeDate: charges.at(-1)!.date,
    nextExpectedDate: nextExpectedDate(cadence, charges),
  };
}

/**
 * The recurring series in one merchant group's charges. Clusters by amount first, so a merchant
 * with two subscriptions gives two series. A price change starts a new cluster, so a cluster
 * that carries on where an earlier one stopped, at the same cadence, continues it, and so do
 * single charges at the next expected date. What is left can still be one bill whose amount
 * varies, when it keeps a monthly or slower cadence.
 *
 * Before any of that, a group whose every charge keeps one monthly or slower cadence is one
 * series, however its amount moves: clustering a bill that varies would match amounts by chance
 * across months, such as three similar ones a quarter apart.
 */
export function detectGroup(groupKey: string, charges: readonly Charge[]): DetectedSeries[] {
  const all = byDate(charges);
  const whole = findCadence(all, VARIABLE_CADENCES);
  if (whole && whole.charges.length === all.length) {
    return [seriesOf(groupKey, whole.cadence, amountKindOf(whole.charges), whole.charges)];
  }

  const found: { cadence: Cadence; charges: Charge[] }[] = [];
  for (const cluster of clusterByAmount(charges)) {
    const steady = findCadence(cluster, CADENCES);
    if (steady) found.push(steady);
  }
  found.sort((a, b) => a.charges[0]!.date.localeCompare(b.charges[0]!.date));

  // A later series at the same cadence that starts where an earlier one stopped continues it.
  const merged: { cadence: Cadence; charges: Charge[] }[] = [];
  for (const series of found) {
    const earlier = merged.find(
      (candidate) =>
        candidate.cadence === series.cadence &&
        candidate.charges.at(-1)!.date < series.charges[0]!.date &&
        CADENCE_RULES[series.cadence].fits(candidate.charges.at(-1)!.date, series.charges[0]!.date)
    );
    if (earlier) earlier.charges.push(...series.charges);
    else merged.push({ cadence: series.cadence, charges: [...series.charges] });
  }

  // Single charges at the next expected date carry a series on, whatever their amount.
  const used = new Set(merged.flatMap((series) => series.charges.map((charge) => charge.id)));
  const rest = byDate(charges.filter((charge) => !used.has(charge.id)));
  for (const series of merged) {
    for (const charge of rest) {
      if (used.has(charge.id)) continue;
      const last = series.charges.at(-1)!;
      if (charge.date > last.date && CADENCE_RULES[series.cadence].fits(last.date, charge.date)) {
        series.charges.push(charge);
        used.add(charge.id);
      }
    }
  }
  const detected = merged.map((series) =>
    seriesOf(groupKey, series.cadence, "fixed", series.charges)
  );

  const leftover = byDate(charges.filter((charge) => !used.has(charge.id)));
  const variable = findCadence(leftover, VARIABLE_CADENCES);
  if (variable) {
    const amounts = variable.charges.map((charge) => charge.amountCents);
    const typical = median(amounts);
    const varies = amounts.some((amount) => !withinTolerance(amount, typical));
    detected.push(
      seriesOf(groupKey, variable.cadence, varies ? "variable" : "fixed", variable.charges)
    );
  }
  return detected;
}

/**
 * Fixed when the amounts keep to one price at a time: each price a run of charges, every run but
 * the newest at least two long, so a price change is a step from one run to the next. Variable
 * when the amounts move from charge to charge.
 */
function amountKindOf(charges: readonly Charge[]): AmountKind {
  const clusterOf = new Map<string, number>();
  clusterByAmount(charges).forEach((cluster, index) => {
    for (const charge of cluster) clusterOf.set(charge.id, index);
  });
  const runs: { cluster: number; length: number }[] = [];
  for (const charge of charges) {
    const cluster = clusterOf.get(charge.id)!;
    const last = runs.at(-1);
    if (last?.cluster === cluster) last.length += 1;
    else runs.push({ cluster, length: 1 });
  }
  const oneRunPerPrice = new Set(runs.map((run) => run.cluster)).size === runs.length;
  const settled = runs.slice(0, -1).every((run) => run.length >= 2);
  return oneRunPerPrice && settled ? "fixed" : "variable";
}

/** Every recurring series in a set of charges. */
export function detectSeries(charges: readonly Charge[]): DetectedSeries[] {
  const groups = new Map<string, Charge[]>();
  for (const charge of charges) {
    const group = groups.get(charge.groupKey);
    if (group) group.push(charge);
    else groups.set(charge.groupKey, [charge]);
  }
  return [...groups].flatMap(([groupKey, group]) => detectGroup(groupKey, group));
}

/**
 * Consecutive expected charges that never came, as of `today`: none until the expected date and
 * its grace days have passed, then one more for each further cycle.
 */
export function missedCycles(cadence: Cadence, nextExpected: string, today: string): number {
  const rule = CADENCE_RULES[cadence];
  const overdue = daysBetween(addDays(nextExpected, rule.graceDays), today);
  if (overdue <= 0) return 0;
  return 1 + Math.floor(overdue / rule.days);
}

/** The day a missed charge became overdue: the expected date plus the cadence's grace days. */
export function overdueDate(cadence: Cadence, nextExpected: string): string {
  return addDays(nextExpected, CADENCE_RULES[cadence].graceDays + 1);
}

/**
 * The newest charge's price change, when the one before it was still at the old price: the
 * newest differs from the typical amount of the (up to three) charges before it by more than
 * the thresholds. Only one charge raises it, so a new price is reported once.
 */
export function priceChange(
  charges: readonly Charge[],
  thresholds: { fraction: number; minCents: number }
): { previousCents: number; newCents: number; date: string } | null {
  if (charges.length < 2) return null;
  const newest = charges.at(-1)!;
  const before = charges.slice(-4, -1).map((charge) => charge.amountCents);
  const previous = median(before);
  const differs = (amount: number) =>
    Math.abs(amount - previous) > previous * thresholds.fraction &&
    Math.abs(amount - previous) > thresholds.minCents;
  if (!differs(newest.amountCents)) return null;
  if (differs(charges.at(-2)!.amountCents)) return null;
  return { previousCents: previous, newCents: newest.amountCents, date: newest.date };
}

/** Upcoming due dates of a series from `from` to `to`, inclusive. */
export function dueDates(
  cadence: Cadence,
  nextExpected: string,
  from: string,
  to: string
): string[] {
  const dates: string[] = [];
  const anchor = Number(nextExpected.slice(8, 10));
  let date = nextExpected;
  for (let cycle = 1; date <= to && cycle < 60; cycle++) {
    if (date >= from) dates.push(date);
    date =
      cadence === "weekly"
        ? addDays(nextExpected, 7 * cycle)
        : cadence === "biweekly"
          ? addDays(nextExpected, 14 * cycle)
          : addMonthsClamped(
              nextExpected,
              cycle * (cadence === "monthly" ? 1 : cadence === "quarterly" ? 3 : 12),
              anchor
            );
  }
  return dates;
}
