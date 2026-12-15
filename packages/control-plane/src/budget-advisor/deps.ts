/**
 * What the control plane hands Budget (packages/budget-advisor): its database, Plaid, the job
 * queue, push notifications and a clock, built from the deployment's settings. "Budget" here is the personal
 * ledger app, not a session's spending cap (session/budget-authorization.ts).
 */

import {
  createPlaidClient,
  createWebhookVerifier,
  PLAID_ENVIRONMENTS,
  PLAID_OAUTH_RETURN_PATH,
  PLAID_WEBHOOK_PATH,
  type BudgetDeps,
  type PlaidAccess,
  type PlaidEnvironment,
} from "@open-inspect/budget-advisor";
import type { SqlDatabase } from "../db/sql-database";
import type { Env } from "../types";
import { budgetAdvisorAccess } from "./advisor";
import { notifyBudgetOwner } from "./notify";

/**
 * Daily at 10:00 UTC: queue a full sync of every connected Budget institution, a safety net
 * for webhooks Plaid did not send and the run that records each day's balances.
 */
export const BUDGET_DAILY_SYNC_CRON = "0 10 * * *";

/**
 * Mondays at 14:00 UTC, Monday morning across the US: start the week's Budget brief, which covers
 * the week before.
 */
export const BUDGET_WEEKLY_BRIEF_CRON = "0 14 * * 1";

/** Plaid's environment when `PLAID_ENV` is unset. Real bank data needs it set explicitly. */
const DEFAULT_PLAID_ENVIRONMENT: PlaidEnvironment = "sandbox";

// One per isolate, so a Plaid verification key fetched for one webhook serves the next.
const verifyWebhook = createWebhookVerifier();

/** Budget's dependencies on this deployment, or null when it has no Budget database. */
/** `db` is the control plane's own database, where the owner's Claude subscription is kept. */
export function budgetDeps(env: Env, db: SqlDatabase): BudgetDeps | null {
  const budgetDb = env.BUDGET_DB;
  if (!budgetDb) return null;
  return {
    db: budgetDb,
    plaid: budgetPlaidAccess(env),
    advisor: budgetAdvisorAccess(env, db),
    enqueueSync: (payload) => env.JOBS.send({ kind: "budget.sync", payload }),
    verifyWebhook,
    now: () => new Date(),
    notify: (pushes) =>
      notifyBudgetOwner(
        {
          db,
          // Bound so a Worker's global fetch is not called with a foreign `this`.
          fetch: (input, init) => fetch(input, init),
          expoAccessToken: env.EXPO_ACCESS_TOKEN,
        },
        pushes
      ),
  };
}

/**
 * Plaid as the settings describe it, or null when any part is missing: the client id, the
 * secret, the token key, and the two public URLs Plaid is given (the control plane's, for
 * webhooks; the web app's, for a bank's sign-in to return to).
 */
export function budgetPlaidAccess(env: Env): PlaidAccess | null {
  const clientId = present(env.PLAID_CLIENT_ID);
  const secret = present(env.PLAID_SECRET);
  const tokenEncryptionKey = present(env.BUDGET_TOKEN_ENCRYPTION_KEY);
  const workerUrl = present(env.WORKER_URL);
  const webAppUrl = present(env.WEB_APP_URL);
  if (!clientId || !secret || !tokenEncryptionKey || !workerUrl || !webAppUrl) return null;
  const environment = plaidEnvironment(env.PLAID_ENV);
  return {
    environment,
    client: createPlaidClient({
      environment,
      clientId,
      secret,
      webhookUrl: new URL(PLAID_WEBHOOK_PATH, workerUrl).href,
      redirectUri: new URL(PLAID_OAUTH_RETURN_PATH, webAppUrl).href,
    }),
    tokenEncryptionKey,
  };
}

/** `PLAID_ENV`, which the deploy validates; anything else is a misconfiguration, not a default. */
export function plaidEnvironment(value: string | undefined): PlaidEnvironment {
  const raw = present(value);
  if (raw === undefined) return DEFAULT_PLAID_ENVIRONMENT;
  if ((PLAID_ENVIRONMENTS as readonly string[]).includes(raw)) return raw as PlaidEnvironment;
  throw new Error(`PLAID_ENV must be one of ${PLAID_ENVIRONMENTS.join(", ")}`);
}

function present(value: string | undefined): string | undefined {
  return value === undefined || value === "" ? undefined : value;
}
