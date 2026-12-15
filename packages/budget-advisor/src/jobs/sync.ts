import { runAgentsJob } from "../agents/jobs";
import {
  INVESTMENT_RESYNC_OVERLAP_DAYS,
  MAX_PAGINATION_RESTARTS,
  MAX_SYNC_PAGES,
  PLAID_PAGE_SIZE,
  TRANSACTION_HISTORY_DAYS,
} from "../constants";
import { decryptToken } from "../crypto/tokens";
import type { BudgetDeps, SyncMessage } from "../deps";
import { accountIdsByPlaidId, upsertAccounts } from "../ledger/accounts";
import { categorize } from "../ledger/categorize";
import { addDays, toIsoDate } from "../ledger/db";
import {
  finishSyncRun,
  getInstitution,
  markSynced,
  saveCursor,
  setInstitutionStatus,
  startSyncRun,
} from "../ledger/institutions";
import {
  replaceHoldings,
  snapshotBalances,
  upsertInvestmentTransactions,
  upsertLiabilities,
  upsertSecurities,
} from "../ledger/investments";
import { applyTransactions } from "../ledger/transactions";
import { dissolveBrokenPairs, pairTransfers } from "../ledger/transfers";
import { classifyPlaidError, PlaidError } from "../plaid/errors";
import type { PlaidAccount, PlaidClient, PlaidTransaction } from "../plaid/types";

export type SyncResult =
  | { outcome: "ok" | "needs_repair" | "skipped" }
  /** `retryable` is false when trying again cannot help. */
  | { outcome: "error"; retryable: boolean; errorCode: string };

interface FetchedChanges {
  added: PlaidTransaction[];
  modified: PlaidTransaction[];
  removedIds: string[];
  accounts: PlaidAccount[];
  /** Null when Plaid has no transaction data ready yet. */
  nextCursor: string | null;
}

/**
 * Fetches every page of changes since `startCursor` into memory. If Plaid reports that data
 * changed mid-pagination, the whole loop restarts from `startCursor`.
 */
async function fetchAllChanges(
  plaid: PlaidClient,
  accessToken: string,
  startCursor: string | null
): Promise<FetchedChanges> {
  for (let restarts = 0; ; restarts++) {
    try {
      const changes: FetchedChanges = {
        added: [],
        modified: [],
        removedIds: [],
        accounts: [],
        nextCursor: null,
      };
      let cursor = startCursor;
      for (let pages = 0; pages < MAX_SYNC_PAGES; pages++) {
        const page = await plaid.syncTransactionsPage(accessToken, cursor);
        changes.added.push(...page.added);
        changes.modified.push(...page.modified);
        changes.removedIds.push(...page.removedIds);
        if (page.accounts.length > 0) changes.accounts = page.accounts;
        if (!page.nextCursor) return changes;
        cursor = page.nextCursor;
        changes.nextCursor = cursor;
        if (!page.hasMore) return changes;
      }
      throw new Error(`Transactions sync did not finish within ${MAX_SYNC_PAGES} pages`);
    } catch (error) {
      if (
        classifyPlaidError(error) === "restart_pagination" &&
        restarts < MAX_PAGINATION_RESTARTS
      ) {
        continue;
      }
      throw error;
    }
  }
}

/** Starts Budget's agents for new rows. Their failure must not fail a sync that has finished. */
async function startAgents(deps: BudgetDeps, institutionId: string): Promise<void> {
  try {
    await runAgentsJob(deps);
  } catch (error) {
    console.log(
      JSON.stringify({
        event: "sync.agents_not_started",
        institutionId,
        name: error instanceof Error ? error.name : "unknown",
      })
    );
  }
}

function earliest(dates: Array<string | null>): string | null {
  let result: string | null = null;
  for (const date of dates) if (date && (!result || date < result)) result = date;
  return result;
}

/**
 * Syncs one institution. Every write is safe to repeat and the transactions cursor is saved
 * last, so a run that fails partway can simply be run again.
 *
 * Webhook-triggered runs fetch transactions only, plus investments when `includeInvestments` is
 * set. Initial, cron and manual runs also fetch investment holdings and transactions, and
 * liabilities.
 */
export async function syncInstitution(
  deps: BudgetDeps,
  { institutionId, trigger, includeInvestments = false }: SyncMessage
): Promise<SyncResult> {
  const { db, plaid } = deps;
  if (!plaid) return { outcome: "skipped" };
  const institution = await getInstitution(db, institutionId);
  if (
    !institution ||
    institution.status === "disconnected" ||
    !institution.access_token_encrypted
  ) {
    return { outcome: "skipped" };
  }

  const runId = await startSyncRun(db, institutionId, trigger, deps.now());
  const counts = { added: 0, modified: 0, removed: 0 };

  try {
    const accessToken = await decryptToken(
      institution.access_token_encrypted,
      plaid.tokenEncryptionKey
    );
    const today = toIsoDate(deps.now());
    const item = await plaid.client.getItem(accessToken);
    // The transactions feed lists only the accounts its changes belong to. Without this, an
    // account with nothing new keeps a stale balance, and an Item whose history Plaid has not
    // loaded yet shows no accounts at all.
    await upsertAccounts(db, institutionId, await plaid.client.getAccounts(accessToken));
    const fullRun = trigger !== "webhook";
    const touchedDates: Array<string | null> = [];
    let nextCursor: string | null = null;

    if (item.products.includes("transactions")) {
      // A refetch starts from no cursor, so Plaid sends the whole history again as `added`;
      // the upsert fills columns added since those rows were first stored.
      const refetch = institution.refetch_requested === 1;
      const changes = await fetchAllChanges(
        plaid.client,
        accessToken,
        refetch ? null : institution.transactions_cursor
      );
      if (changes.accounts.length > 0) await upsertAccounts(db, institutionId, changes.accounts);
      const accountIds = await accountIdsByPlaidId(db, institutionId);
      const applied = await applyTransactions(db, accountIds, changes);
      await categorize(db, applied.touchedIds);
      counts.added = applied.added;
      counts.modified = applied.modified;
      counts.removed = applied.removed;
      nextCursor = changes.nextCursor;
      touchedDates.push(...[...changes.added, ...changes.modified].map((row) => row.postedDate));
    }

    if ((fullRun || includeInvestments) && item.products.includes("investments")) {
      const holdings = await plaid.client.getHoldings(accessToken);
      await upsertAccounts(db, institutionId, holdings.accounts);
      const accountIds = await accountIdsByPlaidId(db, institutionId);
      const investmentAccountIds = new Map(
        holdings.accounts
          .map(
            (account) => [account.plaidAccountId, accountIds.get(account.plaidAccountId)] as const
          )
          .filter((entry): entry is readonly [string, string] => entry[1] !== undefined)
      );
      const securityIds = await upsertSecurities(db, holdings.securities);
      await replaceHoldings(db, investmentAccountIds, securityIds, holdings.holdings, today);
      // Counts only: enough to tell an empty answer from Plaid apart from rows dropped here.
      console.log(
        JSON.stringify({
          event: "sync.holdings",
          institutionId,
          accounts: holdings.accounts.length,
          securities: holdings.securities.length,
          holdings: holdings.holdings.length,
          stored: holdings.holdings.filter(
            (holding) =>
              investmentAccountIds.has(holding.plaidAccountId) &&
              securityIds.has(holding.plaidSecurityId)
          ).length,
        })
      );

      // No cursor exists for investment transactions: refetch an overlapping window and upsert.
      const fullHistory = trigger === "initial" || !institution.last_synced_at;
      const startDate = fullHistory
        ? addDays(today, -TRANSACTION_HISTORY_DAYS)
        : addDays(institution.last_synced_at!.slice(0, 10), -INVESTMENT_RESYNC_OVERLAP_DAYS);
      for (let offset = 0, pages = 0; pages < MAX_SYNC_PAGES; pages++) {
        const page = await plaid.client.getInvestmentTransactionsPage(accessToken, {
          startDate,
          endDate: today,
          offset,
        });
        const pageSecurityIds = await upsertSecurities(db, page.securities);
        await upsertInvestmentTransactions(db, accountIds, pageSecurityIds, page.transactions);
        touchedDates.push(...page.transactions.map((row) => row.date));
        offset += page.transactions.length;
        if (page.transactions.length < PLAID_PAGE_SIZE || offset >= page.total) break;
      }
    }

    if (fullRun && item.products.includes("liabilities")) {
      const liabilities = await plaid.client.getLiabilities(accessToken);
      await upsertLiabilities(
        db,
        await accountIdsByPlaidId(db, institutionId),
        liabilities,
        deps.now()
      );
    }

    await dissolveBrokenPairs(db);
    const since = earliest(touchedDates);
    if (since) await pairTransfers(db, since);
    await snapshotBalances(db, institutionId, today);

    // Last, so that a failure anywhere above replays the same changes on the next run.
    if (nextCursor) await saveCursor(db, institutionId, nextCursor);
    await markSynced(db, institutionId, deps.now());
    await finishSyncRun(db, runId, { outcome: "ok", ...counts, now: deps.now() });
    if (counts.added + counts.modified > 0) await startAgents(deps, institutionId);
    console.log(
      JSON.stringify({
        event: "sync.ok",
        institutionId,
        trigger,
        refetched: institution.refetch_requested === 1 && nextCursor !== null,
        ...counts,
      })
    );
    return { outcome: "ok" };
  } catch (error) {
    const kind = classifyPlaidError(error);
    const errorCode = error instanceof PlaidError ? error.errorCode : "INTERNAL_ERROR";
    // Never log or store the error message of a non-Plaid error: it could contain ledger data.
    const errorMessage =
      error instanceof PlaidError ? error.message : "Unexpected error during sync";

    if (kind === "needs_repair") {
      await setInstitutionStatus(db, institutionId, "needs_repair");
      await finishSyncRun(db, runId, {
        outcome: "needs_repair",
        errorCode,
        errorMessage,
        now: deps.now(),
      });
      console.log(
        JSON.stringify({ event: "sync.needs_repair", institutionId, trigger, errorCode })
      );
      return { outcome: "needs_repair" };
    }

    await finishSyncRun(db, runId, { outcome: "error", errorCode, errorMessage, now: deps.now() });
    console.log(JSON.stringify({ event: "sync.error", institutionId, trigger, errorCode }));
    // An unexpected error may be transient (a database hiccup), so it is retried too.
    const retryable = !(error instanceof PlaidError) || kind !== "fatal";
    return { outcome: "error", retryable, errorCode };
  }
}
