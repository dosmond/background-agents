import { newTurnToken, sha256Hex } from "../advisor/store";
import { AGENT_RUN_DEADLINE_MS } from "../constants";
import { chunk, ID_CHUNK_SIZE, newId, runInBatches, type LedgerDatabase } from "../ledger/db";

/**
 * Agent runs: one call of the advisor's runner for a job of Budget's own, such as categorising
 * new transactions. A run is started with a token that opens that run only, until it finishes or
 * its deadline passes, exactly like an advisor turn (advisor/store.ts).
 */

export const AGENT_RUN_KINDS = ["categorise", "recurring_review"] as const;
export type AgentRunKind = (typeof AGENT_RUN_KINDS)[number];

export type AgentRunStatus = "pending" | "running" | "done" | "failed";

export interface AgentRunRow {
  id: string;
  kind: AgentRunKind;
  model: string;
  status: AgentRunStatus;
  token_hash: string | null;
  deadline_at: string;
  summary: string | null;
  error_code: string | null;
  created_at: string;
  finished_at: string | null;
}

const OPEN_STATUSES = "('pending', 'running')";

/** The path the runner calls back on for a run: its context, tools and finish routes sit below it. */
export function agentRunPath(runId: string): string {
  return `/budget/agent-runs/${runId}`;
}

/**
 * Creates a pending run with the items it may act on, and returns its id and the runner's token,
 * or null when a run of the same kind is already open: at most one is open at a time, which a
 * single statement checks so two callers at once cannot both start one. The token itself is
 * never stored, only its hash.
 */
export async function createRun(
  db: LedgerDatabase,
  run: { kind: AgentRunKind; model: string; itemIds: readonly string[]; now: Date }
): Promise<{ runId: string; token: string } | null> {
  const runId = newId();
  const { token, hash } = await newTurnToken();
  const created = await db
    .prepare(
      `INSERT INTO agent_runs (id, kind, model, status, token_hash, deadline_at, created_at)
       SELECT ?1, ?2, ?3, 'pending', ?4, ?5, ?6
       WHERE NOT EXISTS (SELECT 1 FROM agent_runs WHERE kind = ?2 AND status IN ${OPEN_STATUSES})`
    )
    .bind(
      runId,
      run.kind,
      run.model,
      hash,
      new Date(run.now.getTime() + AGENT_RUN_DEADLINE_MS).toISOString(),
      run.now.toISOString()
    )
    .run();
  if (created.meta.changes === 0) return null;
  await runInBatches(
    db,
    run.itemIds.map((itemId) =>
      db.prepare("INSERT INTO agent_run_items (run_id, item_id) VALUES (?, ?)").bind(runId, itemId)
    )
  );
  return { runId, token };
}

export async function getRun(db: LedgerDatabase, runId: string): Promise<AgentRunRow | null> {
  return db.prepare("SELECT * FROM agent_runs WHERE id = ?").bind(runId).first<AgentRunRow>();
}

/** The open run the token belongs to, or null. */
export async function authorizeRun(
  db: LedgerDatabase,
  runId: string,
  token: string,
  now: Date
): Promise<AgentRunRow | null> {
  const run = await getRun(db, runId);
  if (!run || run.token_hash === null) return null;
  if (run.status !== "pending" && run.status !== "running") return null;
  if (run.deadline_at < now.toISOString()) return null;
  return (await sha256Hex(token)) === run.token_hash ? run : null;
}

export async function markRunRunning(db: LedgerDatabase, runId: string): Promise<void> {
  await db
    .prepare("UPDATE agent_runs SET status = 'running' WHERE id = ? AND status = 'pending'")
    .bind(runId)
    .run();
}

/** Closes an open run and forgets its token. Returns false when the run was not open. */
export async function finishRun(
  db: LedgerDatabase,
  runId: string,
  outcome: { summary: string } | { errorCode: string },
  now: Date
): Promise<boolean> {
  const summary = "summary" in outcome ? outcome.summary : null;
  const errorCode = "errorCode" in outcome ? outcome.errorCode : null;
  const result = await db
    .prepare(
      `UPDATE agent_runs
       SET status = ?2, summary = ?3, error_code = ?4, token_hash = NULL, finished_at = ?5
       WHERE id = ?1 AND status IN ${OPEN_STATUSES}`
    )
    .bind(runId, errorCode === null ? "done" : "failed", summary, errorCode, now.toISOString())
    .run();
  return result.meta.changes > 0;
}

/** Marks runs the runner never finished as failed, so a stuck run does not block the next one. */
export async function failOverdueRuns(db: LedgerDatabase, now: Date): Promise<void> {
  await db
    .prepare(
      `UPDATE agent_runs
       SET status = 'failed', error_code = 'timed_out', token_hash = NULL, finished_at = ?1
       WHERE status IN ${OPEN_STATUSES} AND deadline_at < ?1`
    )
    .bind(now.toISOString())
    .run();
}

/** The ids a run was given when it started. */
export async function runItemIds(db: LedgerDatabase, runId: string): Promise<string[]> {
  const { results } = await db
    .prepare("SELECT item_id FROM agent_run_items WHERE run_id = ? ORDER BY rowid")
    .bind(runId)
    .all<{ item_id: string }>();
  return results.map((row) => row.item_id);
}

/** Of `ids`, the ones the run was given. */
export async function itemsOfRun(
  db: LedgerDatabase,
  runId: string,
  ids: readonly string[]
): Promise<Set<string>> {
  const found = new Set<string>();
  for (const part of chunk([...new Set(ids)], ID_CHUNK_SIZE)) {
    const { results } = await db
      .prepare(
        `SELECT item_id FROM agent_run_items
         WHERE run_id = ? AND item_id IN (${part.map(() => "?").join(", ")})`
      )
      .bind(runId, ...part)
      .all<{ item_id: string }>();
    for (const row of results) found.add(row.item_id);
  }
  return found;
}
