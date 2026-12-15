import { describe, expect, it } from "vitest";
import holdingsFixture from "../../test/fixtures/plaid/holdings.json";
import investmentFixture from "../../test/fixtures/plaid/investment-transactions.json";
import liabilitiesFixture from "../../test/fixtures/plaid/liabilities.json";
import syncFixture from "../../test/fixtures/plaid/transactions-sync.json";
import {
  normalizeAccount,
  normalizeHoldings,
  normalizeInvestmentTransactions,
  normalizeItem,
  normalizeLiabilities,
  normalizeTransaction,
  normalizeTransactionsSync,
  toCents,
} from "./normalize";

const base = { transaction_id: "t", account_id: "a", date: "2026-01-01" };

describe("amounts", () => {
  it("converts dollars to cents without floating point drift", () => {
    expect(toCents(19.99)).toBe(1999);
    expect(toCents(0.07)).toBe(7);
    expect(toCents(1708.77)).toBe(170877);
    expect(toCents(4.35)).toBe(435);
  });

  it("stores money out as negative and money in as positive", () => {
    expect(normalizeTransaction({ ...base, amount: 19.99 }).amountCents).toBe(-1999);
    expect(normalizeTransaction({ ...base, amount: -1500 }).amountCents).toBe(150000);
    expect(normalizeTransaction({ ...base, amount: 0.07 }).amountCents).toBe(-7);
  });

  it("never produces negative zero", () => {
    expect(Object.is(normalizeTransaction({ ...base, amount: 0 }).amountCents, 0)).toBe(true);
  });
});

describe("merchant details", () => {
  it("falls back to a counterparty's logo when the transaction has none", () => {
    const row = normalizeTransaction({
      ...base,
      amount: 1,
      counterparties: [{ logo_url: null }, { logo_url: "https://logos.example/acme.png" }],
    });
    expect(row.logoUrl).toBe("https://logos.example/acme.png");
  });

  it("keeps only https logos", () => {
    const insecure = { ...base, amount: 1, logo_url: "http://logos.example/acme.png" };
    expect(normalizeTransaction(insecure).logoUrl).toBeNull();
    expect(normalizeTransaction({ ...base, amount: 1, logo_url: "not a url" }).logoUrl).toBeNull();
  });

  it("leaves every detail null when Plaid has none", () => {
    expect(normalizeTransaction({ ...base, amount: 1 })).toMatchObject({
      plaidCategoryConfidence: null,
      logoUrl: null,
      website: null,
      merchantEntityId: null,
    });
  });
});

describe("transactions sync page", () => {
  const page = normalizeTransactionsSync(syncFixture);

  it("carries the cursor, paging flag and removed ids", () => {
    expect(page.nextCursor).toBe("cursor-2");
    expect(page.hasMore).toBe(false);
    expect(page.removedIds).toEqual(["txn-old-pending"]);
  });

  it("normalises a posted transaction that replaces a pending one", () => {
    expect(page.added[0]).toEqual({
      plaidTransactionId: "txn-coffee",
      plaidAccountId: "acc-card",
      postedDate: "2026-03-14",
      authorizedDate: "2026-03-13",
      amountCents: -433,
      merchantName: "Starbucks",
      description: "STARBUCKS STORE 01234 SEATTLE WA",
      isPending: false,
      pendingPlaidTransactionId: "txn-coffee-pending",
      plaidCategory: "FOOD_AND_DRINK_COFFEE",
      plaidCategoryPrimary: "FOOD_AND_DRINK",
      plaidCategoryConfidence: "VERY_HIGH",
      logoUrl: "https://plaid-merchant-logos.plaid.com/starbucks_956.png",
      website: "starbucks.com",
      merchantEntityId: "NZAJQ5wYdo1W1p39X5q5gpb15OMe39pj4pJBb",
    });
  });

  it("falls back to the name when there is no original description or merchant", () => {
    const paycheck = page.added[1]!;
    expect(paycheck.merchantName).toBeNull();
    expect(paycheck.description).toBe("ACME CORP PAYROLL");
    expect(paycheck.amountCents).toBe(150000);
  });

  it("marks pending transactions", () => {
    expect(page.added[2]!.isPending).toBe(true);
    expect(page.added[2]!.pendingPlaidTransactionId).toBeNull();
  });

  it("tolerates a missing category and optional fields", () => {
    const modified = page.modified[0]!;
    expect(modified.plaidCategory).toBeNull();
    expect(modified.plaidCategoryPrimary).toBeNull();
    expect(modified.authorizedDate).toBeNull();
    expect(modified.isPending).toBe(false);
  });

  it("treats an empty response as no data and no cursor", () => {
    expect(normalizeTransactionsSync({})).toEqual({
      added: [],
      modified: [],
      removedIds: [],
      accounts: [],
      nextCursor: "",
      hasMore: false,
    });
  });
});

describe("accounts", () => {
  it("keeps Plaid's balance sign and only the mask", () => {
    const card = normalizeTransactionsSync(syncFixture).accounts[1]!;
    expect(card).toEqual({
      plaidAccountId: "acc-card",
      name: "Plaid Credit Card",
      officialName: null,
      type: "credit",
      subtype: "credit card",
      mask: "3333",
      currentBalanceCents: 41000,
      availableBalanceCents: null,
    });
  });

  it("maps the legacy brokerage type to investment and unknown types to other", () => {
    expect(normalizeAccount({ account_id: "a", name: "n", type: "brokerage" }).type).toBe(
      "investment"
    );
    expect(normalizeAccount({ account_id: "a", name: "n", type: "payroll" }).type).toBe("other");
  });
});

describe("investments", () => {
  it("normalises holdings and securities", () => {
    const result = normalizeHoldings(holdingsFixture);
    expect(result.accounts[0]!.type).toBe("investment");
    expect(result.holdings[0]).toEqual({
      plaidAccountId: "acc-brokerage",
      plaidSecurityId: "sec-vti",
      quantity: 10.5,
      priceCents: 25025,
      valueCents: 262763,
      costBasisCents: 200000,
    });
    expect(result.holdings[1]!.costBasisCents).toBeNull();
    expect(result.securities[0]).toEqual({
      plaidSecurityId: "sec-vti",
      name: "Vanguard Total Stock Market ETF",
      ticker: "VTI",
      type: "etf",
    });
  });

  it("stores a purchase as cash out and a deposit as cash in", () => {
    const page = normalizeInvestmentTransactions(investmentFixture);
    expect(page.total).toBe(2);
    expect(page.transactions[0]).toMatchObject({
      plaidInvestmentTransactionId: "inv-buy",
      amountCents: -50050,
      feesCents: 125,
      quantity: 2,
      type: "buy",
    });
    expect(page.transactions[1]).toMatchObject({
      plaidSecurityId: null,
      amountCents: 100000,
      type: "cash",
      subtype: "deposit",
    });
  });
});

describe("liabilities", () => {
  const liabilities = normalizeLiabilities(liabilitiesFixture);

  it("uses the purchase rate for a card", () => {
    expect(liabilities[0]).toEqual({
      plaidAccountId: "acc-card",
      kind: "credit",
      aprBps: 2149,
      minimumPaymentCents: 3500,
      nextDueDate: "2026-04-05",
      lastStatementBalanceCents: 170877,
    });
  });

  it("normalises mortgages and student loans", () => {
    expect(liabilities[1]).toMatchObject({
      kind: "mortgage",
      aprBps: 399,
      minimumPaymentCents: 314154,
    });
    expect(liabilities[2]).toMatchObject({
      kind: "student",
      aprBps: 525,
      minimumPaymentCents: 2500,
    });
  });

  it("returns nothing when Plaid reports no liabilities", () => {
    expect(
      normalizeLiabilities({ liabilities: { credit: null, mortgage: null, student: null } })
    ).toEqual([]);
  });
});

describe("item", () => {
  it("lists only the products the ledger uses", () => {
    const item = normalizeItem({
      item: {
        item_id: "item-1",
        institution_name: "First Platypus Bank",
        products: ["transactions"],
        billed_products: ["transactions", "liabilities", "auth"],
      },
    });
    expect(item).toEqual({
      itemId: "item-1",
      institutionName: "First Platypus Bank",
      products: ["transactions", "liabilities"],
    });
  });
});
