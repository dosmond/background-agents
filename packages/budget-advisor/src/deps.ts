import type { LedgerDatabase } from "./ledger/db";
import type { RecurringAlertPush } from "./recurring/store";
import type { WebhookVerifier } from "./plaid-webhook";
import type { PlaidEnvironment } from "./plaid/client";
import type { PlaidClient } from "./plaid/types";

/** What started a sync. */
export const SYNC_TRIGGERS = ["initial", "webhook", "cron", "manual"] as const;
export type SyncTrigger = (typeof SYNC_TRIGGERS)[number];

/** One queued sync of one institution. */
export interface SyncMessage {
  institutionId: string;
  trigger: SyncTrigger;
  /**
   * Also fetch holdings and investment transactions on a webhook run, which otherwise fetches
   * transactions only. Set when the webhook was about investments.
   */
  includeInvestments?: boolean;
}

/** A Plaid client and the key that encrypts its access tokens at rest. There is no use for one without the other. */
export interface PlaidAccess {
  client: PlaidClient;
  /** Which Plaid the client talks to. Test-only routes exist on the sandbox alone. */
  environment: PlaidEnvironment;
  /** Base64 of 32 random bytes. */
  tokenEncryptionKey: string;
}

/**
 * What answers the advisor's questions: a runner that runs Claude on the owner's subscription
 * with only the ledger's tools (packages/modal-infra/src/budget_advisor). The host supplies it.
 */
export interface AdvisorAccess {
  /**
   * Asks the runner to work on an advisor turn or an agent run. `runPath` is the run's base path
   * (`/budget/advisor/turns/:id` or `/budget/agent-runs/:id`), whose routes the runner calls
   * back with `token`. Resolves once the runner has accepted the run.
   */
  startRun(run: { runPath: string; token: string }): Promise<void>;
  /** The owner's Claude subscription token, or null when there is none to use. */
  credential(): Promise<string | null>;
  /** The Claude model the advisor's chat asks for. Agent runs name their own. */
  model: string;
}

/**
 * Everything Budget reaches outside itself. The host builds one per request (or per job) and
 * passes it as the Hono app's environment, so the package never reads a host's settings or
 * bindings directly.
 */
export interface BudgetDeps {
  db: LedgerDatabase;
  /**
   * Null when the host has no Plaid settings. Reading the ledger still works; anything that has
   * to talk to Plaid answers 503 with code `plaid_not_configured`.
   */
  plaid: PlaidAccess | null;
  /** Null when the host cannot run the advisor. Everything else still works. */
  advisor: AdvisorAccess | null;
  enqueueSync(message: SyncMessage): Promise<void>;
  /** Checks a Plaid webhook's signature. Keeps fetched keys, so the host should create it once. */
  verifyWebhook: WebhookVerifier;
  /**
   * Sends recurring alerts to the owner's devices as push notifications, honouring their
   * preferences for each kind. Absent when the host cannot push; the alerts still show in the app.
   */
  notify?(pushes: readonly RecurringAlertPush[]): Promise<void>;
  now(): Date;
}

/** Thrown where Plaid is needed but the host has no Plaid settings. Turned into a 503. */
export class PlaidNotConfigured extends Error {
  constructor() {
    super("Plaid is not set up");
    this.name = "PlaidNotConfigured";
  }
}

/** Thrown where the advisor is needed but the host cannot run it. Turned into a 503. */
export class AdvisorNotConfigured extends Error {
  constructor() {
    super("The advisor is not set up on this deployment");
    this.name = "AdvisorNotConfigured";
  }
}

export function requireAdvisor(deps: BudgetDeps): AdvisorAccess {
  if (!deps.advisor) throw new AdvisorNotConfigured();
  return deps.advisor;
}

export function requirePlaid(deps: BudgetDeps): PlaidAccess {
  if (!deps.plaid) throw new PlaidNotConfigured();
  return deps.plaid;
}
