/**
 * The JSON shapes the API returns, shared by the Worker and the web app. Money is integer cents;
 * for transactions, negative is money out.
 */

export type AccountType = "depository" | "credit" | "loan" | "investment" | "other";
export type InstitutionStatus = "ok" | "needs_repair" | "error" | "disconnected";
export type SyncTrigger = "initial" | "webhook" | "cron" | "manual";
export type SyncOutcome = "ok" | "needs_repair" | "error";
/** Who chose a transaction's category: the owner, a rule, the categoriser (Claude), Plaid, or nobody. */
export type CategorySource = "manual" | "rule" | "agent" | "plaid" | "none";
export type Stance = "protected" | "flexible" | "minimise";
export type LinkKind = "bank" | "investment";

export interface ApiAccount {
  id: string;
  name: string;
  officialName: string | null;
  type: AccountType;
  subtype: string | null;
  mask: string | null;
  /** For credit and loan accounts, a positive balance is the amount owed. */
  currentBalanceCents: number | null;
  availableBalanceCents: number | null;
  isHidden: boolean;
}

export interface ApiSyncRun {
  triggeredBy: SyncTrigger;
  startedAt: string;
  finishedAt: string | null;
  outcome: SyncOutcome | null;
  added: number;
  modified: number;
  removed: number;
  errorCode: string | null;
}

export interface ApiInstitution {
  id: string;
  name: string;
  status: InstitutionStatus;
  lastSyncedAt: string | null;
  createdAt: string;
  /** True when a connected institution has not synced successfully for too long. */
  isStale: boolean;
  accounts: ApiAccount[];
  lastRun: ApiSyncRun | null;
}

export interface InstitutionsResponse {
  institutions: ApiInstitution[];
  /** Plaid connections used so far, including disconnected ones: a slot is never returned. */
  slotsUsed: number;
  slotLimit: number;
  /** Which Plaid this deployment talks to; null when it has no Plaid settings. */
  plaidEnvironment: "sandbox" | "production" | null;
}

export interface ApiTransaction {
  id: string;
  accountId: string;
  accountName: string;
  postedDate: string;
  amountCents: number;
  merchantName: string | null;
  description: string;
  /** Plaid's logo for the merchant, an https URL; null when Plaid has none. */
  logoUrl: string | null;
  website: string | null;
  isPending: boolean;
  categoryId: string;
  categoryName: string;
  categorySource: CategorySource;
  /** The categoriser's reason, when `categorySource` is "agent". */
  categoryReason: string | null;
  isTransfer: boolean;
  notes: string | null;
}

export interface ApiTransactionSummary {
  /** Every matching transaction, transfers included. */
  count: number;
  /** Money out to categories that are not income, net of refunds. Transfers left out. */
  spentCents: number;
  /** Money in to income categories. Transfers left out. */
  receivedCents: number;
}

export interface TransactionsResponse {
  items: ApiTransaction[];
  nextCursor: string | null;
  /** Totals for everything the filters match. Only on the first page; null when given a cursor. */
  summary: ApiTransactionSummary | null;
}

export interface TransactionDetailResponse {
  transaction: ApiTransaction;
  accountMask: string | null;
  merchant: {
    /** Plaid's merchant name when it has one, otherwise the statement text. */
    name: string;
    year: string;
    visits: number;
    spentCents: number;
    monthlyAverageCents: number;
  };
}

export interface TransactionPatch {
  categoryId?: string;
  /** With `categoryId`: also save a rule for this merchant. */
  saveRule?: boolean;
  notes?: string | null;
  isTransfer?: boolean;
}

export interface ApiCategory {
  id: string;
  name: string;
  parentId: string | null;
  stance: Stance;
  isIncome: boolean;
}

export interface ApiRule {
  id: string;
  merchantKey: string;
  categoryId: string;
  categoryName: string;
}

/** "Always put this merchant in that category?", from agreeing choices for the merchant. */
export interface ApiRuleSuggestion {
  id: string;
  merchantKey: string;
  /** How the merchant appears on screen: Plaid's name for it, or the statement text. */
  merchantName: string;
  logoUrl: string | null;
  categoryId: string;
  categoryName: string;
  transactionCount: number;
}

export interface RuleSuggestionsResponse {
  suggestions: ApiRuleSuggestion[];
}

export interface ApiCategorySpending {
  month: string;
  categoryId: string;
  categoryName: string;
  /** Positive is money spent; refunds reduce it. */
  spentCents: number;
}

export interface ApiMonthlyCashflow {
  month: string;
  incomeCents: number;
  spendingCents: number;
}

export interface ApiNetWorthPoint {
  date: string;
  netWorthCents: number;
  byType: Record<AccountType, number>;
}

export interface ApiMonthCategory {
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
  categories: ApiMonthCategory[];
}

export interface ApiError {
  error: string;
  /** Plaid's error code, when the failure came from Plaid. */
  code?: string;
}

// --- Advisor ---------------------------------------------------------------------------------

export type AdvisorChatKind = "chat" | "brief";
export type AdvisorTurnStatus = "pending" | "running" | "done" | "failed";

/** Why the advisor cannot answer on this deployment, when it cannot. */
export type AdvisorUnavailableReason = "not_configured";

export interface ApiAdvisorChatSummary {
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
  chats: ApiAdvisorChatSummary[];
  /** Null when the advisor can answer; otherwise why not. */
  unavailable: AdvisorUnavailableReason | null;
}

/** Cumulative spending, one entry per day of the month. */
export interface AdvisorSpendingByDayBlock {
  kind: "spending_by_day";
  title: string;
  /** YYYY-MM. */
  month: string;
  previousMonth: string;
  /** Running total through each day so far; shorter than the month while it is under way. */
  dailyCents: number[];
  /** Running total through each day of the whole previous month. */
  previousDailyCents: number[];
  /**
   * The month's total if the rest of it goes as the same days of the previous month did; null
   * for a finished month.
   */
  projectedCents: number | null;
}

export interface AdvisorCategoryComparisonBlock {
  kind: "category_comparison";
  title: string;
  periodLabel: string;
  comparedLabel: string;
  rows: Array<{ category: string; cents: number; comparedCents: number }>;
}

export interface AdvisorTransactionsBlock {
  kind: "transactions";
  title: string;
  items: Array<{
    postedDate: string;
    merchant: string;
    category: string;
    accountName: string;
    /** Negative is money out. */
    amountCents: number;
  }>;
  /** Every matching transaction, of which `items` are the newest. */
  count: number;
  /** Net of `count` transactions; negative is money out. */
  totalCents: number;
  /** The same filters as a Transactions page query string, without the `?`. */
  query: string;
}

export type AdvisorBlock =
  AdvisorSpendingByDayBlock | AdvisorCategoryComparisonBlock | AdvisorTransactionsBlock;

export interface ApiAdvisorTurn {
  id: string;
  question: string;
  status: AdvisorTurnStatus;
  /** Markdown. A line `{{block:N}}` stands for `blocks` entry N. */
  answer: string | null;
  blocks: Array<{ number: number; block: AdvisorBlock }>;
  steps: Array<{ summary: string; transactionCount: number }>;
  followUps: string[];
  /** Set on a failed turn. */
  errorCode: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface AdvisorChatResponse {
  chat: ApiAdvisorChatSummary;
  turns: ApiAdvisorTurn[];
}

// --- recurring payments ---------------------------------------------------------------------

export type RecurringKind = "subscription" | "bill" | "loan" | "other";
export type RecurringStatus = "candidate" | "unsure" | "active" | "not_recurring" | "cancelled";
export type RecurringCadence = "weekly" | "biweekly" | "monthly" | "quarterly" | "yearly";
export type RecurringAlertKind = "price_change" | "missed_charge" | "new_subscription";

export interface ApiRecurringSeries {
  id: string;
  name: string;
  kind: RecurringKind;
  status: RecurringStatus;
  /** Who last decided the status: Budget's detection, Claude's review, or the owner. */
  decidedBy: "detection" | "claude" | "owner";
  cadence: RecurringCadence;
  /** "variable" for a bill whose amount changes from charge to charge. */
  amountKind: "fixed" | "variable";
  /** Positive: money out. The median of the last three charges. */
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

export interface ApiRecurringAlert {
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
export interface ApiRecurringDue {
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
  /** Charges due from `today` over the next RECURRING_UPCOMING_DAYS days. */
  upcoming: { days: number; totalCents: number; items: ApiRecurringDue[] };
  /** Open alerts, newest first. */
  alerts: ApiRecurringAlert[];
  /** Series Claude could not decide on: the owner confirms them or not. */
  review: ApiRecurringSeries[];
  /** Series found but not yet reviewed by Claude. */
  reviewingCount: number;
  /** Every active series. */
  series: ApiRecurringSeries[];
  cancelled: ApiRecurringSeries[];
}

export interface ApiRecurringCharge {
  transactionId: string;
  date: string;
  /** Positive: money out. */
  amountCents: number;
  description: string;
  accountName: string;
}

export interface RecurringSeriesResponse {
  series: ApiRecurringSeries;
  /** Newest first. */
  charges: ApiRecurringCharge[];
  alerts: ApiRecurringAlert[];
}

/** The owner's changes to a series. Each one makes the owner its decider. */
export interface RecurringSeriesPatch {
  name?: string;
  kind?: RecurringKind;
  /** "active" confirms it is recurring. */
  status?: "active" | "not_recurring" | "cancelled";
}
