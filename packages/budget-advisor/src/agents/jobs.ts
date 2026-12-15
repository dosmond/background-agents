import type { BudgetDeps } from "../deps";
import { CATEGORISER_MODEL, markReviewed, transactionsToCategorise } from "./categoriser";
import { refreshRuleSuggestions } from "./rule-suggestions";
import {
  agentRunPath,
  createRun,
  failOverdueRuns,
  finishRun,
  runItemIds,
  type AgentRunRow,
} from "./runs";

/** What one step of the agents job did, for the host's log. */
export type AgentStepOutcome =
  "started" | "nothing_to_do" | "busy" | "unavailable" | "no_subscription" | "failed";

export interface AgentsJobResult {
  categorise: AgentStepOutcome;
}

/**
 * Budget's agents step: starts whatever agent runs there is work for, at most one of each kind.
 * The sync job runs it after a sync brings new or changed transactions, a finished categorise run
 * runs it while transactions still wait, and the host's daily Budget job runs it as a safety net.
 */
export async function runAgentsJob(deps: BudgetDeps): Promise<AgentsJobResult> {
  if (!deps.advisor) return { categorise: "unavailable" };
  await failOverdueRuns(deps.db, deps.now());
  return { categorise: await startCategoriseRun(deps) };
}

/** Starts a categorise run for the oldest transactions that need one. */
export async function startCategoriseRun(deps: BudgetDeps): Promise<AgentStepOutcome> {
  const { db, advisor } = deps;
  if (!advisor) return "unavailable";
  const ids = await transactionsToCategorise(db);
  if (ids.length === 0) return "nothing_to_do";
  if (!(await advisor.credential())) return "no_subscription";

  const created = await createRun(db, {
    kind: "categorise",
    model: CATEGORISER_MODEL,
    itemIds: ids,
    now: deps.now(),
  });
  if (!created) return "busy";
  const { runId, token } = created;
  try {
    await advisor.startRun({ runPath: agentRunPath(runId), token });
  } catch (error) {
    await finishRun(db, runId, { errorCode: "runner_unavailable" }, deps.now());
    console.log(
      JSON.stringify({
        event: "budget.agent_start_failed",
        kind: "categorise",
        name: error instanceof Error ? error.name : "unknown",
      })
    );
    return "failed";
  }
  console.log(
    JSON.stringify({ event: "budget.agent_started", kind: "categorise", runId, items: ids.length })
  );
  return "started";
}

/**
 * What follows a finished run. A categorise run that finished marks its transactions as looked
 * at (so a row it left out is not sent again), refreshes the rule suggestions, and starts the
 * next run while transactions still wait. A failed run marks nothing: the next agents step,
 * after a sync or the daily one, retries its rows.
 */
export async function afterRunFinished(deps: BudgetDeps, run: AgentRunRow): Promise<void> {
  if (run.kind !== "categorise") return;
  const finished = await deps.db
    .prepare("SELECT status FROM agent_runs WHERE id = ?")
    .bind(run.id)
    .first<{ status: string }>();
  if (finished?.status !== "done") return;
  await markReviewed(deps.db, await runItemIds(deps.db, run.id));
  await refreshRuleSuggestions(deps.db, deps.now());
  await startCategoriseRun(deps);
}
