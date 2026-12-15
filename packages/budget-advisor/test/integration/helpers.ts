import { env } from "cloudflare:test";
import { encryptToken } from "../../src/crypto/tokens";
import type { PlaidTransaction } from "../../src/plaid/types";

// Captured once, after the setup file has applied migrations, so `resetLedger` can remove
// categories a test created while keeping the seeded ones.
const seededCategoryIds = (
  await env.DB.prepare("SELECT id FROM categories").all<{ id: string }>()
).results.map((row) => row.id);

/** Clears every data table and restores the seeded categories. Call in `beforeEach`. */
export async function resetLedger(): Promise<void> {
  const placeholders = seededCategoryIds.map(() => "?").join(", ");
  await env.DB.batch([
    env.DB.prepare("DELETE FROM recurring_series"),
    env.DB.prepare("DELETE FROM rule_suggestions"),
    env.DB.prepare("DELETE FROM agent_runs"),
    env.DB.prepare("DELETE FROM advisor_chats"),
    env.DB.prepare("DELETE FROM sync_runs"),
    env.DB.prepare("DELETE FROM liabilities"),
    env.DB.prepare("DELETE FROM investment_transactions"),
    env.DB.prepare("DELETE FROM holdings"),
    env.DB.prepare("DELETE FROM securities"),
    env.DB.prepare("DELETE FROM transactions"),
    env.DB.prepare("DELETE FROM category_rules"),
    env.DB.prepare("DELETE FROM balance_snapshots"),
    env.DB.prepare("DELETE FROM accounts"),
    env.DB.prepare("DELETE FROM institutions"),
    env.DB.prepare(`DELETE FROM categories WHERE id NOT IN (${placeholders})`).bind(
      ...seededCategoryIds
    ),
  ]);
}

let sequence = 0;
function nextId(prefix: string): string {
  sequence += 1;
  return `${prefix}-${sequence}`;
}

export async function seedInstitution(
  overrides: Partial<{ id: string; name: string; status: string; cursor: string | null }> = {}
): Promise<string> {
  const id = overrides.id ?? nextId("inst");
  await env.DB.prepare(
    `INSERT INTO institutions (id, plaid_item_id, name, access_token_encrypted, transactions_cursor, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      `item-${id}`,
      overrides.name ?? "Test Bank",
      "encrypted",
      overrides.cursor ?? null,
      overrides.status ?? "ok",
      "2026-01-01T00:00:00Z"
    )
    .run();
  return id;
}

export async function seedAccount(
  institutionId: string,
  overrides: Partial<{ id: string; type: string; name: string; isHidden: boolean }> = {}
): Promise<string> {
  const id = overrides.id ?? nextId("acct");
  await env.DB.prepare(
    `INSERT INTO accounts (id, institution_id, plaid_account_id, name, type, is_hidden)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      institutionId,
      `plaid-${id}`,
      overrides.name ?? "Checking",
      overrides.type ?? "depository",
      overrides.isHidden ? 1 : 0
    )
    .run();
  return id;
}

export interface SeedTransaction {
  id: string;
  accountId: string;
  postedDate: string;
  amountCents: number;
  merchantName: string | null;
  description: string;
  isPending: boolean;
  plaidCategory: string | null;
  plaidCategoryPrimary: string | null;
  categoryId: string;
  categorySource: "manual" | "rule" | "agent" | "plaid" | "none";
  categoryReason: string | null;
  plaidCategoryConfidence: string | null;
  transferGroupId: string | null;
  notes: string | null;
}

export async function seedTransaction(
  accountId: string,
  overrides: Partial<Omit<SeedTransaction, "accountId">> = {}
): Promise<string> {
  const id = overrides.id ?? nextId("txn");
  const merchantName = overrides.merchantName === undefined ? "Acme" : overrides.merchantName;
  const description = overrides.description ?? "ACME STORE 123";
  await env.DB.prepare(
    `INSERT INTO transactions (id, account_id, plaid_transaction_id, posted_date, amount_cents,
       merchant_name, description, merchant_key, is_pending, plaid_category, plaid_category_primary,
       category_id, category_source, transfer_group_id, notes, category_reason,
       plaid_category_confidence)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      accountId,
      `plaid-${id}`,
      overrides.postedDate ?? "2026-03-15",
      overrides.amountCents ?? -1000,
      merchantName,
      description,
      (merchantName ?? description).trim().toLowerCase(),
      overrides.isPending ? 1 : 0,
      overrides.plaidCategory ?? null,
      overrides.plaidCategoryPrimary ?? null,
      overrides.categoryId ?? "uncategorised",
      overrides.categorySource ?? "none",
      overrides.transferGroupId ?? null,
      overrides.notes ?? null,
      overrides.categoryReason ?? null,
      overrides.plaidCategoryConfidence ?? null
    )
    .run();
  return id;
}

export async function count(table: string): Promise<number> {
  const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>();
  return row?.n ?? 0;
}

/** A normalised Plaid transaction for feeding `applyTransactions`. */
export function plaidTransaction(overrides: Partial<PlaidTransaction> = {}): PlaidTransaction {
  return {
    plaidTransactionId: nextId("ptxn"),
    plaidAccountId: "plaid-acct",
    postedDate: "2026-03-15",
    authorizedDate: null,
    amountCents: -1000,
    merchantName: "Acme",
    description: "ACME STORE 123",
    isPending: false,
    pendingPlaidTransactionId: null,
    plaidCategory: null,
    plaidCategoryPrimary: null,
    plaidCategoryConfidence: null,
    logoUrl: null,
    website: null,
    merchantEntityId: null,
    ...overrides,
  };
}

export async function transactionRow(id: string) {
  return env.DB.prepare("SELECT * FROM transactions WHERE id = ?").bind(id).first<{
    id: string;
    plaid_transaction_id: string;
    amount_cents: number;
    posted_date: string;
    merchant_key: string;
    is_pending: number;
    category_id: string;
    category_source: string;
    transfer_group_id: string | null;
    never_pair: number;
    notes: string | null;
  }>();
}

export async function transactionByPlaidId(plaidId: string) {
  const row = await env.DB.prepare("SELECT id FROM transactions WHERE plaid_transaction_id = ?")
    .bind(plaidId)
    .first<{ id: string }>();
  return row ? transactionRow(row.id) : null;
}

/** An institution with a real encrypted token, as the exchange route would store it. */
export async function seedConnectedInstitution(
  overrides: Partial<{
    id: string;
    cursor: string | null;
    lastSyncedAt: string | null;
    status: string;
  }> = {}
): Promise<string> {
  const id = await seedInstitution({
    id: overrides.id,
    cursor: overrides.cursor,
    status: overrides.status,
  });
  await env.DB.prepare(
    "UPDATE institutions SET access_token_encrypted = ?, last_synced_at = ? WHERE id = ?"
  )
    .bind(
      await encryptToken("access-token", env.TEST_TOKEN_ENCRYPTION_KEY),
      overrides.lastSyncedAt ?? null,
      id
    )
    .run();
  return id;
}

export async function institutionRow(id: string) {
  return env.DB.prepare("SELECT * FROM institutions WHERE id = ?").bind(id).first<{
    id: string;
    status: string;
    transactions_cursor: string | null;
    refetch_requested: number;
    last_synced_at: string | null;
    access_token_encrypted: string | null;
  }>();
}
