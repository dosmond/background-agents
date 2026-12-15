import type { CategorySource } from "../api-types";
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

/**
 * The key category rules match on: the cleaned merchant name when Plaid has one, otherwise the
 * raw description. Lower-cased with whitespace collapsed.
 */
export function merchantKey(merchantName: string | null, description: string): string {
  return (merchantName ?? description).trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Whether a posted row takes its category from the pending row it replaces (`?1`): always when
 * the owner chose it by hand, and when the categoriser chose it, unless a rule or the owner has
 * already decided the posted row. All SET expressions read the row as it was before the update.
 */
const INHERITS_CATEGORY = `(
  (category_source != 'manual' AND
    (SELECT p.category_source FROM transactions p WHERE p.plaid_transaction_id = ?1) = 'manual')
  OR (category_source NOT IN ('manual', 'rule') AND
    (SELECT p.category_source FROM transactions p WHERE p.plaid_transaction_id = ?1) = 'agent'))`;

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
             plaid_category, plaid_category_primary, plaid_category_confidence, logo_url,
             website, merchant_entity_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
             plaid_category_primary = excluded.plaid_category_primary,
             plaid_category_confidence = excluded.plaid_category_confidence,
             logo_url = excluded.logo_url,
             website = excluded.website,
             merchant_entity_id = excluded.merchant_entity_id`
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
          row.plaidCategoryPrimary,
          row.plaidCategoryConfidence,
          row.logoUrl,
          row.website,
          row.merchantEntityId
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
             agent_reviewed = MAX(agent_reviewed,
               COALESCE((SELECT p.agent_reviewed FROM transactions p WHERE p.plaid_transaction_id = ?1), 0)),
             category_id = CASE WHEN ${INHERITS_CATEGORY}
               THEN (SELECT p.category_id FROM transactions p WHERE p.plaid_transaction_id = ?1)
               ELSE category_id END,
             category_reason = CASE WHEN ${INHERITS_CATEGORY}
               THEN (SELECT p.category_reason FROM transactions p WHERE p.plaid_transaction_id = ?1)
               ELSE category_reason END,
             category_source = CASE WHEN ${INHERITS_CATEGORY}
               THEN (SELECT p.category_source FROM transactions p WHERE p.plaid_transaction_id = ?1)
               ELSE category_source END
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
  /** Plaid's logo for the merchant, an https URL. */
  logoUrl: string | null;
  website: string | null;
  isPending: boolean;
  categoryId: string;
  categoryName: string;
  categorySource: CategorySource;
  categoryReason: string | null;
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

function filterClauses(filters: Omit<TransactionFilters, "cursor" | "limit">): {
  where: string[];
  params: Array<string | number>;
} {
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
  return { where, params };
}

const LIST_COLUMNS = `t.id, t.account_id, a.name AS account_name, t.posted_date, t.amount_cents,
  t.merchant_name, t.description, t.logo_url, t.website, t.is_pending, t.category_id, c.name AS category_name,
  t.category_source, t.category_reason, t.transfer_group_id, t.notes`;

interface ListRow {
  id: string;
  account_id: string;
  account_name: string;
  posted_date: string;
  amount_cents: number;
  merchant_name: string | null;
  description: string;
  logo_url: string | null;
  website: string | null;
  is_pending: number;
  category_id: string;
  category_name: string;
  category_source: CategorySource;
  category_reason: string | null;
  transfer_group_id: string | null;
  notes: string | null;
}

function listItem(row: ListRow): TransactionListItem {
  return {
    id: row.id,
    accountId: row.account_id,
    accountName: row.account_name,
    postedDate: row.posted_date,
    amountCents: row.amount_cents,
    merchantName: row.merchant_name,
    description: row.description,
    logoUrl: row.logo_url,
    website: row.website,
    isPending: row.is_pending === 1,
    categoryId: row.category_id,
    categoryName: row.category_name,
    categorySource: row.category_source,
    categoryReason: row.category_reason,
    isTransfer: row.transfer_group_id !== null,
    notes: row.notes,
  };
}

/** Newest first. `nextCursor` is null on the last page. */
export async function listTransactions(
  db: LedgerDatabase,
  filters: TransactionFilters
): Promise<{ items: TransactionListItem[]; nextCursor: string | null }> {
  const { where, params } = filterClauses(filters);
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
      `SELECT ${LIST_COLUMNS}
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       JOIN categories c ON c.id = t.category_id
       ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY t.posted_date DESC, t.id DESC
       LIMIT ?`
    )
    .bind(...params, limit + 1)
    .all<ListRow>();

  const page = results.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page.map(listItem),
    nextCursor: results.length > limit && last ? encodeCursor(last.posted_date, last.id) : null,
  };
}

export interface TransactionSummary {
  /** Every matching transaction, transfers included. */
  count: number;
  /** Money out to categories that are not income, net of refunds, as the Overview counts it. */
  spentCents: number;
  /** Money in to income categories. */
  receivedCents: number;
}

/**
 * Totals for everything the filters match, across all pages. Like the Overview, the money totals
 * leave out transfers between the owner's accounts and hidden accounts.
 */
export async function summarizeTransactions(
  db: LedgerDatabase,
  filters: Omit<TransactionFilters, "cursor" | "limit">
): Promise<TransactionSummary> {
  const { where, params } = filterClauses(filters);
  const counted = "t.transfer_group_id IS NULL AND a.is_hidden = 0";
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS count,
              -SUM(CASE WHEN ${counted} AND c.is_income = 0 THEN t.amount_cents ELSE 0 END)
                AS spent_cents,
              SUM(CASE WHEN ${counted} AND c.is_income = 1 THEN t.amount_cents ELSE 0 END)
                AS received_cents
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       JOIN categories c ON c.id = t.category_id
       ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}`
    )
    .bind(...params)
    .first<{ count: number; spent_cents: number | null; received_cents: number | null }>();
  return {
    count: row?.count ?? 0,
    spentCents: row?.spent_cents ?? 0,
    receivedCents: row?.received_cents ?? 0,
  };
}

interface MerchantYear {
  /** The merchant as shown: Plaid's name when it has one, otherwise the statement text. */
  name: string;
  year: string;
  /** Transactions with this merchant this year, transfers left out. */
  visits: number;
  /** Net money out to this merchant this year. */
  spentCents: number;
  /** `spentCents` spread over the months of the year so far, rounded to the cent. */
  monthlyAverageCents: number;
}

export interface TransactionDetail {
  transaction: TransactionListItem;
  accountMask: string | null;
  merchant: MerchantYear;
}

/** One transaction with the merchant's year up to `today`. Null when there is no such row. */
export async function getTransactionDetail(
  db: LedgerDatabase,
  id: string,
  today: string
): Promise<TransactionDetail | null> {
  const row = await db
    .prepare(
      `SELECT ${LIST_COLUMNS}, a.mask AS account_mask, t.merchant_key
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       JOIN categories c ON c.id = t.category_id
       WHERE t.id = ?`
    )
    .bind(id)
    .first<ListRow & { account_mask: string | null; merchant_key: string }>();
  if (!row) return null;

  const year = today.slice(0, 4);
  const stats = await db
    .prepare(
      `SELECT COUNT(*) AS visits, -COALESCE(SUM(t.amount_cents), 0) AS spent_cents
       FROM transactions t
       WHERE t.merchant_key = ? AND t.transfer_group_id IS NULL
         AND t.posted_date BETWEEN ? AND ?`
    )
    .bind(row.merchant_key, `${year}-01-01`, today)
    .first<{ visits: number; spent_cents: number }>();
  const monthsSoFar = Number(today.slice(5, 7));
  const spentCents = stats?.spent_cents ?? 0;

  return {
    transaction: listItem(row),
    accountMask: row.account_mask,
    merchant: {
      name: row.merchant_name ?? row.description,
      year,
      visits: stats?.visits ?? 0,
      spentCents,
      monthlyAverageCents: Math.round(spentCents / monthsSoFar),
    },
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
