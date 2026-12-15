import { BadRequest, isRecord } from "../api/validation";
import {
  CATEGORISER_BATCH_SIZE,
  CATEGORISER_MODEL,
  LOW_PLAID_CONFIDENCE,
  MAX_CATEGORY_REASON_LENGTH,
  UNCATEGORISED_CATEGORY_ID,
} from "../constants";
import { listCategories } from "../ledger/categorize";
import {
  chunk,
  ID_CHUNK_SIZE,
  placeholders,
  runInBatches,
  type LedgerDatabase,
} from "../ledger/db";
import type { AgentTool } from "./tools";
import { itemsOfRun, runItemIds } from "./runs";

/**
 * The categoriser: Claude (Haiku) looks at the transactions Plaid left uncategorised or was
 * unsure about, and gives each one of the owner's categories with a one-line reason. It never
 * sees, and can never change, a row the owner categorised by hand or a rule covers.
 */

export { CATEGORISER_MODEL };

/** The category Plaid falls back to when nothing fits; worth a second look, like Uncategorised. */
const OTHER_CATEGORY_ID = "other";

/**
 * Rows the categoriser should look at: not yet looked at, decided by Plaid or by nobody, not a
 * transfer, and either without a useful category or one Plaid was unsure of.
 */
const NEEDS_CATEGORISING = `
  t.agent_reviewed = 0
  AND t.category_source IN ('plaid', 'none')
  AND t.transfer_group_id IS NULL
  AND (t.category_id IN ('${UNCATEGORISED_CATEGORY_ID}', '${OTHER_CATEGORY_ID}')
    OR t.plaid_category_confidence IN (${LOW_PLAID_CONFIDENCE.map((level) => `'${level}'`).join(", ")}))`;

/** The oldest transactions that need categorising, at most `limit`. */
export async function transactionsToCategorise(
  db: LedgerDatabase,
  limit = CATEGORISER_BATCH_SIZE
): Promise<string[]> {
  const { results } = await db
    .prepare(
      `SELECT t.id FROM transactions t WHERE ${NEEDS_CATEGORISING}
       ORDER BY t.posted_date, t.id LIMIT ?`
    )
    .bind(limit)
    .all<{ id: string }>();
  return results.map((row) => row.id);
}

/** Marks a finished run's transactions as looked at, whatever was decided for each. */
export async function markReviewed(db: LedgerDatabase, transactionIds: readonly string[]) {
  await runInBatches(
    db,
    chunk(transactionIds, ID_CHUNK_SIZE).map((ids) =>
      db
        .prepare(
          `UPDATE transactions SET agent_reviewed = 1 WHERE id IN (${placeholders(ids.length)})`
        )
        .bind(...ids)
    )
  );
}

export function categoriserSystemPrompt(): string {
  return [
    "You categorise bank and card transactions for one person's budget.",
    "",
    "You are given transactions that their bank's data provider could not categorise, or was unsure about.",
    "For each one, choose the best category from their own list of categories, using the tools.",
    "",
    "Weigh the evidence in this order:",
    "1. How they have categorised the same merchant before (merchant_history). Follow their choices.",
    "2. The merchant's name, its website and the statement text.",
    "3. The provider's own guess, which is a hint only: it was unsure.",
    "",
    "Rules:",
    "- Only use category ids that `categories` lists. Never use Uncategorised.",
    "- Money coming in that is clearly pay, interest or a refund from an employer or bank may be income; otherwise do not guess income.",
    "- Leave out any transaction you cannot place with reasonable confidence. Leaving it out is better than a wrong guess.",
    '- Give each choice a short, plain reason (one line), such as "Streaming service" or "Previously put in Groceries".',
    "- Save all your choices with set_categories, in one call or a few, then reply with one short sentence saying how many you categorised and how many you left.",
  ].join("\n");
}

export function categoriserPrompt(count: number): string {
  return `Categorise the ${count} transactions that pending_transactions returns.`;
}

interface PendingRow {
  id: string;
  posted_date: string;
  amount_cents: number;
  merchant_name: string | null;
  description: string;
  merchant_key: string;
  website: string | null;
  plaid_category: string | null;
  plaid_category_confidence: string | null;
  account_name: string;
  account_type: string;
  category_id: string;
  category_source: string;
}

const pendingTransactions: AgentTool = {
  name: "pending_transactions",
  description:
    "The transactions to categorise. Amounts are in cents; negative is money out. Each has the merchant key that merchant_history takes.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  async run({ db, runId }) {
    const ids = await runItemIds(db, runId);
    const rows: PendingRow[] = [];
    for (const part of chunk(ids, ID_CHUNK_SIZE)) {
      const { results } = await db
        .prepare(
          `SELECT t.id, t.posted_date, t.amount_cents, t.merchant_name, t.description, t.merchant_key,
             t.website, t.plaid_category, t.plaid_category_confidence, a.name AS account_name,
             a.type AS account_type, t.category_id, t.category_source
           FROM transactions t JOIN accounts a ON a.id = t.account_id
           WHERE t.id IN (${placeholders(part.length)})`
        )
        .bind(...part)
        .all<PendingRow>();
      rows.push(...results);
    }
    return rows
      .filter((row) => row.category_source === "plaid" || row.category_source === "none")
      .sort((a, b) => a.posted_date.localeCompare(b.posted_date))
      .map((row) => ({
        id: row.id,
        date: row.posted_date,
        amountCents: row.amount_cents,
        merchant: row.merchant_name,
        statementText: row.description,
        merchantKey: row.merchant_key,
        website: row.website,
        account: `${row.account_name} (${row.account_type})`,
        providerGuess: row.plaid_category,
        providerConfidence: row.plaid_category_confidence,
      }));
  },
};

const categories: AgentTool = {
  name: "categories",
  description: "The person's categories: the only ids set_categories accepts.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  async run({ db }) {
    return (await listCategories(db))
      .filter((category) => category.id !== UNCATEGORISED_CATEGORY_ID)
      .map((category) => ({ id: category.id, name: category.name, isIncome: category.isIncome }));
  },
};

const merchantHistory: AgentTool = {
  name: "merchant_history",
  description:
    "How the person's other transactions from one merchant are categorised: counts by category and by who chose it (manual is the person themselves).",
  inputSchema: {
    type: "object",
    properties: { merchantKey: { type: "string", description: "From pending_transactions." } },
    required: ["merchantKey"],
    additionalProperties: false,
  },
  async run({ db }, input) {
    const key = input.merchantKey;
    if (typeof key !== "string" || key.trim() === "") {
      throw new BadRequest("merchantKey must be a merchant key from pending_transactions");
    }
    const { results } = await db
      .prepare(
        `SELECT c.name AS category, t.category_source AS chosen_by, COUNT(*) AS transactions
         FROM transactions t JOIN categories c ON c.id = t.category_id
         WHERE t.merchant_key = ? AND t.category_source IN ('manual', 'rule', 'agent', 'plaid')
           AND t.category_id != '${UNCATEGORISED_CATEGORY_ID}'
         GROUP BY t.category_id, t.category_source
         ORDER BY CASE t.category_source WHEN 'manual' THEN 0 WHEN 'rule' THEN 1 WHEN 'agent' THEN 2 ELSE 3 END,
           transactions DESC
         LIMIT 20`
      )
      .bind(key)
      .all<{ category: string; chosen_by: string; transactions: number }>();
    return results.map((row) => ({
      category: row.category,
      chosenBy: row.chosen_by === "agent" ? "categoriser" : row.chosen_by,
      transactions: row.transactions,
    }));
  },
};

interface Decision {
  transactionId: string;
  categoryId: string;
  reason: string;
}

function decisions(input: Record<string, unknown>): Decision[] {
  const list = input.decisions;
  if (!Array.isArray(list) || list.length === 0) {
    throw new BadRequest("decisions must be a non-empty list");
  }
  if (list.length > CATEGORISER_BATCH_SIZE) {
    throw new BadRequest(`Send at most ${CATEGORISER_BATCH_SIZE} decisions at once`);
  }
  return list.map((item, index) => {
    if (!isRecord(item)) throw new BadRequest(`decisions[${index}] must be an object`);
    const { transactionId, categoryId, reason } = item;
    if (typeof transactionId !== "string" || typeof categoryId !== "string") {
      throw new BadRequest(`decisions[${index}] needs a transactionId and a categoryId`);
    }
    if (typeof reason !== "string" || reason.trim() === "") {
      throw new BadRequest(`decisions[${index}] needs a short reason`);
    }
    return {
      transactionId,
      categoryId,
      reason: reason.trim().replace(/\s+/g, " ").slice(0, MAX_CATEGORY_REASON_LENGTH),
    };
  });
}

const setCategories: AgentTool = {
  name: "set_categories",
  description:
    "Saves your categories. Each decision names a transaction from pending_transactions, a category id from categories, and a one-line reason. Leave out transactions you cannot place.",
  inputSchema: {
    type: "object",
    properties: {
      decisions: {
        type: "array",
        maxItems: CATEGORISER_BATCH_SIZE,
        items: {
          type: "object",
          properties: {
            transactionId: { type: "string" },
            categoryId: { type: "string" },
            reason: { type: "string", maxLength: MAX_CATEGORY_REASON_LENGTH },
          },
          required: ["transactionId", "categoryId", "reason"],
          additionalProperties: false,
        },
      },
    },
    required: ["decisions"],
    additionalProperties: false,
  },
  async run({ db, runId }, input) {
    const list = decisions(input);
    const allowedCategories = new Set(
      (await listCategories(db))
        .map((category) => category.id)
        .filter((id) => id !== UNCATEGORISED_CATEGORY_ID)
    );
    const unknownCategory = list.find((decision) => !allowedCategories.has(decision.categoryId));
    if (unknownCategory) {
      throw new BadRequest(
        `Unknown category id "${unknownCategory.categoryId}": use an id from categories`
      );
    }
    const ofRun = await itemsOfRun(
      db,
      runId,
      list.map((decision) => decision.transactionId)
    );
    const notOfRun = list.filter((decision) => !ofRun.has(decision.transactionId));
    // The owner or a rule may have decided a row since the run started: those rows are left as
    // they are, which the WHERE clause checks at the moment of writing.
    const writable = list.filter((decision) => ofRun.has(decision.transactionId));
    const results =
      writable.length === 0
        ? []
        : await db.batch(
            writable.map((decision) =>
              db
                .prepare(
                  `UPDATE transactions
               SET category_id = ?, category_source = 'agent', category_reason = ?
               WHERE id = ? AND category_source IN ('plaid', 'none', 'agent')`
                )
                .bind(decision.categoryId, decision.reason, decision.transactionId)
            )
          );
    const saved = results.reduce((total, result) => total + result.meta.changes, 0);
    return {
      saved,
      skipped: list.length - saved,
      ...(notOfRun.length > 0
        ? { notInThisRun: notOfRun.map((decision) => decision.transactionId) }
        : {}),
    };
  },
};

export const CATEGORISER_TOOLS: readonly AgentTool[] = [
  pendingTransactions,
  categories,
  merchantHistory,
  setCategories,
];
