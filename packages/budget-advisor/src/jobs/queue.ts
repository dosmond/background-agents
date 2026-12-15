import { SYNC_MAX_RETRIES, SYNC_RETRY_BASE_DELAY_MS } from "../constants";
import type { BudgetDeps, SyncMessage, SyncTrigger } from "../deps";
import { listSyncableInstitutionIds, setInstitutionStatus } from "../ledger/institutions";
import { syncInstitution } from "./sync";

/** What the host's job queue should do with a sync message once it has run. */
export type SyncJobOutcome = "ack" | { retryDelayMs: number };

/**
 * Runs one queued sync. A transient failure is retried with a doubling delay; once the retries
 * are used up, or the failure cannot be fixed by retrying, the institution is marked as in error
 * and the message is dropped. The daily run tries again.
 *
 * `attempts` counts deliveries of this message, starting at 1.
 */
export async function runSyncJob(
  deps: BudgetDeps,
  message: SyncMessage,
  attempts: number
): Promise<SyncJobOutcome> {
  const result = await syncInstitution(deps, message);
  if (result.outcome !== "error") return "ack";
  if (result.retryable && attempts <= SYNC_MAX_RETRIES) {
    return { retryDelayMs: syncRetryDelayMs(attempts) };
  }
  await setInstitutionStatus(deps.db, message.institutionId, "error");
  return "ack";
}

/** The wait before delivery `attempts + 1`. */
export function syncRetryDelayMs(attempts: number): number {
  return SYNC_RETRY_BASE_DELAY_MS * 2 ** (attempts - 1);
}

/** Queues a sync for every institution that has not been disconnected. */
export async function enqueueAllInstitutions(
  deps: BudgetDeps,
  trigger: SyncTrigger
): Promise<number> {
  const ids = await listSyncableInstitutionIds(deps.db);
  for (const institutionId of ids) await deps.enqueueSync({ institutionId, trigger });
  return ids.length;
}
