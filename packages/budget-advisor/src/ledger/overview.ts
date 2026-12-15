import type { AccountType } from "../plaid/types";
import { addDays, type LedgerDatabase } from "./db";

// Every total here leaves out transfers between the owner's accounts and hidden accounts.
// Pending rows count; they are replaced, not duplicated, when they post.

export interface CategorySpending {
  month: string;
  categoryId: string;
  categoryName: string;
  /** Positive is money spent. A refund reduces it, so it can be negative. */
  spentCents: number;
}

/** Spending per category per month, for categories that are not income. Dates are inclusive. */
export async function spendingByCategory(
  db: LedgerDatabase,
  from: string,
  to: string
): Promise<CategorySpending[]> {
  const { results } = await db
    .prepare(
      `SELECT substr(t.posted_date, 1, 7) AS month, c.id AS category_id, c.name AS category_name,
              -SUM(t.amount_cents) AS spent_cents
       FROM transactions t
       JOIN categories c ON c.id = t.category_id
       JOIN accounts a ON a.id = t.account_id
       WHERE t.transfer_group_id IS NULL AND c.is_income = 0 AND a.is_hidden = 0
         AND t.posted_date BETWEEN ? AND ?
       GROUP BY month, c.id
       ORDER BY month, c.name`
    )
    .bind(from, to)
    .all<{ month: string; category_id: string; category_name: string; spent_cents: number }>();
  return results.map((row) => ({
    month: row.month,
    categoryId: row.category_id,
    categoryName: row.category_name,
    spentCents: row.spent_cents,
  }));
}

export interface MonthlyCashflow {
  month: string;
  incomeCents: number;
  spendingCents: number;
}

/** Income and spending per month. Dates are inclusive. */
export async function cashflowByMonth(
  db: LedgerDatabase,
  from: string,
  to: string
): Promise<MonthlyCashflow[]> {
  const { results } = await db
    .prepare(
      `SELECT substr(t.posted_date, 1, 7) AS month,
              SUM(CASE WHEN c.is_income = 1 THEN t.amount_cents ELSE 0 END) AS income_cents,
              -SUM(CASE WHEN c.is_income = 0 THEN t.amount_cents ELSE 0 END) AS spending_cents
       FROM transactions t
       JOIN categories c ON c.id = t.category_id
       JOIN accounts a ON a.id = t.account_id
       WHERE t.transfer_group_id IS NULL AND a.is_hidden = 0 AND t.posted_date BETWEEN ? AND ?
       GROUP BY month
       ORDER BY month`
    )
    .bind(from, to)
    .all<{ month: string; income_cents: number; spending_cents: number }>();
  return results.map((row) => ({
    month: row.month,
    incomeCents: row.income_cents,
    spendingCents: row.spending_cents,
  }));
}

export interface NetWorthPoint {
  date: string;
  netWorthCents: number;
  /** Balance per account type, as Plaid reports it: credit and loan are amounts owed. */
  byType: Record<AccountType, number>;
}

const DEBT_TYPES: ReadonlySet<AccountType> = new Set(["credit", "loan"]);

/**
 * Net worth for each day in the range: assets minus debts, using each account's latest balance
 * snapshot on or before that day. An account contributes nothing before its first snapshot, so
 * the series starts on the first day any account was connected. Days before that are omitted.
 */
export async function netWorthSeries(
  db: LedgerDatabase,
  from: string,
  to: string
): Promise<NetWorthPoint[]> {
  if (from > to) return [];
  // Snapshots in the range, plus each account's latest one before it as the starting balance.
  const { results } = await db
    .prepare(
      `SELECT s.account_id, s.as_of_date, s.balance_cents, a.type
       FROM balance_snapshots s JOIN accounts a ON a.id = s.account_id
       WHERE a.is_hidden = 0 AND s.as_of_date BETWEEN ?1 AND ?2
       UNION ALL
       SELECT s.account_id, s.as_of_date, s.balance_cents, a.type
       FROM balance_snapshots s JOIN accounts a ON a.id = s.account_id
       WHERE a.is_hidden = 0 AND s.as_of_date = (
         SELECT MAX(s2.as_of_date) FROM balance_snapshots s2
         WHERE s2.account_id = s.account_id AND s2.as_of_date < ?1
       )
       ORDER BY as_of_date`
    )
    .bind(from, to)
    .all<{ account_id: string; as_of_date: string; balance_cents: number; type: AccountType }>();

  const latest = new Map<string, { balanceCents: number; type: AccountType }>();
  const points: NetWorthPoint[] = [];
  let next = 0;
  for (let date = from; date <= to; date = addDays(date, 1)) {
    while (next < results.length && results[next]!.as_of_date <= date) {
      const row = results[next]!;
      latest.set(row.account_id, { balanceCents: row.balance_cents, type: row.type });
      next += 1;
    }
    if (latest.size === 0) continue;
    const byType: Record<AccountType, number> = {
      depository: 0,
      investment: 0,
      other: 0,
      credit: 0,
      loan: 0,
    };
    let netWorthCents = 0;
    for (const { balanceCents, type } of latest.values()) {
      byType[type] += balanceCents;
      netWorthCents += DEBT_TYPES.has(type) ? -balanceCents : balanceCents;
    }
    points.push({ date, netWorthCents, byType });
  }
  return points;
}
