import type {
  AdvisorCategoryComparisonBlock,
  AdvisorSpendingByDayBlock,
  AdvisorTransactionsBlock,
} from "../api-types";
import {
  MAX_ADVISOR_FOLLOW_UPS,
  MAX_ADVISOR_GROUPS,
  MAX_ADVISOR_RANGE_DAYS,
  MAX_ADVISOR_TRANSACTIONS,
} from "../constants";
import { BadRequest, isRecord } from "../api/validation";
import { listCategories } from "../ledger/categorize";
import { addDays, type LedgerDatabase } from "../ledger/db";
import { monthOf, monthOverview } from "../ledger/month";
import { cashflowByMonth, netWorthSeries } from "../ledger/overview";
import { addBlock, recordStep, setFollowUps } from "./store";

/**
 * Everything the advisor can do, and nothing more: read the ledger and show what it read. Each
 * tool runs here, in the host, against the ledger; the runner only relays calls. Every number
 * the advisor reports comes from these queries, never from its own arithmetic on raw rows.
 *
 * The tools return what the owner would see on their own screens, less what identifies an
 * account: no account numbers or masks, no Plaid ids, no tokens.
 */

export interface AdvisorToolContext {
  db: LedgerDatabase;
  turnId: string;
  /** The owner's date, YYYY-MM-DD. */
  today: string;
}

export interface AdvisorTool {
  name: string;
  description: string;
  /** JSON Schema of the tool's input. */
  inputSchema: Record<string, unknown>;
  run(context: AdvisorToolContext, input: Record<string, unknown>): Promise<unknown>;
}

// --- input ----------------------------------------------------------------------------------

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

function date(input: Record<string, unknown>, name: string): string {
  const value = input[name];
  if (typeof value !== "string" || !ISO_DATE.test(value) || Number.isNaN(Date.parse(value))) {
    throw new BadRequest(`${name} must be a date in YYYY-MM-DD form`);
  }
  return value;
}

function optionalDate(input: Record<string, unknown>, name: string): string | undefined {
  return input[name] === undefined || input[name] === null ? undefined : date(input, name);
}

function range(
  input: Record<string, unknown>,
  fromName = "from",
  toName = "to"
): { from: string; to: string } {
  const from = date(input, fromName);
  const to = date(input, toName);
  if (from > to) throw new BadRequest(`${fromName} must not be after ${toName}`);
  if (addDays(from, MAX_ADVISOR_RANGE_DAYS) < to) {
    throw new BadRequest(`A range can cover at most ${MAX_ADVISOR_RANGE_DAYS} days`);
  }
  return { from, to };
}

function optionalText(input: Record<string, unknown>, name: string): string | undefined {
  const value = input[name];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new BadRequest(`${name} must be text`);
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed.slice(0, 200);
}

function integer(
  input: Record<string, unknown>,
  name: string,
  { min, max, fallback }: { min: number; max: number; fallback: number }
): number {
  const value = input[name];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new BadRequest(`${name} must be a whole number`);
  }
  return Math.min(Math.max(value, min), max);
}

function optionalDollars(input: Record<string, unknown>, name: string): number | undefined {
  const value = input[name];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new BadRequest(`${name} must be a dollar amount of zero or more`);
  }
  return Math.round(value * 100);
}

function oneOf<T extends string>(
  input: Record<string, unknown>,
  name: string,
  choices: readonly T[],
  fallback?: T
): T {
  const value = input[name] ?? fallback;
  if (typeof value !== "string" || !(choices as readonly string[]).includes(value)) {
    throw new BadRequest(`${name} must be one of: ${choices.join(", ")}`);
  }
  return value as T;
}

// --- output ---------------------------------------------------------------------------------

/** Dollars, to the cent, for the model to read. */
function dollars(cents: number | null): number | null {
  return cents === null ? null : Math.round(cents) / 100;
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function dayMonth(isoDate: string, withYear: boolean): string {
  const [year, month, day] = isoDate.split("-");
  const text = `${Number(day)} ${MONTH_NAMES[Number(month) - 1]}`;
  return withYear ? `${text} ${year}` : text;
}

/** "1 to 14 December", "15 November to 3 December", with years only where they differ from today's. */
export function rangeLabel(from: string, to: string, today: string): string {
  const year = today.slice(0, 4);
  const withYear = from.slice(0, 4) !== year || to.slice(0, 4) !== year;
  if (from === to) return dayMonth(from, withYear);
  if (from.slice(0, 7) === to.slice(0, 7)) {
    return `${Number(from.slice(8))} to ${dayMonth(to, withYear)}`;
  }
  return `${dayMonth(from, withYear)} to ${dayMonth(to, withYear)}`;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

// --- shared queries -------------------------------------------------------------------------

/** Spending as every Budget screen counts it: no transfers, no hidden accounts, no income. */
const SPENDING = `t.transfer_group_id IS NULL AND a.is_hidden = 0 AND c.is_income = 0`;

const SPENDING_FROM = `FROM transactions t
  JOIN categories c ON c.id = t.category_id
  JOIN accounts a ON a.id = t.account_id`;

const MERCHANT = "COALESCE(t.merchant_name, t.description)";

async function categoryByName(
  db: LedgerDatabase,
  name: string | undefined
): Promise<{ id: string; name: string } | undefined> {
  if (name === undefined) return undefined;
  const row = await db
    .prepare("SELECT id, name FROM categories WHERE name = ? COLLATE NOCASE")
    .bind(name)
    .first<{ id: string; name: string }>();
  if (!row) throw new BadRequest(`There is no category called "${name}". Use list_categories.`);
  return row;
}

interface TransactionQuery {
  from?: string;
  to?: string;
  search?: string;
  categoryId?: string;
  minCents?: number;
  maxCents?: number;
  direction?: "out" | "in" | "any";
}

function transactionWhere(query: TransactionQuery): { where: string; params: unknown[] } {
  const where = ["a.is_hidden = 0"];
  const params: unknown[] = [];
  if (query.from) {
    where.push("t.posted_date >= ?");
    params.push(query.from);
  }
  if (query.to) {
    where.push("t.posted_date <= ?");
    params.push(query.to);
  }
  if (query.search) {
    where.push("(t.merchant_name LIKE ? ESCAPE '\\' OR t.description LIKE ? ESCAPE '\\')");
    const pattern = `%${query.search.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
    params.push(pattern, pattern);
  }
  if (query.categoryId) {
    where.push("t.category_id = ?");
    params.push(query.categoryId);
  }
  if (query.minCents !== undefined) {
    where.push("ABS(t.amount_cents) >= ?");
    params.push(query.minCents);
  }
  if (query.maxCents !== undefined) {
    where.push("ABS(t.amount_cents) <= ?");
    params.push(query.maxCents);
  }
  if (query.direction === "out") where.push("t.amount_cents < 0");
  if (query.direction === "in") where.push("t.amount_cents > 0");
  return { where: where.join(" AND "), params };
}

interface TransactionRow {
  posted_date: string;
  merchant: string;
  category: string;
  account_name: string;
  amount_cents: number;
  is_pending: number;
  is_transfer: number;
}

async function findTransactions(
  db: LedgerDatabase,
  query: TransactionQuery,
  limit: number
): Promise<{ rows: TransactionRow[]; count: number; totalCents: number }> {
  const { where, params } = transactionWhere(query);
  const [rows, totals] = await db.batch([
    db
      .prepare(
        `SELECT t.posted_date, ${MERCHANT} AS merchant, c.name AS category,
                a.name AS account_name, t.amount_cents, t.is_pending,
                t.transfer_group_id IS NOT NULL AS is_transfer
         ${SPENDING_FROM}
         WHERE ${where}
         ORDER BY t.posted_date DESC, t.id DESC
         LIMIT ?`
      )
      .bind(...params, limit),
    db
      .prepare(
        `SELECT COUNT(*) AS count, COALESCE(SUM(t.amount_cents), 0) AS total_cents
         ${SPENDING_FROM} WHERE ${where}`
      )
      .bind(...params),
  ]);
  const total = (totals?.results[0] ?? { count: 0, total_cents: 0 }) as {
    count: number;
    total_cents: number;
  };
  return {
    rows: (rows?.results ?? []) as TransactionRow[],
    count: total.count,
    totalCents: total.total_cents,
  };
}

async function spendingByCategoryTotals(
  db: LedgerDatabase,
  from: string,
  to: string
): Promise<Map<string, number>> {
  const { results } = await db
    .prepare(
      `SELECT c.name AS category, -SUM(t.amount_cents) AS spent_cents
       ${SPENDING_FROM}
       WHERE ${SPENDING} AND t.posted_date BETWEEN ? AND ?
       GROUP BY c.id`
    )
    .bind(from, to)
    .all<{ category: string; spent_cents: number }>();
  return new Map(results.map((row) => [row.category, row.spent_cents]));
}

// --- the tools ------------------------------------------------------------------------------

const GROUPINGS = ["category", "merchant", "month", "week", "day"] as const;
type Grouping = (typeof GROUPINGS)[number];

const GROUP_KEYS: Record<Grouping, { key: string; order: string }> = {
  category: { key: "c.name", order: "spent_cents DESC" },
  merchant: { key: MERCHANT, order: "spent_cents DESC" },
  month: { key: "substr(t.posted_date, 1, 7)", order: "key" },
  // The Monday on or before the date.
  week: { key: "date(t.posted_date, '-6 days', 'weekday 1')", order: "key" },
  day: { key: "t.posted_date", order: "key" },
};

const dateRangeProperties = {
  from: { type: "string", description: "First day, YYYY-MM-DD, inclusive." },
  to: { type: "string", description: "Last day, YYYY-MM-DD, inclusive." },
};

const getSpending: AdvisorTool = {
  name: "get_spending",
  description:
    "Money spent between two dates, grouped by category, merchant, month, week (starting Monday) or day, with the number of transactions in each group. Leaves out transfers between the owner's accounts, income, and accounts the owner keeps out of their totals. Refunds reduce spending. Amounts are dollars.",
  inputSchema: {
    type: "object",
    properties: {
      ...dateRangeProperties,
      group_by: { type: "string", enum: [...GROUPINGS] },
      category: { type: "string", description: "Only this category, by its name." },
      limit: {
        type: "integer",
        description: `Most groups to return, largest first for category and merchant. At most ${MAX_ADVISOR_GROUPS}.`,
      },
    },
    required: ["from", "to", "group_by"],
  },
  async run({ db, turnId, today }, input) {
    const { from, to } = range(input);
    const groupBy = oneOf(input, "group_by", GROUPINGS);
    const category = await categoryByName(db, optionalText(input, "category"));
    const limit = integer(input, "limit", {
      min: 1,
      max: MAX_ADVISOR_GROUPS,
      fallback: MAX_ADVISOR_GROUPS,
    });
    const { key, order } = GROUP_KEYS[groupBy];
    const where = `${SPENDING} AND t.posted_date BETWEEN ? AND ?${category ? " AND t.category_id = ?" : ""}`;
    const params: unknown[] = [from, to, ...(category ? [category.id] : [])];
    const [groups, totals] = await db.batch([
      db
        .prepare(
          `SELECT ${key} AS key, -SUM(t.amount_cents) AS spent_cents, COUNT(*) AS count
           ${SPENDING_FROM} WHERE ${where}
           GROUP BY key ORDER BY ${order} LIMIT ?`
        )
        .bind(...params, limit),
      db
        .prepare(
          `SELECT COALESCE(-SUM(t.amount_cents), 0) AS spent_cents, COUNT(*) AS count,
                  COUNT(DISTINCT ${key}) AS groups
           ${SPENDING_FROM} WHERE ${where}`
        )
        .bind(...params),
    ]);
    const total = (totals?.results[0] ?? { spent_cents: 0, count: 0, groups: 0 }) as {
      spent_cents: number;
      count: number;
      groups: number;
    };
    const rows = (groups?.results ?? []) as Array<{
      key: string;
      spent_cents: number;
      count: number;
    }>;
    await recordStep(db, turnId, {
      summary: `Spending${category ? ` on ${category.name}` : ""} from ${rangeLabel(from, to, today)}, by ${groupBy}: ${plural(total.count, "transaction")}.`,
      transactionCount: total.count,
    });
    return {
      from,
      to,
      total_spent: dollars(total.spent_cents),
      transaction_count: total.count,
      group_count: total.groups,
      groups: rows.map((row) => ({
        [groupBy]: row.key,
        spent: dollars(row.spent_cents),
        transactions: row.count,
      })),
    };
  },
};

const findTransactionsTool: AdvisorTool = {
  name: "find_transactions",
  description: `Individual transactions, newest first, with the number that match and their net total. Amounts are dollars; negative is money out. Transfers between the owner's accounts are included and marked. At most ${MAX_ADVISOR_TRANSACTIONS} rows.`,
  inputSchema: {
    type: "object",
    properties: {
      from: { type: "string", description: "First day, YYYY-MM-DD." },
      to: { type: "string", description: "Last day, YYYY-MM-DD." },
      search: { type: "string", description: "Text in the merchant or statement description." },
      category: { type: "string", description: "Category name." },
      min_amount: { type: "number", description: "Smallest amount in dollars, either way." },
      max_amount: { type: "number", description: "Largest amount in dollars, either way." },
      direction: { type: "string", enum: ["out", "in", "any"] },
      limit: { type: "integer" },
    },
  },
  async run({ db, turnId, today }, input) {
    const from = optionalDate(input, "from");
    const to = optionalDate(input, "to");
    if (from && to && from > to) throw new BadRequest("from must not be after to");
    const category = await categoryByName(db, optionalText(input, "category"));
    const search = optionalText(input, "search");
    const limit = integer(input, "limit", {
      min: 1,
      max: MAX_ADVISOR_TRANSACTIONS,
      fallback: 20,
    });
    const found = await findTransactions(
      db,
      {
        from,
        to,
        search,
        categoryId: category?.id,
        minCents: optionalDollars(input, "min_amount"),
        maxCents: optionalDollars(input, "max_amount"),
        direction: oneOf(input, "direction", ["out", "in", "any"] as const, "any"),
      },
      limit
    );
    const subject = search ? `"${search}"` : category ? category.name : "transactions";
    const when = from && to ? ` from ${rangeLabel(from, to, today)}` : "";
    await recordStep(db, turnId, {
      summary: `Looked up ${subject}${when}: ${plural(found.count, "transaction")}.`,
      transactionCount: found.count,
    });
    return {
      matching: found.count,
      net_total: dollars(found.totalCents),
      transactions: found.rows.map((row) => ({
        date: row.posted_date,
        merchant: row.merchant,
        category: row.category,
        account: row.account_name,
        amount: dollars(row.amount_cents),
        pending: row.is_pending === 1,
        transfer: row.is_transfer === 1,
      })),
    };
  },
};

const getIncomeAndSpending: AdvisorTool = {
  name: "get_income_and_spending",
  description:
    "Income, spending and what was left over for each month in a range, as the Overview counts them. Amounts are dollars.",
  inputSchema: { type: "object", properties: dateRangeProperties, required: ["from", "to"] },
  async run({ db, turnId, today }, input) {
    const { from, to } = range(input);
    const months = await cashflowByMonth(db, from, to);
    await recordStep(db, turnId, {
      summary: `Income and spending by month from ${rangeLabel(from, to, today)}.`,
      transactionCount: 0,
    });
    return {
      months: months.map((month) => ({
        month: month.month,
        income: dollars(month.incomeCents),
        spending: dollars(month.spendingCents),
        left_over: dollars(month.incomeCents - month.spendingCents),
        savings_rate:
          month.incomeCents > 0
            ? Math.round(((month.incomeCents - month.spendingCents) / month.incomeCents) * 1000) /
              1000
            : null,
      })),
    };
  },
};

const listAccounts: AdvisorTool = {
  name: "list_accounts",
  description:
    "The owner's accounts: name, type, institution, current balance in dollars (for cards and loans, the amount owed), whether it counts towards their totals, and for cards and loans the interest rate, minimum payment and next due date when the bank reports them.",
  inputSchema: { type: "object", properties: {} },
  async run({ db, turnId }) {
    const { results } = await db
      .prepare(
        `SELECT a.name, a.type, a.subtype, a.current_balance_cents, a.available_balance_cents,
                a.is_hidden, i.name AS institution, i.status AS institution_status,
                l.apr_bps, l.minimum_payment_cents, l.next_due_date,
                l.last_statement_balance_cents
         FROM accounts a
         JOIN institutions i ON i.id = a.institution_id
         LEFT JOIN liabilities l ON l.account_id = a.id
         ORDER BY i.name, a.name`
      )
      .all<{
        name: string;
        type: string;
        subtype: string | null;
        current_balance_cents: number | null;
        available_balance_cents: number | null;
        is_hidden: number;
        institution: string;
        institution_status: string;
        apr_bps: number | null;
        minimum_payment_cents: number | null;
        next_due_date: string | null;
        last_statement_balance_cents: number | null;
      }>();
    await recordStep(db, turnId, {
      summary: `Read the balances of ${plural(results.length, "account")}.`,
      transactionCount: 0,
    });
    return {
      accounts: results.map((row) => ({
        name: row.name,
        type: row.type,
        subtype: row.subtype,
        institution: row.institution,
        still_connected: row.institution_status !== "disconnected",
        balance: dollars(row.current_balance_cents),
        available: dollars(row.available_balance_cents),
        counted_in_totals: row.is_hidden === 0,
        interest_rate_percent: row.apr_bps === null ? null : row.apr_bps / 100,
        minimum_payment: dollars(row.minimum_payment_cents),
        next_due_date: row.next_due_date,
        last_statement_balance: dollars(row.last_statement_balance_cents),
      })),
    };
  },
};

const listCategoriesTool: AdvisorTool = {
  name: "list_categories",
  description:
    "The owner's categories with their stance: protected (do not suggest cutting), flexible, or minimise (the owner wants less of it). Income categories are marked.",
  inputSchema: { type: "object", properties: {} },
  async run({ db, turnId }) {
    const categories = await listCategories(db);
    await recordStep(db, turnId, { summary: "Read the category list.", transactionCount: 0 });
    return {
      categories: categories.map((category) => ({
        name: category.name,
        stance: category.stance,
        income: category.isIncome,
      })),
    };
  },
};

const getRecurringCharges: AdvisorTool = {
  name: "get_recurring_charges",
  description:
    "Merchants charged in at least three different months of a recent period, such as subscriptions and bills, with how often, the average charge and the latest date. Amounts are dollars.",
  inputSchema: {
    type: "object",
    properties: {
      months: { type: "integer", description: "How many months back to look, 3 to 24. Default 6." },
    },
  },
  async run({ db, turnId, today }, input) {
    const months = integer(input, "months", { min: 3, max: 24, fallback: 6 });
    const from = addDays(today, -Math.round(months * 30.44));
    const { results } = await db
      .prepare(
        `SELECT ${MERCHANT} AS merchant, c.name AS category,
                COUNT(DISTINCT substr(t.posted_date, 1, 7)) AS months_charged,
                COUNT(*) AS count, -SUM(t.amount_cents) AS spent_cents,
                -CAST(ROUND(AVG(t.amount_cents)) AS INTEGER) AS average_cents,
                MAX(t.posted_date) AS last_date
         ${SPENDING_FROM}
         WHERE ${SPENDING} AND t.amount_cents < 0 AND t.posted_date BETWEEN ? AND ?
         GROUP BY t.merchant_key
         HAVING months_charged >= 3
         ORDER BY spent_cents DESC
         LIMIT ?`
      )
      .bind(from, today, MAX_ADVISOR_GROUPS)
      .all<{
        merchant: string;
        category: string;
        months_charged: number;
        count: number;
        spent_cents: number;
        average_cents: number;
        last_date: string;
      }>();
    const count = results.reduce((sum, row) => sum + row.count, 0);
    await recordStep(db, turnId, {
      summary: `Charges that repeat month to month since ${rangeLabel(from, from, today)}: ${plural(results.length, "merchant")}.`,
      transactionCount: count,
    });
    return {
      from,
      to: today,
      charges: results.map((row) => ({
        merchant: row.merchant,
        category: row.category,
        months_charged: row.months_charged,
        charges: row.count,
        average_charge: dollars(row.average_cents),
        total: dollars(row.spent_cents),
        last_charged: row.last_date,
      })),
    };
  },
};

const getHoldings: AdvisorTool = {
  name: "get_holdings",
  description:
    "Investment holdings as last reported: account, security, ticker, type, quantity, value and cost basis in dollars. For describing allocation, fees or idle cash; never for recommending what to buy or sell.",
  inputSchema: { type: "object", properties: {} },
  async run({ db, turnId }) {
    const { results } = await db
      .prepare(
        `SELECT a.name AS account, s.name, s.ticker, s.type, h.quantity, h.value_cents,
                h.cost_basis_cents, h.as_of_date
         FROM holdings h
         JOIN accounts a ON a.id = h.account_id
         JOIN securities s ON s.id = h.security_id
         WHERE a.is_hidden = 0
           AND h.as_of_date = (SELECT MAX(h2.as_of_date) FROM holdings h2 WHERE h2.account_id = h.account_id)
         ORDER BY h.value_cents DESC
         LIMIT 100`
      )
      .all<{
        account: string;
        name: string | null;
        ticker: string | null;
        type: string | null;
        quantity: number;
        value_cents: number;
        cost_basis_cents: number | null;
        as_of_date: string;
      }>();
    await recordStep(db, turnId, {
      summary: `Read ${plural(results.length, "investment holding")}.`,
      transactionCount: 0,
    });
    return {
      holdings: results.map((row) => ({
        account: row.account,
        security: row.name,
        ticker: row.ticker,
        type: row.type,
        quantity: row.quantity,
        value: dollars(row.value_cents),
        cost_basis: dollars(row.cost_basis_cents),
        as_of: row.as_of_date,
      })),
    };
  },
};

const getNetWorth: AdvisorTool = {
  name: "get_net_worth",
  description:
    "Net worth (what the owner has less what they owe) at the end of each month in a range, and on the last day. Amounts are dollars.",
  inputSchema: { type: "object", properties: dateRangeProperties, required: ["from", "to"] },
  async run({ db, turnId, today }, input) {
    const { from, to } = range(input);
    const points = await netWorthSeries(db, from, to);
    const kept = points.filter((point, index) => {
      const next = points[index + 1];
      return !next || monthOf(next.date) !== monthOf(point.date);
    });
    await recordStep(db, turnId, {
      summary: `Net worth from ${rangeLabel(from, to, today)}.`,
      transactionCount: 0,
    });
    return {
      points: kept.map((point) => ({
        date: point.date,
        net_worth: dollars(point.netWorthCents),
        cash: dollars(point.byType.depository),
        investments: dollars(point.byType.investment),
        owed_on_cards: dollars(point.byType.credit),
        owed_on_loans: dollars(point.byType.loan),
      })),
    };
  },
};

// --- display tools --------------------------------------------------------------------------

function shownAs(number: number): string {
  return `{{block:${number}}}`;
}

const DISPLAY_NOTE =
  "Shown to the owner. Put the marker on a line of its own in your answer where it belongs.";

const showSpendingByDay: AdvisorTool = {
  name: "show_spending_by_day",
  description:
    "Shows a chart of spending added up day by day through a month against the whole month before, with an estimate of the month's total if it is still under way. Returns the marker to place in the answer and the figures it shows.",
  inputSchema: {
    type: "object",
    properties: {
      month: { type: "string", description: "YYYY-MM; not after this month." },
      title: { type: "string", description: "A short heading, such as 'Spending by day'." },
    },
    required: ["month"],
  },
  async run({ db, turnId, today }, input) {
    const month = input.month;
    if (typeof month !== "string" || !MONTH.test(month)) {
      throw new BadRequest("month must be in YYYY-MM form");
    }
    if (month > monthOf(today)) throw new BadRequest("month must not be after this month");
    const overview = await monthOverview(db, month, today);
    const daysSoFar = overview.dailySpending.length;
    const daysInMonth = new Date(
      Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)
    ).getUTCDate();
    const previous = overview.previousDailySpending;
    const previousTotal = previous[previous.length - 1] ?? 0;
    const previousThrough = previous[Math.min(daysSoFar, previous.length) - 1] ?? 0;
    const projectedCents =
      daysSoFar < daysInMonth ? overview.spentCents + (previousTotal - previousThrough) : null;
    const block: AdvisorSpendingByDayBlock = {
      kind: "spending_by_day",
      title: optionalText(input, "title") ?? "Spending by day",
      month,
      previousMonth: overview.previousMonth,
      dailyCents: overview.dailySpending,
      previousDailyCents: previous,
      projectedCents,
    };
    const number = await addBlock(db, turnId, block);
    return {
      marker: shownAs(number),
      note: DISPLAY_NOTE,
      spent_so_far: dollars(overview.spentCents),
      through: overview.throughDate,
      previous_month_by_same_day: dollars(overview.previousSpentCents),
      previous_month_total: dollars(previousTotal),
      projected_total: dollars(projectedCents),
    };
  },
};

const showCategoryComparison: AdvisorTool = {
  name: "show_category_comparison",
  description:
    "Shows a table of spending by category in one period against another, the categories that changed most first and the rest added up as 'Everything else'. Returns the marker to place in the answer and the rows it shows, in dollars.",
  inputSchema: {
    type: "object",
    properties: {
      from: { type: "string" },
      to: { type: "string" },
      compare_from: { type: "string" },
      compare_to: { type: "string" },
      rows: {
        type: "integer",
        description: "Categories to show before 'Everything else', 1 to 8.",
      },
      title: { type: "string" },
    },
    required: ["from", "to", "compare_from", "compare_to"],
  },
  async run({ db, turnId, today }, input) {
    const current = range(input);
    const compared = range(input, "compare_from", "compare_to");
    const shown = integer(input, "rows", { min: 1, max: 8, fallback: 4 });
    const [now, then] = await Promise.all([
      spendingByCategoryTotals(db, current.from, current.to),
      spendingByCategoryTotals(db, compared.from, compared.to),
    ]);
    const all = [...new Set([...now.keys(), ...then.keys()])].map((category) => ({
      category,
      cents: now.get(category) ?? 0,
      comparedCents: then.get(category) ?? 0,
    }));
    all.sort(
      (a, b) =>
        Math.abs(b.cents - b.comparedCents) - Math.abs(a.cents - a.comparedCents) ||
        a.category.localeCompare(b.category)
    );
    const rows = all.slice(0, shown);
    const rest = all.slice(shown);
    if (rest.length > 0) {
      rows.push({
        category: "Everything else",
        cents: rest.reduce((sum, row) => sum + row.cents, 0),
        comparedCents: rest.reduce((sum, row) => sum + row.comparedCents, 0),
      });
    }
    const block: AdvisorCategoryComparisonBlock = {
      kind: "category_comparison",
      title: optionalText(input, "title") ?? "What changed",
      periodLabel: rangeLabel(current.from, current.to, today),
      comparedLabel: rangeLabel(compared.from, compared.to, today),
      rows,
    };
    const number = await addBlock(db, turnId, block);
    return {
      marker: shownAs(number),
      note: DISPLAY_NOTE,
      rows: rows.map((row) => ({
        category: row.category,
        spent: dollars(row.cents),
        compared: dollars(row.comparedCents),
        difference: dollars(row.cents - row.comparedCents),
      })),
    };
  },
};

const showTransactions: AdvisorTool = {
  name: "show_transactions",
  description:
    "Shows a list of transactions, newest first, with their count and total and a link to them on the Transactions page. Returns the marker to place in the answer.",
  inputSchema: {
    type: "object",
    properties: {
      title: {
        type: "string",
        description: "A short heading, such as 'Green Grocer in December'.",
      },
      from: { type: "string" },
      to: { type: "string" },
      search: { type: "string" },
      category: { type: "string" },
      limit: { type: "integer", description: "Rows to show, at most 20. Default 8." },
    },
    required: ["title"],
  },
  async run({ db, turnId }, input) {
    const from = optionalDate(input, "from");
    const to = optionalDate(input, "to");
    if (from && to && from > to) throw new BadRequest("from must not be after to");
    const category = await categoryByName(db, optionalText(input, "category"));
    const search = optionalText(input, "search");
    const limit = integer(input, "limit", { min: 1, max: 20, fallback: 8 });
    const found = await findTransactions(db, { from, to, search, categoryId: category?.id }, limit);
    const query = new URLSearchParams();
    if (search) query.set("q", search);
    if (category) query.set("category", category.id);
    if (from) query.set("from", from);
    if (to) query.set("to", to);
    if (!from && !to) query.set("dates", "all");
    const block: AdvisorTransactionsBlock = {
      kind: "transactions",
      title: optionalText(input, "title") ?? "Transactions",
      items: found.rows.map((row) => ({
        postedDate: row.posted_date,
        merchant: row.merchant,
        category: row.category,
        accountName: row.account_name,
        amountCents: row.amount_cents,
      })),
      count: found.count,
      totalCents: found.totalCents,
      query: query.toString(),
    };
    const number = await addBlock(db, turnId, block);
    return {
      marker: shownAs(number),
      note: DISPLAY_NOTE,
      matching: found.count,
      net_total: dollars(found.totalCents),
    };
  },
};

const suggestFollowUps: AdvisorTool = {
  name: "suggest_follow_ups",
  description: `Offers the owner up to ${MAX_ADVISOR_FOLLOW_UPS} short questions they might ask next, in their own voice. Call it once, at the end.`,
  inputSchema: {
    type: "object",
    properties: {
      questions: {
        type: "array",
        items: { type: "string" },
        maxItems: MAX_ADVISOR_FOLLOW_UPS,
      },
    },
    required: ["questions"],
  },
  async run({ db, turnId }, input) {
    const questions = input.questions;
    if (!Array.isArray(questions) || !questions.every((item) => typeof item === "string")) {
      throw new BadRequest("questions must be a list of text");
    }
    const kept = questions
      .map((question) => question.trim().slice(0, 120))
      .filter((question) => question !== "")
      .slice(0, MAX_ADVISOR_FOLLOW_UPS);
    await setFollowUps(db, turnId, kept);
    return { ok: true };
  },
};

export const ADVISOR_TOOLS: readonly AdvisorTool[] = [
  getSpending,
  findTransactionsTool,
  getIncomeAndSpending,
  listAccounts,
  listCategoriesTool,
  getRecurringCharges,
  getHoldings,
  getNetWorth,
  showSpendingByDay,
  showCategoryComparison,
  showTransactions,
  suggestFollowUps,
];

const TOOLS_BY_NAME = new Map(ADVISOR_TOOLS.map((tool) => [tool.name, tool]));

export function advisorTool(name: string): AdvisorTool | undefined {
  return TOOLS_BY_NAME.get(name);
}

/** The tool input as an object; anything else is refused. */
export function toolInput(value: unknown): Record<string, unknown> {
  if (value === undefined || value === null) return {};
  if (!isRecord(value)) throw new BadRequest("Tool input must be an object");
  return value;
}
