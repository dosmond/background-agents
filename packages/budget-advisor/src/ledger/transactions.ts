import { TRANSACTIONS_API_PAGE_SIZE } from "../constants";
import type { PlaidTransaction } from "../plaid/types";
import {
  newId,
  placeholders,
  queryByIds,
  runInBatches,
  type LedgerDatabase,
  type LedgerStatement,
} from "./db";

type CategorySource = "manual" | "rule" | "plaid" | "none";

/**
 * The key category rules match on: the cleaned merchant name when Plaid has one, otherwise the
 * raw description. Lower-cased with whitespace collapsed.
 */
export function merchantKey(merchantName: string | null, description: string): string {
  return (merchantName ?? description).trim().replace(/\s+/g, " ").toLowerCase();
}

export interface AppliedTransactions {
  /** Ledger ids of every row inserted or updated. */
  touchedIds: string[];
  added: number;
  modified: number;
  removed: number;
}

/**
 * Applies the result of a Plaid transactions sync. Safe to repeat with the same input.
 *
 * Added and modified rows are written first and removals last, so a posted row can inherit the
 * owner's notes, transfer marking and manual category from the pending row it replaces before
 * that pending row is deleted. Only the columns Plaid owns are overwritten on an existing row.
 */
export async function applyTransactions(
  db: LedgerDatabase,
  accountIds: Map<string, string>,
  changes: { added: PlaidTransaction[]; modified: PlaidTransaction[]; removedIds: string[] }
): Promise<AppliedTransactions> {
  const upserts = [...changes.added, ...changes.modified].filter((row) =>
    accountIds.has(row.plaidAccountId)
  );
  const statements: LedgerStatement[] = [];

  for (const row of upserts) {
    statements.push(
      db
        .prepare(
          `INSERT INTO transactions (id, account_id, plaid_transaction_id, posted_date,
             authorized_date, amount_cents, merchant_name, description, merchant_key, is_pending,
             plaid_category, plaid_category_primary)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (plaid_transaction_id) DO UPDATE SET
             account_id = excluded.account_id,
             posted_date = excluded.posted_date,
             authorized_date = excluded.authorized_date,
             amount_cents = excluded.amount_cents,
             merchant_name = excluded.merchant_name,
             description = excluded.description,
             merchant_key = excluded.merchant_key,
             is_pending = excluded.is_pending,
             plaid_category = excluded.plaid_category,
             plaid_category_primary = excluded.plaid_category_primary`
        )
        .bind(
          newId(),
          accountIds.get(row.plaidAccountId)!,
          row.plaidTransactionId,
          row.postedDate,
          row.authorizedDate,
          row.amountCents,
          row.merchantName,
          row.description,
          merchantKey(row.merchantName, row.description),
          row.isPending ? 1 : 0,
          row.plaidCategory,
          row.plaidCategoryPrimary
        )
    );
  }

  // Pending to posted: copy what the owner set on the pending row, then delete it. When the
  // pending row is already gone, the subqueries are NULL and nothing changes.
  for (const row of upserts) {
    if (!row.pendingPlaidTransactionId) continue;
    const pending = row.pendingPlaidTransactionId;
    statements.push(
      db
        .prepare(
          `UPDATE transactions SET
             notes = COALESCE(notes, (SELECT p.notes FROM transactions p WHERE p.plaid_transaction_id = ?1)),
             transfer_group_id = COALESCE(transfer_group_id,
               (SELECT p.transfer_group_id FROM transactions p WHERE p.plaid_transaction_id = ?1)),
             never_pair = MAX(never_pair,
               COALESCE((SELECT p.never_pair FROM transactions p WHERE p.plaid_transaction_id = ?1), 0)),
             category_id = CASE
               WHEN category_source != 'manual' AND
                 (SELECT p.category_source FROM transactions p WHERE p.plaid_transaction_id = ?1) = 'manual'
               THEN (SELECT p.category_id FROM transactions p WHERE p.plaid_transaction_id = ?1)
               ELSE category_id END,
             category_source = CASE
               WHEN (SELECT p.category_source FROM transactions p WHERE p.plaid_transaction_id = ?1) = 'manual'
               THEN 'manual' ELSE category_source END
           WHERE plaid_transaction_id = ?2`
        )
        .bind(pending, row.plaidTransactionId),
      db.prepare("DELETE FROM transactions WHERE plaid_transaction_id = ?").bind(pending)
    );
  }

  for (const plaidId of changes.removedIds) {
    statements.push(
      db.prepare("DELETE FROM transactions WHERE plaid_transaction_id = ?").bind(plaidId)
    );
  }

  await runInBatches(db, statements);

  const touched = await queryByIds<{ id: string }>(
    db,
    upserts.map((row) => row.plaidTransactionId),
    (ids) =>
      db
        .prepare(
          `SELECT id FROM transactions WHERE plaid_transaction_id IN (${placeholders(ids.length)})`
        )
        .bind(...ids)
  );

  return {
    touchedIds: touched.map((row) => row.id),
    added: changes.added.length,
    modified: changes.modified.length,
    removed: changes.removedIds.length,
  };
}

export interface TransactionListItem {
  id: string;
  accountId: string;
  accountName: string;
  postedDate: string;
  amountCents: number;
  merchantName: string | null;
  description: string;
  isPending: boolean;
  categoryId: string;
  categoryName: string;
  categorySource: CategorySource;
  isTransfer: boolean;
  notes: string | null;
}

export interface TransactionFilters {
  q?: string;
  accountId?: string;
  categoryId?: string;
  from?: string;
  to?: string;
  uncategorised?: boolean;
  /** Opaque position returned by the previous page. */
  cursor?: string;
  limit?: number;
}

function encodeCursor(postedDate: string, id: string): string {
  return `${postedDate}|${id}`;
}

function decodeCursor(cursor: string): { postedDate: string; id: string } | null {
  const [postedDate, id, ...rest] = cursor.split("|");
  if (!postedDate || !id || rest.length > 0 || !/^\d{4}-\d{2}-\d{2}$/.test(postedDate)) {
    return null;
  }
  return { postedDate, id };
}

/** Thrown for a cursor this API did not produce. */
export class InvalidCursorError extends Error {}

/** Newest first. `nextCursor` is null on the last page. */
export async function listTransactions(
  db: LedgerDatabase,
  filters: TransactionFilters
): Promise<{ items: TransactionListItem[]; nextCursor: string | null }> {
  const where: string[] = [];
  const params: Array<string | number> = [];

  if (filters.q) {
    where.push("(t.merchant_name LIKE ? ESCAPE '\\' OR t.description LIKE ? ESCAPE '\\')");
    const pattern = `%${filters.q.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
    params.push(pattern, pattern);
  }
  if (filters.accountId) {
    where.push("t.account_id = ?");
    params.push(filters.accountId);
  }
  if (filters.categoryId) {
    where.push("t.category_id = ?");
    params.push(filters.categoryId);
  }
  if (filters.uncategorised) where.push("t.category_source = 'none'");
  if (filters.from) {
    where.push("t.posted_date >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("t.posted_date <= ?");
    params.push(filters.to);
  }
  if (filters.cursor) {
    const position = decodeCursor(filters.cursor);
    if (!position) throw new InvalidCursorError("Invalid cursor");
    where.push("(t.posted_date < ? OR (t.posted_date = ? AND t.id < ?))");
    params.push(position.postedDate, position.postedDate, position.id);
  }

  const limit = Math.min(
    Math.max(filters.limit ?? TRANSACTIONS_API_PAGE_SIZE, 1),
    TRANSACTIONS_API_PAGE_SIZE
  );
  const { results } = await db
    .prepare(
      `SELECT t.id, t.account_id, a.name AS account_name, t.posted_date, t.amount_cents,
              t.merchant_name, t.description, t.is_pending, t.category_id, c.name AS category_name,
              t.category_source, t.transfer_group_id, t.notes
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       JOIN categories c ON c.id = t.category_id
       ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY t.posted_date DESC, t.id DESC
       LIMIT ?`
    )
    .bind(...params, limit + 1)
    .all<{
      id: string;
      account_id: string;
      account_name: string;
      posted_date: string;
      amount_cents: number;
      merchant_name: string | null;
      description: string;
      is_pending: number;
      category_id: string;
      category_name: string;
      category_source: CategorySource;
      transfer_group_id: string | null;
      notes: string | null;
    }>();

  const page = results.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page.map((row) => ({
      id: row.id,
      accountId: row.account_id,
      accountName: row.account_name,
      postedDate: row.posted_date,
      amountCents: row.amount_cents,
      merchantName: row.merchant_name,
      description: row.description,
      isPending: row.is_pending === 1,
      categoryId: row.category_id,
      categoryName: row.category_name,
      categorySource: row.category_source,
      isTransfer: row.transfer_group_id !== null,
      notes: row.notes,
    })),
    nextCursor: results.length > limit && last ? encodeCursor(last.posted_date, last.id) : null,
  };
}

/** Returns false when no such transaction exists. */
export async function setNotes(
  db: LedgerDatabase,
  id: string,
  notes: string | null
): Promise<boolean> {
  const result = await db
    .prepare("UPDATE transactions SET notes = ? WHERE id = ?")
    .bind(notes && notes.trim() !== "" ? notes : null, id)
    .run();
  return result.meta.changes > 0;
}
