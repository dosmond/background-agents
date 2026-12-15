/**
 * Budget (packages/budget-advisor), mounted route by route.
 *
 * The package is a Hono app with no authentication of its own. Each of its routes is
 * registered here with the same method and path behind `admit()`, so it gets the control
 * plane's sign-in, permission check, audit and cache headers like any other route, and the
 * admitted request is then handed to the package. Two kinds of route are open: the Plaid
 * webhook, which Plaid signs and the package checks before reading the body, and the advisor
 * runner's turn routes, which the package opens only to the token of a turn still being answered.
 *
 * Budget is one person's bank data, so the permission is `budget.access`, which only the Owner
 * holds (packages/shared/src/rbac.ts). The routes accept a personal access token, which is how
 * the phone app signs in, but only one whose grant names `budget.access`: a permission no preset
 * includes and the consent page never ticks for an app, so the Owner must choose it by hand.
 */

import {
  ADVISOR_RUNNER_PATHS,
  AGENT_RUNNER_PATHS,
  createBudgetApi,
  PLAID_WEBHOOK_PATH,
} from "@open-inspect/budget-advisor";
import { Hono } from "hono";
import { budgetDeps } from "../budget-advisor/deps";
import { json } from "../http/responses";
import { admit, dispatch } from "../routing/admit";
import type { ControlPlaneHonoEnv } from "../routing/hono-env";
import type { RequestContext } from "../http/request-context";
import type { Env } from "../types";
import {
  NO_AUTHORIZATION,
  requirePermission,
  SCM_AGNOSTIC_HANDLER_AUTHENTICATED_ROUTE,
  SCM_AGNOSTIC_HUMAN_USER_ROUTE,
} from "./shared";

/** What every Budget route answers on a deployment that has no Budget database. */
export const BUDGET_NOT_CONFIGURED = {
  error: "Budget is not set up on this deployment",
  code: "budget_not_configured",
} as const;

const BUDGET_ROUTE = {
  ...SCM_AGNOSTIC_HUMAN_USER_ROUTE,
  authorization: requirePermission("budget.access", { service: "deny" }),
  personalAccessTokens: "accept",
  cacheControl: "private, no-store",
} as const;

/**
 * Routes that authenticate themselves: Plaid's signed webhook, and the runner's routes for an
 * advisor turn or an agent run, which check that run's token.
 */
const SELF_AUTHENTICATED_ROUTE = {
  ...SCM_AGNOSTIC_HANDLER_AUTHENTICATED_ROUTE,
  authorization: NO_AUTHORIZATION,
} as const;

const SELF_AUTHENTICATED_PATHS: ReadonlySet<string> = new Set([
  PLAID_WEBHOOK_PATH,
  ...ADVISOR_RUNNER_PATHS,
  ...AGENT_RUNNER_PATHS,
]);

const budgetApi = createBudgetApi();

async function forwardToBudget(
  request: Request,
  env: Env,
  _params: unknown,
  ctx: RequestContext
): Promise<Response> {
  const deps = budgetDeps(env, ctx.db);
  if (!deps) return json(BUDGET_NOT_CONFIGURED, 404);
  return budgetApi.fetch(request, deps);
}

export const budgetAdvisorRoutes = new Hono<ControlPlaneHonoEnv>();

for (const route of budgetApi.routes) {
  // `ALL` is how Hono records middleware; mounting it would open every path below it.
  if (route.method === "ALL") {
    throw new Error(`Budget registers middleware at ${route.path}; it must register routes only`);
  }
  const policy = SELF_AUTHENTICATED_PATHS.has(route.path) ? SELF_AUTHENTICATED_ROUTE : BUDGET_ROUTE;
  budgetAdvisorRoutes.on(route.method, route.path, admit(policy), (c) =>
    dispatch(c, forwardToBudget)
  );
}
