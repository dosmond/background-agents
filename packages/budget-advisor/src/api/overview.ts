import type { Context } from "hono";
import type { ApiCategorySpending, ApiMonthlyCashflow, ApiNetWorthPoint } from "../api-types";
import { addDays } from "../ledger/db";
import { cashflowByMonth, netWorthSeries, spendingByCategory } from "../ledger/overview";
import type { App } from "./deps";
import { BadRequest, requireIsoDate } from "./validation";

/** Longest range an overview query accepts, to bound the work of one request. */
const MAX_OVERVIEW_RANGE_DAYS = 1100;

function dateRange(c: Context): { from: string; to: string } {
  const from = requireIsoDate(c.req.query("from"), "from");
  const to = requireIsoDate(c.req.query("to"), "to");
  if (from > to) throw new BadRequest("from must not be after to");
  if (addDays(from, MAX_OVERVIEW_RANGE_DAYS) < to) {
    throw new BadRequest(`The range must be at most ${MAX_OVERVIEW_RANGE_DAYS} days`);
  }
  return { from, to };
}

export function registerOverviewRoutes(app: App): void {
  app.get("/budget/overview/spending", async (c) => {
    const { from, to } = dateRange(c);
    const spending: ApiCategorySpending[] = await spendingByCategory(c.env.db, from, to);
    return c.json({ spending });
  });

  app.get("/budget/overview/cashflow", async (c) => {
    const { from, to } = dateRange(c);
    const cashflow: ApiMonthlyCashflow[] = await cashflowByMonth(c.env.db, from, to);
    return c.json({ cashflow });
  });

  app.get("/budget/overview/net-worth", async (c) => {
    const { from, to } = dateRange(c);
    const netWorth: ApiNetWorthPoint[] = await netWorthSeries(c.env.db, from, to);
    return c.json({ netWorth });
  });
}
