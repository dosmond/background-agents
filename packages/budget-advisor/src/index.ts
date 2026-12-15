/**
 * Budget: a personal ledger fed by Plaid. A host (the control plane) mounts `createBudgetApi()`
 * behind its own authentication, runs `runSyncJob` from its job queue and
 * `enqueueAllInstitutions` from a daily schedule, and supplies a `BudgetDeps` to each.
 */
export { createBudgetApi } from "./app";
export { ADVISOR_RUNNER_PATHS, createWeeklyBrief } from "./api/advisor";
export { AGENT_RUNNER_PATHS } from "./api/agent-runs";
export { runAgentsJob, type AgentsJobResult, type AgentStepOutcome } from "./agents/jobs";
export { runDetection, type RecurringAlertPush } from "./recurring/store";
export {
  SYNC_TRIGGERS,
  PlaidNotConfigured,
  type AdvisorAccess,
  type BudgetDeps,
  type PlaidAccess,
  type SyncMessage,
  type SyncTrigger,
} from "./deps";
export { SYNC_MAX_RETRIES, SYNC_RETRY_BASE_DELAY_MS } from "./constants";
export {
  enqueueAllInstitutions,
  runSyncJob,
  syncRetryDelayMs,
  type SyncJobOutcome,
} from "./jobs/queue";
export type { LedgerDatabase, LedgerStatement } from "./ledger/db";
export {
  createPlaidClient,
  PLAID_ENVIRONMENTS,
  PLAID_OAUTH_RETURN_PATH,
  PLAID_WEBHOOK_PATH,
  type PlaidClientConfig,
  type PlaidEnvironment,
} from "./plaid/client";
export { createWebhookVerifier, type WebhookVerifier } from "./plaid-webhook";
