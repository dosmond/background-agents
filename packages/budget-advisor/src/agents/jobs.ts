import { RECURRING_PUSH_WINDOW_DAYS, RECURRING_REVIEW_MODEL } from "../constants";
import type { BudgetDeps } from "../deps";
import { toIsoDate, type LedgerDatabase } from "../ledger/db";
import { seriesToReview, settleReviewed } from "../recurring/review";
import { alertsToPush, markPushed, runDetection, type DetectionResult } from "../recurring/store";
import { CATEGORISER_MODEL, markReviewed, transactionsToCategorise } from "./categoriser";
import { refreshRuleSuggestions } from "./rule-suggestions";
import {
  agentRunPath,
  createRun,
  failOverdueRuns,
  finishRun,
  runItemIds,
  type AgentRunKind,
  type AgentRunRow,
} from "./runs";

/** What one step of the agents job did, for the host's log. */
export type AgentStepOutcome =
  "started" | "nothing_to_do" | "busy" | "unavailable" | "no_subscription" | "failed";

export interface AgentsJobResult {
  categorise: AgentStepOutcome;
  /** What recurring detection found, or null when it failed (logged). */
  recurring: DetectionResult | null;
  recurringReview: AgentStepOutcome;
  /** Recurring alerts handed to the host to push. */
  pushed: number;
}

/**
 * Budget's agents step. It runs recurring detection over the ledger, which needs no advisor,
 * starts whatever agent runs there is work for (at most one of each kind), and hands new
 * recurring alerts to the host to push. The sync job runs it after a sync brings new or changed
 * transactions, a finished run runs its own follow-up, and the host's daily Budget job runs it
 * so missed charges are noticed on days nothing syncs.
 */
export async function runAgentsJob(deps: BudgetDeps): Promise<AgentsJobResult> {
  let recurring: DetectionResult | null = null;
  try {
    recurring = await runDetection(deps.db, deps.now());
  } catch (error) {
    logFailure("budget.recurring_detection_failed", error);
  }
  let categorise: AgentStepOutcome = "unavailable";
  let recurringReview: AgentStepOutcome = "unavailable";
  if (deps.advisor) {
    await failOverdueRuns(deps.db, deps.now());
    categorise = await startCategoriseRun(deps);
    recurringReview = await startRecurringReviewRun(deps);
  }
  let pushed = 0;
  try {
    pushed = await pushRecurringAlerts(deps);
  } catch (error) {
    logFailure("budget.recurring_push_failed", error);
  }
  return { categorise, recurring, recurringReview, pushed };
}

/** Starts a categorise run for the oldest transactions that need one. */
export async function startCategoriseRun(deps: BudgetDeps): Promise<AgentStepOutcome> {
  return startRun(deps, "categorise", CATEGORISER_MODEL, transactionsToCategorise);
}

/** Starts Claude's review of the oldest recurring series detection found. */
export async function startRecurringReviewRun(deps: BudgetDeps): Promise<AgentStepOutcome> {
  return startRun(deps, "recurring_review", RECURRING_REVIEW_MODEL, (db) => seriesToReview(db));
}

async function startRun(
  deps: BudgetDeps,
  kind: AgentRunKind,
  model: string,
  items: (db: LedgerDatabase) => Promise<string[]>
): Promise<AgentStepOutcome> {
  const { db, advisor } = deps;
  if (!advisor) return "unavailable";
  const ids = await items(db);
  if (ids.length === 0) return "nothing_to_do";
  if (!(await advisor.credential())) return "no_subscription";

  const created = await createRun(db, { kind, model, itemIds: ids, now: deps.now() });
  if (!created) return "busy";
  const { runId, token } = created;
  try {
    await advisor.startRun({ runPath: agentRunPath(runId), token });
  } catch (error) {
    await finishRun(db, runId, { errorCode: "runner_unavailable" }, deps.now());
    console.log(
      JSON.stringify({
        event: "budget.agent_start_failed",
        kind,
        name: error instanceof Error ? error.name : "unknown",
      })
    );
    return "failed";
  }
  console.log(JSON.stringify({ event: "budget.agent_started", kind, runId, items: ids.length }));
  return "started";
}

/**
 * Hands recurring alerts that were never pushed to the host, which sends them as the owner's
 * preferences allow. They are marked pushed even when sending fails, so a broken push service
 * never builds a backlog that arrives all at once later; the alerts still show in the app.
 */
export async function pushRecurringAlerts(deps: BudgetDeps): Promise<number> {
  if (!deps.notify) return 0;
  const now = deps.now();
  const pushes = await alertsToPush(deps.db, toIsoDate(now), RECURRING_PUSH_WINDOW_DAYS);
  if (pushes.length === 0) return 0;
  try {
    await deps.notify(pushes);
  } catch (error) {
    logFailure("budget.recurring_push_failed", error);
  }
  await markPushed(
    deps.db,
    pushes.map((push) => push.alertId),
    now
  );
  return pushes.length;
}

function logFailure(event: string, error: unknown): void {
  console.log(JSON.stringify({ event, name: error instanceof Error ? error.name : "unknown" }));
}

/**
 * What follows a finished run. A finished categorise run marks its transactions as looked at
 * (so a row it left out is not sent again), refreshes the rule suggestions, and starts the next
 * run while transactions still wait. A finished review passes the series it left undecided to
 * the owner, pushes the new-subscription alerts it raised, and starts the next batch. A failed
 * run marks nothing: the next agents step, after a sync or the daily one, retries its items.
 */
export async function afterRunFinished(deps: BudgetDeps, run: AgentRunRow): Promise<void> {
  const finished = await deps.db
    .prepare("SELECT status FROM agent_runs WHERE id = ?")
    .bind(run.id)
    .first<{ status: string }>();
  if (finished?.status !== "done") return;
  if (run.kind === "categorise") {
    await markReviewed(deps.db, await runItemIds(deps.db, run.id));
    await refreshRuleSuggestions(deps.db, deps.now());
    await startCategoriseRun(deps);
    return;
  }
  await settleReviewed(deps.db, run.id, deps.now());
  await pushRecurringAlerts(deps);
  await startRecurringReviewRun(deps);
}
