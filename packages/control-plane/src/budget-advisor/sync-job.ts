/**
 * The `budget.sync` job: one institution's Plaid sync, retried on Budget's own schedule.
 */

import { runSyncJob, SYNC_TRIGGERS, type SyncMessage } from "@open-inspect/budget-advisor";
import { z } from "zod";
import type { JobDelivery, JobDeps, JobOutcome } from "../jobs";
import { budgetDeps } from "./deps";

export const budgetSyncJobSchema: z.ZodType<SyncMessage> = z
  .object({
    institutionId: z.string().min(1),
    trigger: z.enum(SYNC_TRIGGERS),
    includeInvestments: z.boolean().optional(),
  })
  .strict();

export async function handleBudgetSyncJob(
  payload: SyncMessage,
  delivery: JobDelivery,
  { env, db, log }: JobDeps
): Promise<JobOutcome> {
  const deps = budgetDeps(env, db);
  if (!deps) {
    log.warn("Dropping a Budget sync on a deployment without Budget", {
      event: "budget.sync_skipped",
      reason: "budget_not_configured",
    });
    return "ack";
  }
  const outcome = await runSyncJob(deps, payload, delivery.attempts);
  return outcome === "ack" ? "ack" : { retry: true, delayMs: outcome.retryDelayMs };
}
