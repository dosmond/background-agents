import type { Context } from "hono";
import type {
  ApiCategorySpending,
  ApiMonthlyCashflow,
  ApiNetWorthPoint,
  MonthOverviewResponse,
} from "../api-types";
import { addDays, toIsoDate } from "../ledger/db";
import { monthOf, monthOverview } from "../ledger/month";
import { cashflowByMonth, netWorthSeries, spendingByCategory } from "../ledger/overview";
import type { App } from "./deps";
import { BadRequest, optionalIsoDate, requireIsoDate } from "./validation";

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

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export function registerOverviewRoutes(app: App): void {
  /**
   * `today` is the viewer's own date, so the month turns at their midnight; it may differ from
   * the server's by a day either way. `month` defaults to today's; a month still to come is
   * refused.
   */
  app.get("/budget/overview/month", async (c) => {
    const serverToday = toIsoDate(c.env.now());
    const today = optionalIsoDate(c.req.query("today"), "today") ?? serverToday;
    if (today < addDays(serverToday, -1) || today > addDays(serverToday, 1)) {
      throw new BadRequest("today must be within a day of the server's date");
    }
    const month = c.req.query("month") ?? monthOf(today);
    if (!MONTH.test(month)) throw new BadRequest("month must be in YYYY-MM form");
    if (month > monthOf(today)) throw new BadRequest("month must not be after this month");
    const overview: MonthOverviewResponse = await monthOverview(c.env.db, month, today);
    return c.json(overview);
  });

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
