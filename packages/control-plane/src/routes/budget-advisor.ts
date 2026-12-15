/**
 * Budget (packages/budget-advisor), mounted route by route.
 *
 * The package is a Hono app with no authentication of its own. Each of its routes is
 * registered here with the same method and path behind `admit()`, so it gets the control
 * plane's sign-in, permission check, audit and cache headers like any other route, and the
 * admitted request is then handed to the package. Only the Plaid webhook is open: Plaid signs
 * it, and the package checks that signature before reading the body.
 *
 * Budget is one person's bank data, so the permission is `budget.access`, which only the Owner
 * holds (packages/shared/src/rbac.ts) and no personal access token can carry.
 */

import { createBudgetApi, PLAID_WEBHOOK_PATH } from "@open-inspect/budget-advisor";
import { Hono } from "hono";
import { budgetDeps } from "../budget-advisor/deps";
import { json } from "../http/responses";
import { admit, dispatch } from "../routing/admit";
import type { ControlPlaneHonoEnv } from "../routing/hono-env";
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
  cacheControl: "private, no-store",
} as const;

const PLAID_WEBHOOK_ROUTE = {
  ...SCM_AGNOSTIC_HANDLER_AUTHENTICATED_ROUTE,
  authorization: NO_AUTHORIZATION,
} as const;

const budgetApi = createBudgetApi();

async function forwardToBudget(request: Request, env: Env): Promise<Response> {
  const deps = budgetDeps(env);
  if (!deps) return json(BUDGET_NOT_CONFIGURED, 404);
  return budgetApi.fetch(request, deps);
}

export const budgetAdvisorRoutes = new Hono<ControlPlaneHonoEnv>();

for (const route of budgetApi.routes) {
  // `ALL` is how Hono records middleware; mounting it would open every path below it.
  if (route.method === "ALL") {
    throw new Error(`Budget registers middleware at ${route.path}; it must register routes only`);
  }
  const policy = route.path === PLAID_WEBHOOK_PATH ? PLAID_WEBHOOK_ROUTE : BUDGET_ROUTE;
  budgetAdvisorRoutes.on(route.method, route.path, admit(policy), (c) =>
    dispatch(c, forwardToBudget)
  );
}
