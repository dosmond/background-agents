import type { ApiRuleSuggestion } from "../api-types";
import { RULE_SUGGESTION_MIN_TRANSACTIONS, UNCATEGORISED_CATEGORY_ID } from "../constants";
import { saveRule } from "../ledger/categorize";
import { newId, type LedgerDatabase } from "../ledger/db";

/**
 * Rule suggestions: when at least `RULE_SUGGESTION_MIN_TRANSACTIONS` of a merchant's
 * transactions were categorised by the owner or the categoriser, all into one category, and no
 * rule covers the merchant, Budget offers to save that rule. Plain counting, no model.
 *
 * A suggestion the owner dismissed is never offered again for the same merchant and category.
 */

/** Merchants whose owner- and categoriser-chosen categories all agree, with no rule yet. */
const CANDIDATES = `
  SELECT t.merchant_key, MIN(t.category_id) AS category_id, COUNT(*) AS transaction_count
  FROM transactions t
  WHERE t.category_source IN ('manual', 'agent')
    AND t.transfer_group_id IS NULL
    AND t.category_id != '${UNCATEGORISED_CATEGORY_ID}'
    AND NOT EXISTS (SELECT 1 FROM category_rules r WHERE r.merchant_key = t.merchant_key)
  GROUP BY t.merchant_key
  HAVING COUNT(*) >= ${RULE_SUGGESTION_MIN_TRANSACTIONS} AND COUNT(DISTINCT t.category_id) = 1`;

/** Brings the open suggestions in line with the ledger: adds new ones, drops ones that no longer hold. */
export async function refreshRuleSuggestions(db: LedgerDatabase, now: Date): Promise<void> {
  const { results } = await db.prepare(CANDIDATES).all<{
    merchant_key: string;
    category_id: string;
    transaction_count: number;
  }>();
  const statements = [
    db.prepare(
      `DELETE FROM rule_suggestions
       WHERE status = 'open' AND (merchant_key, category_id) NOT IN (
         SELECT merchant_key, category_id FROM (${CANDIDATES}))`
    ),
    ...results.map((row) =>
      db
        .prepare(
          `INSERT INTO rule_suggestions
             (id, merchant_key, category_id, transaction_count, status, created_at)
           VALUES (?, ?, ?, ?, 'open', ?)
           ON CONFLICT (merchant_key, category_id)
             DO UPDATE SET transaction_count = excluded.transaction_count`
        )
        .bind(newId(), row.merchant_key, row.category_id, row.transaction_count, now.toISOString())
    ),
  ];
  await db.batch(statements);
}

interface SuggestionRow {
  id: string;
  merchant_key: string;
  category_id: string;
  category_name: string;
  transaction_count: number;
  merchant_name: string | null;
  logo_url: string | null;
}

/** Open suggestions, the merchants with the most transactions first. */
export async function listRuleSuggestions(db: LedgerDatabase): Promise<ApiRuleSuggestion[]> {
  const { results } = await db
    .prepare(
      `SELECT s.id, s.merchant_key, s.category_id, c.name AS category_name, s.transaction_count,
         (SELECT COALESCE(t.merchant_name, t.description) FROM transactions t
          WHERE t.merchant_key = s.merchant_key ORDER BY t.posted_date DESC LIMIT 1) AS merchant_name,
         (SELECT t.logo_url FROM transactions t
          WHERE t.merchant_key = s.merchant_key AND t.logo_url IS NOT NULL
          ORDER BY t.posted_date DESC LIMIT 1) AS logo_url
       FROM rule_suggestions s JOIN categories c ON c.id = s.category_id
       WHERE s.status = 'open'
       ORDER BY s.transaction_count DESC, s.merchant_key`
    )
    .all<SuggestionRow>();
  return results.map((row) => ({
    id: row.id,
    merchantKey: row.merchant_key,
    merchantName: row.merchant_name ?? row.merchant_key,
    logoUrl: row.logo_url,
    categoryId: row.category_id,
    categoryName: row.category_name,
    transactionCount: row.transaction_count,
  }));
}

/**
 * Saves the suggested rule, which also applies it to the merchant's other rows. Returns false
 * when no such open suggestion exists.
 */
export async function acceptRuleSuggestion(
  db: LedgerDatabase,
  id: string,
  now: Date
): Promise<boolean> {
  const row = await db
    .prepare(
      "SELECT merchant_key, category_id FROM rule_suggestions WHERE id = ? AND status = 'open'"
    )
    .bind(id)
    .first<{ merchant_key: string; category_id: string }>();
  if (!row) return false;
  await saveRule(db, row.merchant_key, row.category_id, now);
  await db.prepare("UPDATE rule_suggestions SET status = 'accepted' WHERE id = ?").bind(id).run();
  return true;
}

/** Returns false when no such open suggestion exists. */
export async function dismissRuleSuggestion(db: LedgerDatabase, id: string): Promise<boolean> {
  const result = await db
    .prepare("UPDATE rule_suggestions SET status = 'dismissed' WHERE id = ? AND status = 'open'")
    .bind(id)
    .run();
  return result.meta.changes > 0;
}
