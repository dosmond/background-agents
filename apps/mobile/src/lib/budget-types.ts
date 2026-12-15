/**
 * The parts of Budget's API (packages/budget-advisor/src/api-types.ts) the app reads. Copied, not
 * imported: the app builds on its own, outside the npm workspace. Money is integer cents; for
 * transactions, negative is money out.
 */

export type InstitutionStatus = "ok" | "needs_repair" | "error" | "disconnected";

export interface BudgetAccount {
  id: string;
  name: string;
}

export interface BudgetInstitution {
  id: string;
  name: string;
  status: InstitutionStatus;
  lastSyncedAt: string | null;
  /** True when a connected institution has not synced successfully for too long. */
  isStale: boolean;
  accounts: BudgetAccount[];
}

export interface InstitutionsResponse {
  institutions: BudgetInstitution[];
}

export interface BudgetTransaction {
  id: string;
  accountId: string;
  accountName: string;
  postedDate: string;
  amountCents: number;
  merchantName: string | null;
  description: string;
  /** Plaid's logo for the merchant, an https URL; null when Plaid has none. */
  logoUrl: string | null;
  isPending: boolean;
  categoryId: string;
  categoryName: string;
  /** Who chose the category: "agent" is Budget's categoriser, Claude. */
  categorySource: "plaid" | "rule" | "manual" | "agent" | "none";
  /** Claude's reason, when `categorySource` is "agent". */
  categoryReason: string | null;
  isTransfer: boolean;
}

/** A rule Budget suggests: a merchant whose transactions keep going to one category. */
export interface BudgetRuleSuggestion {
  id: string;
  merchantKey: string;
  merchantName: string;
  logoUrl: string | null;
  categoryId: string;
  categoryName: string;
  transactionCount: number;
}

export interface RuleSuggestionsResponse {
  suggestions: BudgetRuleSuggestion[];
}

export interface TransactionSummary {
  count: number;
  /** Money out to categories that are not income, net of refunds. Transfers left out. */
  spentCents: number;
  /** Money in to income categories. Transfers left out. */
  receivedCents: number;
}

export interface TransactionsResponse {
  items: BudgetTransaction[];
  nextCursor: string | null;
  /** Only on the first page; null when given a cursor. */
  summary: TransactionSummary | null;
}

export interface MonthCategory {
  categoryId: string;
  categoryName: string;
  spentCents: number;
  /** The month before, through the same day of the month. */
  previousSpentCents: number;
}

/** One month so far against the month before by the same day. Transfers are left out. */
export interface MonthOverviewResponse {
  month: string;
  previousMonth: string;
  /** Today in the current month, otherwise the month's last day. */
  throughDate: string;
  /** Running spending total at the end of each day, from the 1st through `throughDate`. */
  dailySpending: number[];
  /** Running spending total for every day of the month before. */
  previousDailySpending: number[];
  spentCents: number;
  previousSpentCents: number;
  incomeCents: number;
  uncategorised: { count: number; spentCents: number };
  categories: MonthCategory[];
}

export type AdvisorChatKind = "chat" | "brief";
export type AdvisorTurnStatus = "pending" | "running" | "done" | "failed";

export interface AdvisorChatSummary {
  id: string;
  kind: AdvisorChatKind;
  title: string;
  /** A brief's week, as the date of its Monday; null for a chat. */
  weekOf: string | null;
  createdAt: string;
  updatedAt: string;
  /** Whether the latest turn is still being answered. */
  answering: boolean;
}

export interface AdvisorChatsResponse {
  chats: AdvisorChatSummary[];
  /** Null when the advisor can answer; otherwise why not. */
  unavailable: "not_configured" | null;
}

/** Cumulative spending, one entry per day of the month. */
export interface SpendingByDayBlock {
  kind: "spending_by_day";
  title: string;
  /** YYYY-MM. */
  month: string;
  previousMonth: string;
  /** Running total through each day so far; shorter than the month while it is under way. */
  dailyCents: number[];
  /** Running total through each day of the whole previous month. */
  previousDailyCents: number[];
  /** The month's total if the rest goes as the previous month did; null for a finished month. */
  projectedCents: number | null;
}

export interface CategoryComparisonBlock {
  kind: "category_comparison";
  title: string;
  periodLabel: string;
  comparedLabel: string;
  rows: { category: string; cents: number; comparedCents: number }[];
}

export interface TransactionsBlock {
  kind: "transactions";
  title: string;
  items: {
    postedDate: string;
    merchant: string;
    category: string;
    accountName: string;
    /** Negative is money out. */
    amountCents: number;
  }[];
  /** Every matching transaction, of which `items` are the newest. */
  count: number;
  /** Net of `count` transactions; negative is money out. */
  totalCents: number;
  /** The same filters as a Transactions page query string, without the `?`. */
  query: string;
}

export type AdvisorBlock = SpendingByDayBlock | CategoryComparisonBlock | TransactionsBlock;

export interface AdvisorTurn {
  id: string;
  question: string;
  status: AdvisorTurnStatus;
  /** Markdown. A line `{{block:N}}` stands for `blocks` entry N. */
  answer: string | null;
  blocks: { number: number; block: AdvisorBlock }[];
  steps: { summary: string; transactionCount: number }[];
  followUps: string[];
  /** Set on a failed turn. */
  errorCode: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface AdvisorChatResponse {
  chat: AdvisorChatSummary;
  turns: AdvisorTurn[];
}

/** What asking a question returns: the chat it went to and the turn that will answer it. */
export interface AdvisorAskResponse {
  chatId: string;
  turnId: string;
}

export type RecurringKind = "subscription" | "bill" | "loan" | "other";
export type RecurringStatus = "candidate" | "unsure" | "active" | "not_recurring" | "cancelled";
export type RecurringCadence = "weekly" | "biweekly" | "monthly" | "quarterly" | "yearly";
export type RecurringAlertKind = "price_change" | "missed_charge" | "new_subscription";

/** A payment that recurs. Amounts are positive cents: money out. */
export interface RecurringSeries {
  id: string;
  name: string;
  kind: RecurringKind;
  status: RecurringStatus;
  /** Who last decided the status: Budget's detection, Claude's review, or the owner. */
  decidedBy: "detection" | "claude" | "owner";
  cadence: RecurringCadence;
  /** "variable" for a bill whose amount changes from charge to charge. */
  amountKind: "fixed" | "variable";
  /** The median of the last three charges. */
  typicalAmountCents: number;
  monthlyAmountCents: number;
  firstChargeDate: string;
  lastChargeDate: string;
  nextExpectedDate: string;
  /** Expected charges in a row that never came. */
  missedCycles: number;
  /** Two or more expected charges have not come: the owner may have cancelled it. */
  mayHaveEnded: boolean;
  logoUrl: string | null;
  website: string | null;
  accountName: string | null;
  /** Claude's one-line reason for its decision. */
  reviewReason: string | null;
}

export interface RecurringAlert {
  id: string;
  seriesId: string;
  seriesName: string;
  logoUrl: string | null;
  kind: RecurringAlertKind;
  /** The event's date: the charge's, or for a missed charge the day it became overdue. */
  date: string;
  /** A price change's amounts. */
  previousAmountCents: number | null;
  newAmountCents: number | null;
  /** A missed charge's expected date. */
  expectedDate: string | null;
}

/** One charge due in the upcoming window. */
export interface RecurringDue {
  seriesId: string;
  name: string;
  date: string;
  amountCents: number;
  logoUrl: string | null;
  accountName: string | null;
}

export interface RecurringResponse {
  /** The monthly equivalent of every active series that has not stopped. */
  monthlyTotalCents: number;
  /** Charges due from `today` over the next `days` days. */
  upcoming: { days: number; totalCents: number; items: RecurringDue[] };
  /** Open alerts, newest first. */
  alerts: RecurringAlert[];
  /** Series Claude could not decide on: the owner confirms them or not. */
  review: RecurringSeries[];
  /** Series found but not yet reviewed by Claude. */
  reviewingCount: number;
  /** Every active series. */
  series: RecurringSeries[];
  cancelled: RecurringSeries[];
}

export interface RecurringCharge {
  transactionId: string;
  date: string;
  /** Positive: money out. */
  amountCents: number;
  description: string;
  accountName: string;
}

export interface RecurringSeriesResponse {
  series: RecurringSeries;
  /** Newest first. */
  charges: RecurringCharge[];
  alerts: RecurringAlert[];
}

/** The owner's changes to a series. Each one makes the owner its decider. */
export interface RecurringSeriesPatch {
  name?: string;
  kind?: RecurringKind;
  /** "active" confirms it is recurring. */
  status?: "active" | "not_recurring" | "cancelled";
}
