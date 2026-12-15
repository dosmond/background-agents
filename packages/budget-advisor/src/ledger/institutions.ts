import type { SyncTrigger } from "../deps";
import { newId, type LedgerDatabase } from "./db";

export type InstitutionStatus = "ok" | "needs_repair" | "error" | "disconnected";
export type SyncOutcome = "ok" | "needs_repair" | "error";

export interface InstitutionRow {
  id: string;
  plaid_item_id: string;
  name: string;
  access_token_encrypted: string | null;
  transactions_cursor: string | null;
  /** 1 when the next sync must start from the beginning of the history, ignoring the cursor. */
  refetch_requested: number;
  status: InstitutionStatus;
  last_synced_at: string | null;
  created_at: string;
}

export interface SyncRunRow {
  id: string;
  institution_id: string;
  triggered_by: SyncTrigger;
  started_at: string;
  finished_at: string | null;
  outcome: SyncOutcome | null;
  added: number;
  modified: number;
  removed: number;
  error_code: string | null;
  error_message: string | null;
}

/**
 * Stores a newly connected institution. Connecting the same Plaid Item again replaces its token
 * and reactivates the existing row, so a slot is never counted twice.
 */
export async function createInstitution(
  db: LedgerDatabase,
  input: { plaidItemId: string; name: string; accessTokenEncrypted: string; now: Date }
): Promise<string> {
  await db
    .prepare(
      `INSERT INTO institutions (id, plaid_item_id, name, access_token_encrypted, status, created_at)
       VALUES (?, ?, ?, ?, 'ok', ?)
       ON CONFLICT (plaid_item_id) DO UPDATE SET
         name = excluded.name,
         access_token_encrypted = excluded.access_token_encrypted,
         status = 'ok'`
    )
    .bind(
      newId(),
      input.plaidItemId,
      input.name,
      input.accessTokenEncrypted,
      input.now.toISOString()
    )
    .run();
  const row = await db
    .prepare("SELECT id FROM institutions WHERE plaid_item_id = ?")
    .bind(input.plaidItemId)
    .first<{ id: string }>();
  if (!row) throw new Error("Institution was not stored");
  return row.id;
}

export function getInstitution(db: LedgerDatabase, id: string): Promise<InstitutionRow | null> {
  return db.prepare("SELECT * FROM institutions WHERE id = ?").bind(id).first<InstitutionRow>();
}

export function getInstitutionByItemId(
  db: LedgerDatabase,
  plaidItemId: string
): Promise<InstitutionRow | null> {
  return db
    .prepare("SELECT * FROM institutions WHERE plaid_item_id = ?")
    .bind(plaidItemId)
    .first<InstitutionRow>();
}

export async function listInstitutions(db: LedgerDatabase): Promise<InstitutionRow[]> {
  const { results } = await db
    .prepare("SELECT * FROM institutions ORDER BY created_at, id")
    .all<InstitutionRow>();
  return results;
}

/** Institution ids the daily run should sync: everything that has not been disconnected. */
export async function listSyncableInstitutionIds(db: LedgerDatabase): Promise<string[]> {
  const { results } = await db
    .prepare("SELECT id FROM institutions WHERE status != 'disconnected' ORDER BY created_at, id")
    .all<{ id: string }>();
  return results.map((row) => row.id);
}

export async function setInstitutionStatus(
  db: LedgerDatabase,
  id: string,
  status: InstitutionStatus
): Promise<void> {
  await db.prepare("UPDATE institutions SET status = ? WHERE id = ?").bind(status, id).run();
}

/** Saves the cursor the next sync starts from, which also completes any requested refetch. */
export async function saveCursor(db: LedgerDatabase, id: string, cursor: string): Promise<void> {
  await db
    .prepare("UPDATE institutions SET transactions_cursor = ?, refetch_requested = 0 WHERE id = ?")
    .bind(cursor, id)
    .run();
}

export async function markSynced(db: LedgerDatabase, id: string, now: Date): Promise<void> {
  await db
    .prepare("UPDATE institutions SET status = 'ok', last_synced_at = ? WHERE id = ?")
    .bind(now.toISOString(), id)
    .run();
}

/**
 * Marks an institution disconnected and forgets its token. The row stays, because a Plaid slot
 * is not returned when an Item is removed. Without `keepHistory`, its accounts and everything
 * under them are deleted.
 */
export async function disconnectInstitution(
  db: LedgerDatabase,
  id: string,
  options: { keepHistory: boolean }
): Promise<void> {
  const statements = [
    db
      .prepare(
        `UPDATE institutions
         SET status = 'disconnected', access_token_encrypted = NULL, transactions_cursor = NULL
         WHERE id = ?`
      )
      .bind(id),
  ];
  if (!options.keepHistory) {
    statements.push(db.prepare("DELETE FROM accounts WHERE institution_id = ?").bind(id));
  }
  await db.batch(statements);
}

export async function startSyncRun(
  db: LedgerDatabase,
  institutionId: string,
  trigger: SyncTrigger,
  now: Date
): Promise<string> {
  const id = newId();
  await db
    .prepare(
      "INSERT INTO sync_runs (id, institution_id, triggered_by, started_at) VALUES (?, ?, ?, ?)"
    )
    .bind(id, institutionId, trigger, now.toISOString())
    .run();
  return id;
}

export async function finishSyncRun(
  db: LedgerDatabase,
  id: string,
  result: {
    outcome: SyncOutcome;
    added?: number;
    modified?: number;
    removed?: number;
    errorCode?: string | null;
    errorMessage?: string | null;
    now: Date;
  }
): Promise<void> {
  await db
    .prepare(
      `UPDATE sync_runs
       SET finished_at = ?, outcome = ?, added = ?, modified = ?, removed = ?,
           error_code = ?, error_message = ?
       WHERE id = ?`
    )
    .bind(
      result.now.toISOString(),
      result.outcome,
      result.added ?? 0,
      result.modified ?? 0,
      result.removed ?? 0,
      result.errorCode ?? null,
      result.errorMessage ?? null,
      id
    )
    .run();
}

/** The most recent sync run for each institution, keyed by institution id. */
export async function latestSyncRuns(db: LedgerDatabase): Promise<Map<string, SyncRunRow>> {
  const { results } = await db
    .prepare(
      `SELECT r.* FROM sync_runs r
       WHERE r.started_at = (
         SELECT MAX(r2.started_at) FROM sync_runs r2 WHERE r2.institution_id = r.institution_id
       )
       ORDER BY r.id`
    )
    .all<SyncRunRow>();
  return new Map(results.map((row) => [row.institution_id, row]));
}
