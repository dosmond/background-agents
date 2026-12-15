import type { JWK } from "jose";
/**
 * Normalised records returned by the Plaid client. No Plaid field name appears outside this
 * folder. Money is integer cents; for transactions, negative means money out.
 */

export type AccountType = "depository" | "credit" | "loan" | "investment" | "other";

export interface PlaidAccount {
  plaidAccountId: string;
  name: string;
  officialName: string | null;
  type: AccountType;
  subtype: string | null;
  /** Last four digits only. */
  mask: string | null;
  /** As Plaid reports it: for credit and loan accounts, a positive balance is the amount owed. */
  currentBalanceCents: number | null;
  availableBalanceCents: number | null;
}

export interface PlaidTransaction {
  plaidTransactionId: string;
  plaidAccountId: string;
  postedDate: string;
  authorizedDate: string | null;
  amountCents: number;
  merchantName: string | null;
  description: string;
  isPending: boolean;
  /** Set on a posted transaction that replaces an earlier pending one. */
  pendingPlaidTransactionId: string | null;
  plaidCategory: string | null;
  plaidCategoryPrimary: string | null;
  /** How sure Plaid is of its category, as Plaid says it: VERY_HIGH, HIGH, MEDIUM, LOW or UNKNOWN. */
  plaidCategoryConfidence: string | null;
  /** The merchant's logo, or failing that the first counterparty's. Always an https URL. */
  logoUrl: string | null;
  website: string | null;
  /** Plaid's id for the merchant: the same across differently worded statement lines. */
  merchantEntityId: string | null;
}

export interface TransactionsPage {
  added: PlaidTransaction[];
  modified: PlaidTransaction[];
  removedIds: string[];
  /** Non-investment accounts on the Item, with cached balances. */
  accounts: PlaidAccount[];
  /** Empty when Plaid has no transaction data ready yet. */
  nextCursor: string;
  hasMore: boolean;
}

export interface PlaidSecurity {
  plaidSecurityId: string;
  name: string | null;
  ticker: string | null;
  type: string | null;
}

export interface PlaidHolding {
  plaidAccountId: string;
  plaidSecurityId: string;
  quantity: number;
  priceCents: number | null;
  valueCents: number;
  costBasisCents: number | null;
}

export interface HoldingsResult {
  accounts: PlaidAccount[];
  holdings: PlaidHolding[];
  securities: PlaidSecurity[];
}

export interface PlaidInvestmentTransaction {
  plaidInvestmentTransactionId: string;
  plaidAccountId: string;
  plaidSecurityId: string | null;
  date: string;
  type: string;
  subtype: string | null;
  quantity: number;
  /** Negative when cash leaves the account (a purchase), positive when cash arrives. */
  amountCents: number;
  feesCents: number;
  name: string;
}

export interface InvestmentTransactionsPage {
  transactions: PlaidInvestmentTransaction[];
  securities: PlaidSecurity[];
  /** Total rows available for the requested range, across all pages. */
  total: number;
}

export type LiabilityKind = "credit" | "mortgage" | "student";

export interface PlaidLiability {
  plaidAccountId: string;
  kind: LiabilityKind;
  /** Annual rate in basis points (hundredths of a percent). */
  aprBps: number | null;
  minimumPaymentCents: number | null;
  nextDueDate: string | null;
  lastStatementBalanceCents: number | null;
}

export type PlaidProduct = "transactions" | "investments" | "liabilities";

export interface PlaidItem {
  itemId: string;
  institutionName: string | null;
  /** The products enabled on this Item that the ledger uses. */
  products: PlaidProduct[];
}

/** A new connection of one of two kinds, or a repair of an existing one (update mode). */
export type LinkTokenRequest = { kind: "bank" | "investment" } | { accessToken: string };

interface InvestmentTransactionsRange {
  startDate: string;
  endDate: string;
  offset: number;
}

export interface PlaidClient {
  createLinkToken(request: LinkTokenRequest): Promise<string>;
  exchangePublicToken(publicToken: string): Promise<{ accessToken: string; itemId: string }>;
  getItem(accessToken: string): Promise<PlaidItem>;
  /** Cached balances; never the separately billed real-time balance call. */
  getAccounts(accessToken: string): Promise<PlaidAccount[]>;
  syncTransactionsPage(accessToken: string, cursor: string | null): Promise<TransactionsPage>;
  getHoldings(accessToken: string): Promise<HoldingsResult>;
  getInvestmentTransactionsPage(
    accessToken: string,
    range: InvestmentTransactionsRange
  ): Promise<InvestmentTransactionsPage>;
  getLiabilities(accessToken: string): Promise<PlaidLiability[]>;
  removeItem(accessToken: string): Promise<void>;
  /** Sandbox only: makes the Item's sign-in stop working, as an expired bank sign-in would. */
  resetSandboxLogin(accessToken: string): Promise<void>;
  getWebhookVerificationKey(keyId: string): Promise<JWK>;
}
