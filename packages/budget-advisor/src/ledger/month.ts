import { addDays, type LedgerDatabase } from "./db";

// One month so far against the month before, by the same day: the Overview's first screen.
// Totals follow overview.ts: transfers and hidden accounts are left out, pending rows count, and
// spending is what went out to categories that are not income, net of refunds.

interface MonthCategory {
  categoryId: string;
  categoryName: string;
  spentCents: number;
  /** The month before, through the same day of the month. */
  previousSpentCents: number;
}

export interface MonthOverview {
  month: string;
  previousMonth: string;
  /** The last day the figures cover: today in the current month, otherwise the month's last day. */
  throughDate: string;
  /** Running spending total at the end of each day, from the 1st through `throughDate`. */
  dailySpending: number[];
  /** Running spending total for every day of the month before. */
  previousDailySpending: number[];
  spentCents: number;
  /** The month before, through the same day of the month (or its last day, if shorter). */
  previousSpentCents: number;
  incomeCents: number;
  /** Rows still in the uncategorised category, and what they add up to as spending. */
  uncategorised: { count: number; spentCents: number };
  categories: MonthCategory[];
}

/** "2026-03" for the month containing an ISO date. */
export function monthOf(isoDate: string): string {
  return isoDate.slice(0, 7);
}

function shiftMonth(month: string, months: number): string {
  const [year, monthNumber] = month.split("-").map(Number) as [number, number];
  const date = new Date(Date.UTC(year, monthNumber - 1 + months, 1));
  return date.toISOString().slice(0, 7);
}

function lastDayOf(month: string): string {
  return addDays(`${shiftMonth(month, 1)}-01`, -1);
}

function dayOfMonth(isoDate: string): number {
  return Number(isoDate.slice(8, 10));
}

function runningTotals(byDay: Map<number, number>, days: number): number[] {
  const totals: number[] = [];
  let total = 0;
  for (let day = 1; day <= days; day++) {
    total += byDay.get(day) ?? 0;
    totals.push(total);
  }
  return totals;
}

/**
 * `month` must not be after the month containing `today`. A past month is covered in full.
 */
export async function monthOverview(
  db: LedgerDatabase,
  month: string,
  today: string
): Promise<MonthOverview> {
  const previousMonth = shiftMonth(month, -1);
  const throughDate = monthOf(today) === month ? today : lastDayOf(month);
  const throughDay = dayOfMonth(throughDate);
  const previousLastDay = dayOfMonth(lastDayOf(previousMonth));
  const previousThroughDay = Math.min(throughDay, previousLastDay);
  const from = `${previousMonth}-01`;

  const counted = `t.transfer_group_id IS NULL AND a.is_hidden = 0
    AND t.posted_date BETWEEN ?1 AND ?2`;
  const [days, categories, totals] = await db.batch<Record<string, unknown>>([
    db
      .prepare(
        `SELECT t.posted_date AS date, -SUM(t.amount_cents) AS spent_cents
         FROM transactions t
         JOIN categories c ON c.id = t.category_id
         JOIN accounts a ON a.id = t.account_id
         WHERE ${counted} AND c.is_income = 0
         GROUP BY t.posted_date`
      )
      .bind(from, throughDate),
    db
      .prepare(
        `SELECT c.id AS category_id, c.name AS category_name,
                -SUM(CASE WHEN t.posted_date >= ?3 THEN t.amount_cents ELSE 0 END) AS spent_cents,
                -SUM(CASE WHEN t.posted_date <= ?4 THEN t.amount_cents ELSE 0 END)
                  AS previous_spent_cents
         FROM transactions t
         JOIN categories c ON c.id = t.category_id
         JOIN accounts a ON a.id = t.account_id
         WHERE ${counted} AND c.is_income = 0
         GROUP BY c.id`
      )
      .bind(from, throughDate, `${month}-01`, `${previousMonth}-${pad(previousThroughDay)}`),
    db
      .prepare(
        `SELECT
           SUM(CASE WHEN c.is_income = 1 THEN t.amount_cents ELSE 0 END) AS income_cents,
           SUM(CASE WHEN t.category_id = 'uncategorised' THEN 1 ELSE 0 END) AS uncategorised_count,
           -SUM(CASE WHEN t.category_id = 'uncategorised' THEN t.amount_cents ELSE 0 END)
             AS uncategorised_cents
         FROM transactions t
         JOIN categories c ON c.id = t.category_id
         JOIN accounts a ON a.id = t.account_id
         WHERE ${counted}`
      )
      .bind(`${month}-01`, throughDate),
  ]);

  const current = new Map<number, number>();
  const previous = new Map<number, number>();
  for (const row of days!.results as Array<{ date: string; spent_cents: number }>) {
    const target = monthOf(row.date) === month ? current : previous;
    target.set(dayOfMonth(row.date), row.spent_cents);
  }
  const dailySpending = runningTotals(current, throughDay);
  const previousDailySpending = runningTotals(previous, previousLastDay);

  const categoryRows = categories!.results as Array<{
    category_id: string;
    category_name: string;
    spent_cents: number;
    previous_spent_cents: number;
  }>;
  const total = totals!.results[0] as
    | {
        income_cents: number | null;
        uncategorised_count: number | null;
        uncategorised_cents: number | null;
      }
    | undefined;

  return {
    month,
    previousMonth,
    throughDate,
    dailySpending,
    previousDailySpending,
    spentCents: dailySpending[dailySpending.length - 1] ?? 0,
    previousSpentCents: previousDailySpending[previousThroughDay - 1] ?? 0,
    incomeCents: total?.income_cents ?? 0,
    uncategorised: {
      count: total?.uncategorised_count ?? 0,
      spentCents: total?.uncategorised_cents ?? 0,
    },
    categories: categoryRows
      .filter((row) => row.spent_cents !== 0 || row.previous_spent_cents !== 0)
      .map((row) => ({
        categoryId: row.category_id,
        categoryName: row.category_name,
        spentCents: row.spent_cents,
        previousSpentCents: row.previous_spent_cents,
      }))
      .sort(
        (a, b) =>
          b.spentCents - a.spentCents ||
          b.previousSpentCents - a.previousSpentCents ||
          a.categoryName.localeCompare(b.categoryName)
      ),
  };
}

function pad(day: number): string {
  return String(day).padStart(2, "0");
}
