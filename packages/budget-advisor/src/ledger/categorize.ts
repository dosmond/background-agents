import { UNCATEGORISED_CATEGORY_ID } from "../constants";
import { ID_CHUNK_SIZE, chunk, newId, placeholders, type LedgerDatabase } from "./db";

/**
 * Sets category and source for every matched row the owner has not categorised by hand. The
 * first match wins: a saved rule for the merchant, then Plaid's detailed category, then Plaid's
 * primary category, then Uncategorised. A row the categoriser decided keeps its category unless
 * a rule now covers its merchant: Plaid sending the row again must not undo Claude's choice.
 */
const RECATEGORISE_SQL = `
  UPDATE transactions SET
    category_id = COALESCE(
      (SELECT r.category_id FROM category_rules r WHERE r.merchant_key = transactions.merchant_key),
      (SELECT m.category_id FROM plaid_category_map m WHERE m.plaid_category = transactions.plaid_category),
      (SELECT m.category_id FROM plaid_category_map m
        WHERE m.plaid_category = transactions.plaid_category_primary),
      '${UNCATEGORISED_CATEGORY_ID}'),
    category_source = CASE
      WHEN EXISTS (SELECT 1 FROM category_rules r WHERE r.merchant_key = transactions.merchant_key)
        THEN 'rule'
      WHEN EXISTS (SELECT 1 FROM plaid_category_map m
        WHERE m.plaid_category IN (transactions.plaid_category, transactions.plaid_category_primary))
        THEN 'plaid'
      ELSE 'none' END,
    category_reason = NULL
  WHERE category_source != 'manual'
    AND (category_source != 'agent'
      OR EXISTS (SELECT 1 FROM category_rules r WHERE r.merchant_key = transactions.merchant_key))`;

/** Categorises the given transactions, skipping any the owner categorised by hand. */
export async function categorize(
  db: LedgerDatabase,
  transactionIds: readonly string[]
): Promise<void> {
  for (const ids of chunk(transactionIds, ID_CHUNK_SIZE)) {
    await db
      .prepare(`${RECATEGORISE_SQL} AND id IN (${placeholders(ids.length)})`)
      .bind(...ids)
      .run();
  }
}

async function recategorizeMerchant(db: LedgerDatabase, key: string): Promise<void> {
  await db.prepare(`${RECATEGORISE_SQL} AND merchant_key = ?`).bind(key).run();
}

export class UnknownCategoryError extends Error {}

async function assertCategoryExists(db: LedgerDatabase, categoryId: string): Promise<void> {
  const row = await db
    .prepare("SELECT 1 AS found FROM categories WHERE id = ?")
    .bind(categoryId)
    .first();
  if (!row) throw new UnknownCategoryError(`Unknown category: ${categoryId}`);
}

/**
 * Records the owner's category for one transaction. With `saveRule`, also saves a rule for the
 * transaction's merchant and applies it to every other row that was not categorised by hand.
 * Returns false when no such transaction exists.
 */
export async function setManualCategory(
  db: LedgerDatabase,
  transactionId: string,
  categoryId: string,
  options: { saveRule: boolean; now: Date }
): Promise<boolean> {
  await assertCategoryExists(db, categoryId);
  const row = await db
    .prepare("SELECT merchant_key FROM transactions WHERE id = ?")
    .bind(transactionId)
    .first<{ merchant_key: string }>();
  if (!row) return false;

  await db
    .prepare(
      `UPDATE transactions SET category_id = ?, category_source = 'manual', category_reason = NULL
       WHERE id = ?`
    )
    .bind(categoryId, transactionId)
    .run();
  if (options.saveRule) await saveRule(db, row.merchant_key, categoryId, options.now);
  return true;
}

/** Creates or replaces the rule for a merchant and applies it to existing non-manual rows. */
export async function saveRule(
  db: LedgerDatabase,
  key: string,
  categoryId: string,
  now: Date
): Promise<void> {
  await assertCategoryExists(db, categoryId);
  await db
    .prepare(
      `INSERT INTO category_rules (id, merchant_key, category_id, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (merchant_key) DO UPDATE SET category_id = excluded.category_id`
    )
    .bind(newId(), key, categoryId, now.toISOString())
    .run();
  await recategorizeMerchant(db, key);
}

export interface RuleListItem {
  id: string;
  merchantKey: string;
  categoryId: string;
  categoryName: string;
}

export async function listRules(db: LedgerDatabase): Promise<RuleListItem[]> {
  const { results } = await db
    .prepare(
      `SELECT r.id, r.merchant_key, r.category_id, c.name AS category_name
       FROM category_rules r JOIN categories c ON c.id = r.category_id
       ORDER BY r.merchant_key`
    )
    .all<{ id: string; merchant_key: string; category_id: string; category_name: string }>();
  return results.map((row) => ({
    id: row.id,
    merchantKey: row.merchant_key,
    categoryId: row.category_id,
    categoryName: row.category_name,
  }));
}

/**
 * Deletes a rule and re-categorises the rows it covered from Plaid's category. Returns false
 * when no such rule exists.
 */
export async function deleteRule(db: LedgerDatabase, ruleId: string): Promise<boolean> {
  const rule = await db
    .prepare("SELECT merchant_key FROM category_rules WHERE id = ?")
    .bind(ruleId)
    .first<{ merchant_key: string }>();
  if (!rule) return false;
  await db.prepare("DELETE FROM category_rules WHERE id = ?").bind(ruleId).run();
  await recategorizeMerchant(db, rule.merchant_key);
  return true;
}

export type Stance = "protected" | "flexible" | "minimise";

export interface CategoryListItem {
  id: string;
  name: string;
  parentId: string | null;
  stance: Stance;
  isIncome: boolean;
}

interface CategoryRow {
  id: string;
  name: string;
  parent_id: string | null;
  stance: Stance;
  is_income: number;
}

function toCategory(row: CategoryRow): CategoryListItem {
  return {
    id: row.id,
    name: row.name,
    parentId: row.parent_id,
    stance: row.stance,
    isIncome: row.is_income === 1,
  };
}

export async function listCategories(db: LedgerDatabase): Promise<CategoryListItem[]> {
  const { results } = await db.prepare("SELECT * FROM categories ORDER BY name").all<CategoryRow>();
  return results.map(toCategory);
}

export class DuplicateCategoryError extends Error {}

function rethrowDuplicate(error: unknown): never {
  if (error instanceof Error && /UNIQUE constraint/.test(error.message)) {
    throw new DuplicateCategoryError("A category with that name already exists");
  }
  throw error;
}

export async function createCategory(
  db: LedgerDatabase,
  input: { name: string; isIncome: boolean; parentId: string | null }
): Promise<CategoryListItem> {
  if (input.parentId) await assertCategoryExists(db, input.parentId);
  const id = newId();
  try {
    await db
      .prepare("INSERT INTO categories (id, name, parent_id, is_income) VALUES (?, ?, ?, ?)")
      .bind(id, input.name, input.parentId, input.isIncome ? 1 : 0)
      .run();
  } catch (error) {
    rethrowDuplicate(error);
  }
  return {
    id,
    name: input.name,
    parentId: input.parentId,
    stance: "flexible",
    isIncome: input.isIncome,
  };
}

/** Returns null when no such category exists. */
export async function updateCategory(
  db: LedgerDatabase,
  id: string,
  changes: { name?: string; stance?: Stance; isIncome?: boolean }
): Promise<CategoryListItem | null> {
  const sets: string[] = [];
  const params: Array<string | number> = [];
  if (changes.name !== undefined) {
    sets.push("name = ?");
    params.push(changes.name);
  }
  if (changes.stance !== undefined) {
    sets.push("stance = ?");
    params.push(changes.stance);
  }
  if (changes.isIncome !== undefined) {
    sets.push("is_income = ?");
    params.push(changes.isIncome ? 1 : 0);
  }
  if (sets.length > 0) {
    try {
      await db
        .prepare(`UPDATE categories SET ${sets.join(", ")} WHERE id = ?`)
        .bind(...params, id)
        .run();
    } catch (error) {
      rethrowDuplicate(error);
    }
  }
  const row = await db
    .prepare("SELECT * FROM categories WHERE id = ?")
    .bind(id)
    .first<CategoryRow>();
  return row ? toCategory(row) : null;
}
