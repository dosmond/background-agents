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
