import { Hono } from "hono";
import { registerCategoryRoutes } from "./api/categories";
import type { App, AppEnv } from "./api/deps";
import { registerInstitutionRoutes } from "./api/institutions";
import { registerOverviewRoutes } from "./api/overview";
import { registerPlaidRoutes } from "./api/plaid";
import { registerTransactionRoutes } from "./api/transactions";
import { BadRequest, Conflict, NotFound } from "./api/validation";
import { registerWebhookRoutes } from "./api/webhooks";
import { PlaidNotConfigured } from "./deps";
import { DuplicateCategoryError, UnknownCategoryError } from "./ledger/categorize";
import { InvalidCursorError } from "./ledger/transactions";
import { PlaidError } from "./plaid/errors";

/**
 * Budget's HTTP API, with every path under `/budget`. It does no authentication: the host
 * registers each of `app.routes` behind its own sign-in and permission check and forwards the
 * request here with a `BudgetDeps` as the environment (`app.fetch(request, deps)`). The Plaid
 * webhook is the exception the host must leave open, because Plaid signs it instead.
 *
 * The app uses no middleware, so every entry in `app.routes` is a real route a host can mount.
 */
export function createBudgetApi(): App {
  const app = new Hono<AppEnv>();

  registerWebhookRoutes(app);
  registerPlaidRoutes(app);
  registerInstitutionRoutes(app);
  registerTransactionRoutes(app);
  registerCategoryRoutes(app);
  registerOverviewRoutes(app);

  app.notFound((c) => c.json({ error: "No such Budget route" }, 404));

  app.onError((error, c) => {
    if (
      error instanceof BadRequest ||
      error instanceof UnknownCategoryError ||
      error instanceof InvalidCursorError
    ) {
      return c.json({ error: error.message }, 400);
    }
    if (error instanceof NotFound) return c.json({ error: error.message }, 404);
    if (error instanceof Conflict || error instanceof DuplicateCategoryError) {
      return c.json({ error: error.message }, 409);
    }
    if (error instanceof PlaidNotConfigured) {
      return c.json({ error: error.message, code: "plaid_not_configured" }, 503);
    }
    if (error instanceof PlaidError) {
      console.log(
        JSON.stringify({ event: "budget.plaid_error", path: c.req.path, code: error.errorCode })
      );
      return c.json({ error: "Plaid could not complete the request", code: error.errorCode }, 502);
    }
    // Only the error's type is logged: its message could contain ledger data.
    console.log(JSON.stringify({ event: "budget.error", path: c.req.path, name: error.name }));
    return c.json({ error: "internal error" }, 500);
  });

  return app;
}
