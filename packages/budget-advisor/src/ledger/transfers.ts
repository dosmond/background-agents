import { TRANSFER_MATCH_WINDOW_DAYS } from "../constants";
import { addDays, newId, type LedgerDatabase, type LedgerStatement } from "./db";

/** Plaid primary categories that mark a bank transaction as a movement between accounts. */
const TRANSFER_PRIMARIES = ["TRANSFER_IN", "TRANSFER_OUT", "LOAN_PAYMENTS"];
const TRANSFER_PRIMARIES_SQL = TRANSFER_PRIMARIES.map((value) => `'${value}'`).join(", ");

/** Investment cash movements that can be the other side of a bank transfer. */
const INVESTMENT_CASH_TYPES_SQL = "'cash', 'transfer'";
const INVESTMENT_CASH_SUBTYPES_SQL = "'deposit', 'withdrawal', 'contribution', 'transfer'";

const PAIR_PREFIX = "pair:";
const MANUAL_PREFIX = "manual:";

interface Candidate {
  left_id: string;
  right_id: string;
  right_table: "transactions" | "investment_transactions";
  gap_days: number;
}

/**
 * Dissolves automatic pairs that no longer hold: one side was removed, or an amount changed so
 * the two sides are no longer exact opposites.
 */
export async function dissolveBrokenPairs(db: LedgerDatabase): Promise<void> {
  const broken = `
    SELECT transfer_group_id FROM (
      SELECT transfer_group_id, amount_cents FROM transactions
        WHERE transfer_group_id LIKE '${PAIR_PREFIX}%'
      UNION ALL
      SELECT transfer_group_id, amount_cents FROM investment_transactions
        WHERE transfer_group_id LIKE '${PAIR_PREFIX}%'
    )
    GROUP BY transfer_group_id
    HAVING COUNT(*) != 2 OR SUM(amount_cents) != 0`;
  // Collect first: once one table is cleared, the other side alone no longer looks broken.
  const { results } = await db.prepare(broken).all<{ transfer_group_id: string }>();
  if (results.length === 0) return;
  const statements = results.flatMap((row) => [
    db
      .prepare("UPDATE transactions SET transfer_group_id = NULL WHERE transfer_group_id = ?")
      .bind(row.transfer_group_id),
    db
      .prepare(
        "UPDATE investment_transactions SET transfer_group_id = NULL WHERE transfer_group_id = ?"
      )
      .bind(row.transfer_group_id),
  ]);
  await db.batch(statements);
}

/**
 * Pairs transfers between the owner's own accounts so they are left out of spending and income.
 *
 * Two entries pair when they are in different accounts, their amounts are exact opposites, their
 * dates are within `TRANSFER_MATCH_WINDOW_DAYS`, neither is already in a group or marked
 * never-pair, and at least one looks like a transfer (a Plaid transfer or loan-payment category,
 * or an investment cash movement). When several candidates qualify, the closest date wins, then
 * the lowest id.
 *
 * Only pairs with a side dated on or after `sinceDate` (less the window) are considered, which
 * keeps incremental syncs cheap. Pass the earliest date the sync touched.
 */
export async function pairTransfers(db: LedgerDatabase, sinceDate: string): Promise<number> {
  const earliest = addDays(sinceDate, -TRANSFER_MATCH_WINDOW_DAYS);
  const window = `'-${TRANSFER_MATCH_WINDOW_DAYS} days'`;
  const windowForward = `'+${TRANSFER_MATCH_WINDOW_DAYS} days'`;

  // Bank to bank: `l` is the outflow, `r` the inflow, so each pair appears once.
  const bankPairs = await db
    .prepare(
      `SELECT l.id AS left_id, r.id AS right_id, 'transactions' AS right_table,
              ABS(julianday(l.posted_date) - julianday(r.posted_date)) AS gap_days
       FROM transactions l
       JOIN transactions r
         ON r.amount_cents = -l.amount_cents
        AND r.account_id != l.account_id
        AND r.posted_date BETWEEN date(l.posted_date, ${window}) AND date(l.posted_date, ${windowForward})
       WHERE l.amount_cents < 0
         AND l.posted_date >= ?
         AND l.transfer_group_id IS NULL AND r.transfer_group_id IS NULL
         AND l.never_pair = 0 AND r.never_pair = 0
         AND (l.plaid_category_primary IN (${TRANSFER_PRIMARIES_SQL})
           OR r.plaid_category_primary IN (${TRANSFER_PRIMARIES_SQL}))`
    )
    .bind(earliest)
    .all<Candidate>();

  // Bank to investment: a deposit into, or withdrawal from, a brokerage account.
  const investmentPairs = await db
    .prepare(
      `SELECT l.id AS left_id, r.id AS right_id, 'investment_transactions' AS right_table,
              ABS(julianday(l.posted_date) - julianday(r.date)) AS gap_days
       FROM transactions l
       JOIN investment_transactions r
         ON r.amount_cents = -l.amount_cents
        AND r.account_id != l.account_id
        AND r.date BETWEEN date(l.posted_date, ${window}) AND date(l.posted_date, ${windowForward})
       WHERE l.amount_cents != 0
         AND l.posted_date >= ?
         AND l.transfer_group_id IS NULL AND r.transfer_group_id IS NULL
         AND l.never_pair = 0
         AND r.type IN (${INVESTMENT_CASH_TYPES_SQL})
         AND r.subtype IN (${INVESTMENT_CASH_SUBTYPES_SQL})`
    )
    .bind(earliest)
    .all<Candidate>();

  const candidates = [...bankPairs.results, ...investmentPairs.results].sort(
    (a, b) =>
      a.gap_days - b.gap_days ||
      a.left_id.localeCompare(b.left_id) ||
      a.right_id.localeCompare(b.right_id)
  );

  const used = new Set<string>();
  const statements: LedgerStatement[] = [];
  let paired = 0;
  for (const candidate of candidates) {
    const rightKey = `${candidate.right_table}:${candidate.right_id}`;
    const leftKey = `transactions:${candidate.left_id}`;
    if (used.has(leftKey) || used.has(rightKey)) continue;
    used.add(leftKey);
    used.add(rightKey);
    const groupId = `${PAIR_PREFIX}${newId()}`;
    // The guard on `transfer_group_id IS NULL` keeps a repeated run from re-grouping a row.
    statements.push(
      db
        .prepare(
          "UPDATE transactions SET transfer_group_id = ? WHERE id = ? AND transfer_group_id IS NULL"
        )
        .bind(groupId, candidate.left_id),
      db
        .prepare(
          `UPDATE ${candidate.right_table} SET transfer_group_id = ? WHERE id = ? AND transfer_group_id IS NULL`
        )
        .bind(groupId, candidate.right_id)
    );
    paired += 1;
  }
  // Both sides of a pair must land in the same batch, so chunk on an even number.
  for (let i = 0; i < statements.length; i += 50) await db.batch(statements.slice(i, i + 50));
  return paired;
}

/**
 * Marks one transaction as a transfer by hand. A row that is already in a group is left alone.
 * Returns false when no such transaction exists.
 */
export async function markTransfer(db: LedgerDatabase, transactionId: string): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE transactions
       SET transfer_group_id = COALESCE(transfer_group_id, ?), never_pair = 0
       WHERE id = ?`
    )
    .bind(`${MANUAL_PREFIX}${newId()}`, transactionId)
    .run();
  return result.meta.changes > 0;
}

/**
 * Says a transaction is not a transfer. Clears every row in its group and stops this row being
 * paired automatically again. Returns false when no such transaction exists.
 */
export async function unmarkTransfer(db: LedgerDatabase, transactionId: string): Promise<boolean> {
  const row = await db
    .prepare("SELECT transfer_group_id FROM transactions WHERE id = ?")
    .bind(transactionId)
    .first<{ transfer_group_id: string | null }>();
  if (!row) return false;
  const statements = [
    db
      .prepare("UPDATE transactions SET transfer_group_id = NULL, never_pair = 1 WHERE id = ?")
      .bind(transactionId),
  ];
  if (row.transfer_group_id) {
    statements.push(
      db
        .prepare("UPDATE transactions SET transfer_group_id = NULL WHERE transfer_group_id = ?")
        .bind(row.transfer_group_id),
      db
        .prepare(
          "UPDATE investment_transactions SET transfer_group_id = NULL WHERE transfer_group_id = ?"
        )
        .bind(row.transfer_group_id)
    );
  }
  await db.batch(statements);
  return true;
}
