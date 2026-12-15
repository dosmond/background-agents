/**
 * The Budget advisor's runner, as this deployment provides it: a Modal function that runs Claude
 * through the Agent SDK on the owner's subscription with no tools but the ledger's
 * (packages/modal-infra/src/budget_advisor). The control plane only starts it, for an advisor turn
 * or a run of Budget's agents; the runner then calls that run's routes, which check its token,
 * for everything else.
 */

import type { AdvisorAccess } from "@open-inspect/budget-advisor";
import { generateInternalToken } from "@open-inspect/shared/auth";
import { modelProviderAccountAdapterRegistry } from "../auth/model-provider-account-default-adapters";
import {
  ModelProviderAccountBroker,
  ModelProviderAccountBrokerError,
} from "../auth/model-provider-account-broker";
import { D1ModelProviderAccountAtomicWriter } from "../db/model-provider-account-atomic-writer";
import { ModelProviderAccountStore } from "../db/model-provider-accounts";
import { ProviderCredentialStore } from "../db/provider-account-credentials";
import { ProviderDefaultStore } from "../db/provider-account-defaults";
import type { SqlDatabase } from "../db/sql-database";
import { modalEndpointUrl } from "../sandbox/client";
import type { Env } from "../types";

/** The model the advisor's chat asks for. Budget's own agents name theirs per run. */
export const BUDGET_ADVISOR_MODEL = "claude-opus-5-5";

/**
 * Modal's name for the endpoint that starts a run of the runner, an advisor turn or one of
 * Budget's agents (modal-infra `api_start_budget_advisor_turn`).
 */
export const START_TURN_FUNCTION = "api-start-budget-advisor-turn";

/** How long the control plane waits for the runner to accept a run. */
const START_TURN_TIMEOUT_MS = 30_000;

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** The advisor on this deployment, or null without Modal or a public URL for the runner to call. */
export function budgetAdvisorAccess(
  env: Env,
  db: SqlDatabase,
  fetchImpl: FetchLike = (input, init) => fetch(input, init)
): AdvisorAccess | null {
  const secret = present(env.MODAL_API_SECRET);
  const workspace = present(env.MODAL_WORKSPACE);
  const workerUrl = present(env.WORKER_URL);
  if (!secret || (!workspace && !present(env.MODAL_API_URL)) || !workerUrl) return null;
  const url = modalEndpointUrl(
    START_TURN_FUNCTION,
    workspace ?? "",
    env.MODAL_ENVIRONMENT_WEB_SUFFIX,
    present(env.MODAL_API_URL)
  );
  return {
    model: BUDGET_ADVISOR_MODEL,
    async startRun({ runPath, token }) {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${await generateInternalToken(secret)}`,
        },
        body: JSON.stringify({
          run_path: runPath,
          turn_token: token,
          api_base_url: new URL(workerUrl).origin,
        }),
        signal: AbortSignal.timeout(START_TURN_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`The advisor runner answered ${response.status}`);
    },
    credential: () => ownerClaudeToken(env, db),
  };
}

/**
 * The token of the Claude subscription the deployment uses by default: the Anthropic default
 * when it is an active subscription account, otherwise the first active one. Never an API key:
 * the account store holds subscription accounts only. Read without counting as use.
 */
export async function ownerClaudeToken(env: Env, db: SqlDatabase): Promise<string | null> {
  const accounts = new ModelProviderAccountStore(db);
  const providerDefault = await new ProviderDefaultStore(db).get("anthropic");
  let account = providerDefault ? await accounts.getById(providerDefault.providerAccountId) : null;
  if (!account || account.provider !== "anthropic" || !isActive(account)) {
    account = (await accounts.list("anthropic")).find(isActive) ?? null;
  }
  if (!account) return null;
  const broker = new ModelProviderAccountBroker(
    {
      accounts,
      credentials: new ProviderCredentialStore(db, env.PROVIDER_ACCOUNTS_ENCRYPTION_KEY),
      // peekAccess never writes; the broker's constructor still requires a writer.
      atomicWriter: new D1ModelProviderAccountAtomicWriter(
        db,
        env.PROVIDER_ACCOUNTS_ENCRYPTION_KEY
      ),
    },
    modelProviderAccountAdapterRegistry
  );
  try {
    return (await broker.peekAccess(account.id, "anthropic"))?.accessToken ?? null;
  } catch (error) {
    if (error instanceof ModelProviderAccountBrokerError) return null;
    throw error;
  }
}

function isActive(account: { status: string; archivedAt: number | null }): boolean {
  return account.status === "active" && account.archivedAt === null;
}

function present(value: string | undefined): string | undefined {
  return value === undefined || value === "" ? undefined : value;
}
