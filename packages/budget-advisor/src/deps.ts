import type { LedgerDatabase } from "./ledger/db";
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
  enqueueSync(message: SyncMessage): Promise<void>;
  /** Checks a Plaid webhook's signature. Keeps fetched keys, so the host should create it once. */
  verifyWebhook: WebhookVerifier;
  now(): Date;
}

/** Thrown where Plaid is needed but the host has no Plaid settings. Turned into a 503. */
export class PlaidNotConfigured extends Error {
  constructor() {
    super("Plaid is not set up");
    this.name = "PlaidNotConfigured";
  }
}

export function requirePlaid(deps: BudgetDeps): PlaidAccess {
  if (!deps.plaid) throw new PlaidNotConfigured();
  return deps.plaid;
}
