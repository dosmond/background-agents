import type { AccountType, PlaidAccount } from "../plaid/types";
import { newId, runInBatches, type LedgerDatabase } from "./db";

export interface AccountRow {
  id: string;
  institution_id: string;
  plaid_account_id: string;
  name: string;
  official_name: string | null;
  type: AccountType;
  subtype: string | null;
  mask: string | null;
  current_balance_cents: number | null;
  available_balance_cents: number | null;
  is_hidden: number;
}

/**
 * Inserts or refreshes accounts from Plaid. The owner's `is_hidden` choice is never overwritten.
 * A balance Plaid omits leaves the stored balance as it was.
 */
export async function upsertAccounts(
  db: LedgerDatabase,
  institutionId: string,
  accounts: PlaidAccount[]
): Promise<void> {
  const statements = accounts.map((account) =>
    db
      .prepare(
        `INSERT INTO accounts (id, institution_id, plaid_account_id, name, official_name, type,
           subtype, mask, current_balance_cents, available_balance_cents)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (plaid_account_id) DO UPDATE SET
           name = excluded.name,
           official_name = excluded.official_name,
           type = excluded.type,
           subtype = excluded.subtype,
           mask = excluded.mask,
           current_balance_cents =
             COALESCE(excluded.current_balance_cents, accounts.current_balance_cents),
           available_balance_cents = excluded.available_balance_cents`
      )
      .bind(
        newId(),
        institutionId,
        account.plaidAccountId,
        account.name,
        account.officialName,
        account.type,
        account.subtype,
        account.mask,
        account.currentBalanceCents,
        account.availableBalanceCents
      )
  );
  await runInBatches(db, statements);
}

/** Maps Plaid account ids to ledger account ids for one institution. */
export async function accountIdsByPlaidId(
  db: LedgerDatabase,
  institutionId: string
): Promise<Map<string, string>> {
  const { results } = await db
    .prepare("SELECT id, plaid_account_id FROM accounts WHERE institution_id = ?")
    .bind(institutionId)
    .all<{ id: string; plaid_account_id: string }>();
  return new Map(results.map((row) => [row.plaid_account_id, row.id]));
}

export async function listAccounts(db: LedgerDatabase): Promise<AccountRow[]> {
  const { results } = await db
    .prepare("SELECT * FROM accounts ORDER BY institution_id, name, id")
    .all<AccountRow>();
  return results;
}

/** Returns false when no such account exists. */
export async function setAccountHidden(
  db: LedgerDatabase,
  id: string,
  isHidden: boolean
): Promise<boolean> {
  const result = await db
    .prepare("UPDATE accounts SET is_hidden = ? WHERE id = ?")
    .bind(isHidden ? 1 : 0, id)
    .run();
  return result.meta.changes > 0;
}
