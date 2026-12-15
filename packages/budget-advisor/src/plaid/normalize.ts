import type {
  AccountType,
  HoldingsResult,
  InvestmentTransactionsPage,
  LiabilityKind,
  PlaidAccount,
  PlaidHolding,
  PlaidInvestmentTransaction,
  PlaidItem,
  PlaidLiability,
  PlaidProduct,
  PlaidSecurity,
  PlaidTransaction,
  TransactionsPage,
} from "./types";

// Raw Plaid shapes, limited to the fields the ledger reads.

interface RawAccount {
  account_id: string;
  name: string;
  official_name?: string | null;
  type: string;
  subtype?: string | null;
  mask?: string | null;
  balances?: { current?: number | null; available?: number | null };
}

interface RawTransaction {
  transaction_id: string;
  account_id: string;
  amount: number;
  date: string;
  authorized_date?: string | null;
  name?: string | null;
  merchant_name?: string | null;
  original_description?: string | null;
  pending?: boolean;
  pending_transaction_id?: string | null;
  personal_finance_category?: {
    primary?: string | null;
    detailed?: string | null;
    confidence_level?: string | null;
  } | null;
  logo_url?: string | null;
  website?: string | null;
  merchant_entity_id?: string | null;
  counterparties?: Array<{ logo_url?: string | null }> | null;
}

export interface RawTransactionsSync {
  added?: RawTransaction[];
  modified?: RawTransaction[];
  removed?: Array<{ transaction_id: string }>;
  accounts?: RawAccount[];
  next_cursor?: string;
  has_more?: boolean;
}

interface RawSecurity {
  security_id: string;
  name?: string | null;
  ticker_symbol?: string | null;
  type?: string | null;
}

export interface RawHoldings {
  accounts?: RawAccount[];
  holdings?: Array<{
    account_id: string;
    security_id: string;
    quantity: number;
    institution_price?: number | null;
    institution_value: number;
    cost_basis?: number | null;
  }>;
  securities?: RawSecurity[];
}

export interface RawInvestmentTransactions {
  investment_transactions?: Array<{
    investment_transaction_id: string;
    account_id: string;
    security_id?: string | null;
    date: string;
    name?: string | null;
    quantity?: number | null;
    amount: number;
    fees?: number | null;
    type: string;
    subtype?: string | null;
  }>;
  securities?: RawSecurity[];
  total_investment_transactions?: number;
}

export interface RawLiabilities {
  liabilities?: {
    credit?: Array<{
      account_id: string | null;
      aprs?: Array<{ apr_type: string; apr_percentage: number }>;
      minimum_payment_amount?: number | null;
      next_payment_due_date?: string | null;
      last_statement_balance?: number | null;
    }> | null;
    mortgage?: Array<{
      account_id: string;
      interest_rate?: { percentage?: number | null } | null;
      next_monthly_payment?: number | null;
      next_payment_due_date?: string | null;
    }> | null;
    student?: Array<{
      account_id: string | null;
      interest_rate_percentage?: number | null;
      minimum_payment_amount?: number | null;
      next_payment_due_date?: string | null;
    }> | null;
  };
}

export interface RawItem {
  item?: {
    item_id: string;
    institution_name?: string | null;
    products?: string[];
    billed_products?: string[];
  };
}

/** Dollars as Plaid sends them (a decimal number) to integer cents, sign unchanged. */
export function toCents(dollars: number): number {
  return Math.round(dollars * 100);
}

function toCentsOrNull(dollars: number | null | undefined): number | null {
  return dollars === null || dollars === undefined ? null : toCents(dollars);
}

/** Plaid reports money out as positive; the ledger stores money out as negative. */
function flipToLedgerCents(dollars: number): number {
  const cents = toCents(dollars);
  return cents === 0 ? 0 : -cents;
}

const ACCOUNT_TYPES: Record<string, AccountType> = {
  depository: "depository",
  credit: "credit",
  loan: "loan",
  investment: "investment",
  brokerage: "investment",
};

export function normalizeAccount(raw: RawAccount): PlaidAccount {
  return {
    plaidAccountId: raw.account_id,
    name: raw.name,
    officialName: raw.official_name ?? null,
    type: ACCOUNT_TYPES[raw.type] ?? "other",
    subtype: raw.subtype ?? null,
    mask: raw.mask ?? null,
    currentBalanceCents: toCentsOrNull(raw.balances?.current),
    availableBalanceCents: toCentsOrNull(raw.balances?.available),
  };
}

/** An https URL, or null: a logo is shown in the owner's browser, so nothing else is kept. */
function httpsUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

function logoUrl(raw: RawTransaction): string | null {
  const own = httpsUrl(raw.logo_url);
  if (own) return own;
  for (const counterparty of raw.counterparties ?? []) {
    const logo = httpsUrl(counterparty.logo_url);
    if (logo) return logo;
  }
  return null;
}

export function normalizeTransaction(raw: RawTransaction): PlaidTransaction {
  return {
    plaidTransactionId: raw.transaction_id,
    plaidAccountId: raw.account_id,
    postedDate: raw.date,
    authorizedDate: raw.authorized_date ?? null,
    amountCents: flipToLedgerCents(raw.amount),
    merchantName: raw.merchant_name?.trim() || null,
    description: (raw.original_description ?? raw.name ?? raw.merchant_name ?? "").trim(),
    isPending: raw.pending ?? false,
    pendingPlaidTransactionId: raw.pending_transaction_id ?? null,
    plaidCategory: raw.personal_finance_category?.detailed ?? null,
    plaidCategoryPrimary: raw.personal_finance_category?.primary ?? null,
    plaidCategoryConfidence: raw.personal_finance_category?.confidence_level ?? null,
    logoUrl: logoUrl(raw),
    website: raw.website?.trim() || null,
    merchantEntityId: raw.merchant_entity_id ?? null,
  };
}

export function normalizeTransactionsSync(raw: RawTransactionsSync): TransactionsPage {
  return {
    added: (raw.added ?? []).map(normalizeTransaction),
    modified: (raw.modified ?? []).map(normalizeTransaction),
    removedIds: (raw.removed ?? []).map((entry) => entry.transaction_id),
    accounts: (raw.accounts ?? []).map(normalizeAccount),
    nextCursor: raw.next_cursor ?? "",
    hasMore: raw.has_more ?? false,
  };
}

function normalizeSecurity(raw: RawSecurity): PlaidSecurity {
  return {
    plaidSecurityId: raw.security_id,
    name: raw.name ?? null,
    ticker: raw.ticker_symbol ?? null,
    type: raw.type ?? null,
  };
}

export function normalizeHoldings(raw: RawHoldings): HoldingsResult {
  const holdings: PlaidHolding[] = (raw.holdings ?? []).map((holding) => ({
    plaidAccountId: holding.account_id,
    plaidSecurityId: holding.security_id,
    quantity: holding.quantity,
    priceCents: toCentsOrNull(holding.institution_price),
    valueCents: toCents(holding.institution_value),
    costBasisCents: toCentsOrNull(holding.cost_basis),
  }));
  return {
    accounts: (raw.accounts ?? []).map(normalizeAccount),
    holdings,
    securities: (raw.securities ?? []).map(normalizeSecurity),
  };
}

export function normalizeInvestmentTransactions(
  raw: RawInvestmentTransactions
): InvestmentTransactionsPage {
  const transactions: PlaidInvestmentTransaction[] = (raw.investment_transactions ?? []).map(
    (entry) => ({
      plaidInvestmentTransactionId: entry.investment_transaction_id,
      plaidAccountId: entry.account_id,
      plaidSecurityId: entry.security_id ?? null,
      date: entry.date,
      type: entry.type,
      subtype: entry.subtype ?? null,
      quantity: entry.quantity ?? 0,
      amountCents: flipToLedgerCents(entry.amount),
      feesCents: toCents(entry.fees ?? 0),
      name: (entry.name ?? "").trim(),
    })
  );
  return {
    transactions,
    securities: (raw.securities ?? []).map(normalizeSecurity),
    total: raw.total_investment_transactions ?? transactions.length,
  };
}

function percentToBps(percent: number | null | undefined): number | null {
  return percent === null || percent === undefined ? null : Math.round(percent * 100);
}

export function normalizeLiabilities(raw: RawLiabilities): PlaidLiability[] {
  const result: PlaidLiability[] = [];
  const push = (
    accountId: string | null,
    kind: LiabilityKind,
    rest: Omit<PlaidLiability, "plaidAccountId" | "kind">
  ) => {
    if (accountId) result.push({ plaidAccountId: accountId, kind, ...rest });
  };

  for (const credit of raw.liabilities?.credit ?? []) {
    const aprs = credit.aprs ?? [];
    const purchase = aprs.find((apr) => apr.apr_type === "purchase_apr") ?? aprs[0];
    push(credit.account_id, "credit", {
      aprBps: percentToBps(purchase?.apr_percentage),
      minimumPaymentCents: toCentsOrNull(credit.minimum_payment_amount),
      nextDueDate: credit.next_payment_due_date ?? null,
      lastStatementBalanceCents: toCentsOrNull(credit.last_statement_balance),
    });
  }
  for (const mortgage of raw.liabilities?.mortgage ?? []) {
    push(mortgage.account_id, "mortgage", {
      aprBps: percentToBps(mortgage.interest_rate?.percentage),
      minimumPaymentCents: toCentsOrNull(mortgage.next_monthly_payment),
      nextDueDate: mortgage.next_payment_due_date ?? null,
      lastStatementBalanceCents: null,
    });
  }
  for (const student of raw.liabilities?.student ?? []) {
    push(student.account_id, "student", {
      aprBps: percentToBps(student.interest_rate_percentage),
      minimumPaymentCents: toCentsOrNull(student.minimum_payment_amount),
      nextDueDate: student.next_payment_due_date ?? null,
      lastStatementBalanceCents: null,
    });
  }
  return result;
}

const LEDGER_PRODUCTS: PlaidProduct[] = ["transactions", "investments", "liabilities"];

export function normalizeItem(raw: RawItem): PlaidItem {
  const enabled = new Set([...(raw.item?.products ?? []), ...(raw.item?.billed_products ?? [])]);
  return {
    itemId: raw.item?.item_id ?? "",
    institutionName: raw.item?.institution_name ?? null,
    products: LEDGER_PRODUCTS.filter((product) => enabled.has(product)),
  };
}
