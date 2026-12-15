/**
 * The JSON shapes the API returns, shared by the Worker and the web app. Money is integer cents;
 * for transactions, negative is money out.
 */

export type AccountType = "depository" | "credit" | "loan" | "investment" | "other";
export type InstitutionStatus = "ok" | "needs_repair" | "error" | "disconnected";
export type SyncTrigger = "initial" | "webhook" | "cron" | "manual";
export type SyncOutcome = "ok" | "needs_repair" | "error";
export type CategorySource = "manual" | "rule" | "plaid" | "none";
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
}

export interface ApiTransaction {
  id: string;
  accountId: string;
  accountName: string;
  postedDate: string;
  amountCents: number;
  merchantName: string | null;
  description: string;
  isPending: boolean;
  categoryId: string;
  categoryName: string;
  categorySource: CategorySource;
  isTransfer: boolean;
  notes: string | null;
}

export interface TransactionsResponse {
  items: ApiTransaction[];
  nextCursor: string | null;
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

export interface ApiError {
  error: string;
  /** Plaid's error code, when the failure came from Plaid. */
  code?: string;
}
