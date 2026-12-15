import type {
  PlaidHolding,
  PlaidInvestmentTransaction,
  PlaidLiability,
  PlaidSecurity,
} from "../plaid/types";
import {
  newId,
  placeholders,
  queryByIds,
  runInBatches,
  type LedgerDatabase,
  type LedgerStatement,
} from "./db";

/** Inserts or refreshes securities and returns ledger ids keyed by Plaid security id. */
export async function upsertSecurities(
  db: LedgerDatabase,
  securities: PlaidSecurity[]
): Promise<Map<string, string>> {
  await runInBatches(
    db,
    securities.map((security) =>
      db
        .prepare(
          `INSERT INTO securities (id, plaid_security_id, name, ticker, type) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (plaid_security_id) DO UPDATE SET
             name = excluded.name, ticker = excluded.ticker, type = excluded.type`
        )
        .bind(newId(), security.plaidSecurityId, security.name, security.ticker, security.type)
    )
  );
  const rows = await queryByIds<{ id: string; plaid_security_id: string }>(
    db,
    securities.map((security) => security.plaidSecurityId),
    (ids) =>
      db
        .prepare(
          `SELECT id, plaid_security_id FROM securities
           WHERE plaid_security_id IN (${placeholders(ids.length)})`
        )
        .bind(...ids)
  );
  return new Map(rows.map((row) => [row.plaid_security_id, row.id]));
}

/**
 * Replaces the day's holdings for the given accounts, so a position sold today does not linger
 * in today's snapshot. Earlier days are untouched.
 */
export async function replaceHoldings(
  db: LedgerDatabase,
  accountIds: Map<string, string>,
  securityIds: Map<string, string>,
  holdings: PlaidHolding[],
  asOfDate: string
): Promise<void> {
  const statements: LedgerStatement[] = [...accountIds.values()].map((accountId) =>
    db
      .prepare("DELETE FROM holdings WHERE account_id = ? AND as_of_date = ?")
      .bind(accountId, asOfDate)
  );
  for (const holding of holdings) {
    const accountId = accountIds.get(holding.plaidAccountId);
    const securityId = securityIds.get(holding.plaidSecurityId);
    if (!accountId || !securityId) continue;
    statements.push(
      db
        .prepare(
          `INSERT INTO holdings (account_id, security_id, as_of_date, quantity, price_cents,
             value_cents, cost_basis_cents)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (account_id, security_id, as_of_date) DO UPDATE SET
             quantity = excluded.quantity, price_cents = excluded.price_cents,
             value_cents = excluded.value_cents, cost_basis_cents = excluded.cost_basis_cents`
        )
        .bind(
          accountId,
          securityId,
          asOfDate,
          holding.quantity,
          holding.priceCents,
          holding.valueCents,
          holding.costBasisCents
        )
    );
  }
  await runInBatches(db, statements);
}

/** Inserts or refreshes investment transactions. The transfer marking is never overwritten. */
export async function upsertInvestmentTransactions(
  db: LedgerDatabase,
  accountIds: Map<string, string>,
  securityIds: Map<string, string>,
  transactions: PlaidInvestmentTransaction[]
): Promise<void> {
  const statements: LedgerStatement[] = [];
  for (const row of transactions) {
    const accountId = accountIds.get(row.plaidAccountId);
    if (!accountId) continue;
    statements.push(
      db
        .prepare(
          `INSERT INTO investment_transactions (id, account_id, plaid_investment_transaction_id,
             security_id, date, type, subtype, quantity, amount_cents, fees_cents, name)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (plaid_investment_transaction_id) DO UPDATE SET
             account_id = excluded.account_id, security_id = excluded.security_id,
             date = excluded.date, type = excluded.type, subtype = excluded.subtype,
             quantity = excluded.quantity, amount_cents = excluded.amount_cents,
             fees_cents = excluded.fees_cents, name = excluded.name`
        )
        .bind(
          newId(),
          accountId,
          row.plaidInvestmentTransactionId,
          row.plaidSecurityId ? (securityIds.get(row.plaidSecurityId) ?? null) : null,
          row.date,
          row.type,
          row.subtype,
          row.quantity,
          row.amountCents,
          row.feesCents,
          row.name
        )
    );
  }
  await runInBatches(db, statements);
}

export async function upsertLiabilities(
  db: LedgerDatabase,
  accountIds: Map<string, string>,
  liabilities: PlaidLiability[],
  now: Date
): Promise<void> {
  const statements: LedgerStatement[] = [];
  for (const liability of liabilities) {
    const accountId = accountIds.get(liability.plaidAccountId);
    if (!accountId) continue;
    statements.push(
      db
        .prepare(
          `INSERT INTO liabilities (account_id, kind, apr_bps, minimum_payment_cents, next_due_date,
             last_statement_balance_cents, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (account_id) DO UPDATE SET
             kind = excluded.kind, apr_bps = excluded.apr_bps,
             minimum_payment_cents = excluded.minimum_payment_cents,
             next_due_date = excluded.next_due_date,
             last_statement_balance_cents = excluded.last_statement_balance_cents,
             updated_at = excluded.updated_at`
        )
        .bind(
          accountId,
          liability.kind,
          liability.aprBps,
          liability.minimumPaymentCents,
          liability.nextDueDate,
          liability.lastStatementBalanceCents,
          now.toISOString()
        )
    );
  }
  await runInBatches(db, statements);
}

/**
 * Records today's balance for every account of an institution that has one. The last write of a
 * day wins.
 */
export async function snapshotBalances(
  db: LedgerDatabase,
  institutionId: string,
  asOfDate: string
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO balance_snapshots (account_id, as_of_date, balance_cents)
       SELECT id, ?, current_balance_cents FROM accounts
       WHERE institution_id = ? AND current_balance_cents IS NOT NULL
       ON CONFLICT (account_id, as_of_date) DO UPDATE SET balance_cents = excluded.balance_cents`
    )
    .bind(asOfDate, institutionId)
    .run();
}
