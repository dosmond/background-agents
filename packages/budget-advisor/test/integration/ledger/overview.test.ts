import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import {
  accountIdsByPlaidId,
  setAccountHidden,
  upsertAccounts,
} from "../../../src/ledger/accounts";
import {
  replaceHoldings,
  snapshotBalances,
  upsertInvestmentTransactions,
  upsertLiabilities,
  upsertSecurities,
} from "../../../src/ledger/investments";
import { cashflowByMonth, netWorthSeries, spendingByCategory } from "../../../src/ledger/overview";
import type { PlaidAccount } from "../../../src/plaid/types";
import { count, resetLedger, seedAccount, seedInstitution, seedTransaction } from "../helpers";

let institution: string;
let checking: string;

beforeEach(async () => {
  await resetLedger();
  institution = await seedInstitution();
  checking = await seedAccount(institution);
});

function plaidAccount(overrides: Partial<PlaidAccount> = {}): PlaidAccount {
  return {
    plaidAccountId: "p-checking",
    name: "Checking",
    officialName: null,
    type: "depository",
    subtype: "checking",
    mask: "0000",
    currentBalanceCents: 10000,
    availableBalanceCents: 9000,
    ...overrides,
  };
}

async function snapshot(accountId: string, date: string, balanceCents: number) {
  await env.DB.prepare(
    "INSERT INTO balance_snapshots (account_id, as_of_date, balance_cents) VALUES (?, ?, ?)"
  )
    .bind(accountId, date, balanceCents)
    .run();
}

describe("spending and cashflow", () => {
  it("nets a refund against its category and groups by month", async () => {
    await seedTransaction(checking, {
      amountCents: -10000,
      categoryId: "shopping",
      postedDate: "2026-03-05",
    });
    await seedTransaction(checking, {
      amountCents: 2500,
      categoryId: "shopping",
      postedDate: "2026-03-20",
    });
    await seedTransaction(checking, {
      amountCents: -4000,
      categoryId: "groceries",
      postedDate: "2026-03-07",
    });
    await seedTransaction(checking, {
      amountCents: -1000,
      categoryId: "shopping",
      postedDate: "2026-04-01",
    });
    expect(await spendingByCategory(env.DB, "2026-03-01", "2026-04-30")).toEqual([
      { month: "2026-03", categoryId: "groceries", categoryName: "Groceries", spentCents: 4000 },
      { month: "2026-03", categoryId: "shopping", categoryName: "Shopping", spentCents: 7500 },
      { month: "2026-04", categoryId: "shopping", categoryName: "Shopping", spentCents: 1000 },
    ]);
  });

  it("leaves transfers and income out of spending, and counts uncategorised rows", async () => {
    await seedTransaction(checking, { amountCents: -20000, transferGroupId: "pair:1" });
    await seedTransaction(checking, { amountCents: 300000, categoryId: "income" });
    await seedTransaction(checking, { amountCents: -700 });
    expect(await spendingByCategory(env.DB, "2026-03-01", "2026-03-31")).toEqual([
      {
        month: "2026-03",
        categoryId: "uncategorised",
        categoryName: "Uncategorised",
        spentCents: 700,
      },
    ]);
  });

  it("reports income and spending per month without transfers", async () => {
    await seedTransaction(checking, {
      amountCents: 300000,
      categoryId: "income",
      postedDate: "2026-03-01",
    });
    await seedTransaction(checking, {
      amountCents: -120000,
      categoryId: "housing",
      postedDate: "2026-03-02",
    });
    await seedTransaction(checking, {
      amountCents: 2500,
      categoryId: "shopping",
      postedDate: "2026-03-09",
    });
    await seedTransaction(checking, {
      amountCents: -50000,
      transferGroupId: "manual:1",
      postedDate: "2026-03-10",
    });
    await seedTransaction(checking, {
      amountCents: 50000,
      transferGroupId: "pair:9",
      postedDate: "2026-03-10",
    });
    expect(await cashflowByMonth(env.DB, "2026-03-01", "2026-03-31")).toEqual([
      { month: "2026-03", incomeCents: 300000, spendingCents: 117500 },
    ]);
  });

  it("counts a pending row once", async () => {
    await seedTransaction(checking, { amountCents: -1500, isPending: true, categoryId: "dining" });
    const [row] = await spendingByCategory(env.DB, "2026-03-01", "2026-03-31");
    expect(row!.spentCents).toBe(1500);
  });

  it("respects the date range inclusively and hidden accounts", async () => {
    await seedTransaction(checking, { amountCents: -100, postedDate: "2026-02-28" });
    await seedTransaction(checking, { amountCents: -200, postedDate: "2026-03-01" });
    await seedTransaction(checking, { amountCents: -400, postedDate: "2026-03-31" });
    const hidden = await seedAccount(institution, { isHidden: true });
    await seedTransaction(hidden, { amountCents: -99999, postedDate: "2026-03-15" });
    const rows = await cashflowByMonth(env.DB, "2026-03-01", "2026-03-31");
    expect(rows).toEqual([{ month: "2026-03", incomeCents: 0, spendingCents: 600 }]);
  });
});

describe("net worth", () => {
  it("is assets minus debts, per day, carrying the latest balance forward", async () => {
    const card = await seedAccount(institution, { type: "credit" });
    const brokerage = await seedAccount(institution, { type: "investment" });
    await snapshot(checking, "2026-03-01", 100000);
    await snapshot(card, "2026-03-01", 20000);
    await snapshot(brokerage, "2026-03-02", 500000);
    await snapshot(checking, "2026-03-03", 90000);

    const series = await netWorthSeries(env.DB, "2026-03-01", "2026-03-04");
    expect(series.map((point) => [point.date, point.netWorthCents])).toEqual([
      ["2026-03-01", 80000],
      ["2026-03-02", 580000],
      ["2026-03-03", 570000],
      ["2026-03-04", 570000],
    ]);
    expect(series[3]!.byType).toEqual({
      depository: 90000,
      investment: 500000,
      other: 0,
      credit: 20000,
      loan: 0,
    });
  });

  it("starts from each account's latest snapshot before the range", async () => {
    await snapshot(checking, "2026-01-10", 11111);
    await snapshot(checking, "2026-02-10", 50000);
    const series = await netWorthSeries(env.DB, "2026-03-01", "2026-03-02");
    expect(series.map((point) => point.netWorthCents)).toEqual([50000, 50000]);
  });

  it("omits days before any account was connected and skips hidden accounts", async () => {
    const hidden = await seedAccount(institution, { isHidden: true });
    await snapshot(hidden, "2026-03-01", 999999);
    await snapshot(checking, "2026-03-03", 1000);
    const series = await netWorthSeries(env.DB, "2026-03-01", "2026-03-04");
    expect(series.map((point) => point.date)).toEqual(["2026-03-03", "2026-03-04"]);
    expect(series[0]!.netWorthCents).toBe(1000);
  });

  it("returns nothing for an empty or inverted range", async () => {
    expect(await netWorthSeries(env.DB, "2026-03-01", "2026-03-04")).toEqual([]);
    await snapshot(checking, "2026-03-01", 1);
    expect(await netWorthSeries(env.DB, "2026-03-05", "2026-03-01")).toEqual([]);
  });

  it("subtracts loans", async () => {
    const loan = await seedAccount(institution, { type: "loan" });
    await snapshot(checking, "2026-03-01", 100000);
    await snapshot(loan, "2026-03-01", 250000);
    const [point] = await netWorthSeries(env.DB, "2026-03-01", "2026-03-01");
    expect(point!.netWorthCents).toBe(-150000);
  });
});

describe("accounts and snapshots", () => {
  it("upserts accounts without overwriting the hidden flag or a known balance with nothing", async () => {
    await upsertAccounts(env.DB, institution, [plaidAccount()]);
    const ids = await accountIdsByPlaidId(env.DB, institution);
    const id = ids.get("p-checking")!;
    await setAccountHidden(env.DB, id, true);
    await upsertAccounts(env.DB, institution, [
      plaidAccount({ name: "Everyday Checking", currentBalanceCents: null }),
    ]);
    const row = await env.DB.prepare("SELECT * FROM accounts WHERE id = ?")
      .bind(id)
      .first<Record<string, unknown>>();
    expect(row).toMatchObject({
      name: "Everyday Checking",
      is_hidden: 1,
      current_balance_cents: 10000,
    });
    expect(await setAccountHidden(env.DB, "missing", true)).toBe(false);
  });

  it("snapshots each account's balance and lets the last write of a day win", async () => {
    await upsertAccounts(env.DB, institution, [plaidAccount()]);
    await snapshotBalances(env.DB, institution, "2026-03-15");
    await upsertAccounts(env.DB, institution, [plaidAccount({ currentBalanceCents: 12345 })]);
    await snapshotBalances(env.DB, institution, "2026-03-15");
    const { results } = await env.DB.prepare(
      "SELECT as_of_date, balance_cents FROM balance_snapshots"
    ).all();
    // The seeded checking account has no balance, so only the upserted account is snapshotted.
    expect(results).toEqual([{ as_of_date: "2026-03-15", balance_cents: 12345 }]);
  });
});

describe("investments and liabilities", () => {
  it("stores securities, replaces the day's holdings and keeps earlier days", async () => {
    const brokerage = await seedAccount(institution, { type: "investment" });
    const accounts = new Map([["p-brokerage", brokerage]]);
    const securities = await upsertSecurities(env.DB, [
      { plaidSecurityId: "s-vti", name: "Vanguard Total", ticker: "VTI", type: "etf" },
      { plaidSecurityId: "s-bnd", name: "Vanguard Bond", ticker: "BND", type: "etf" },
    ]);
    const holding = (plaidSecurityId: string, valueCents: number) => ({
      plaidAccountId: "p-brokerage",
      plaidSecurityId,
      quantity: 1,
      priceCents: valueCents,
      valueCents,
      costBasisCents: null,
    });
    await replaceHoldings(
      env.DB,
      accounts,
      securities,
      [holding("s-vti", 100), holding("s-bnd", 200)],
      "2026-03-14"
    );
    await replaceHoldings(env.DB, accounts, securities, [holding("s-vti", 150)], "2026-03-15");
    await replaceHoldings(env.DB, accounts, securities, [holding("s-vti", 175)], "2026-03-15");

    const { results } = await env.DB.prepare(
      "SELECT as_of_date, value_cents FROM holdings ORDER BY as_of_date, value_cents"
    ).all();
    expect(results).toEqual([
      { as_of_date: "2026-03-14", value_cents: 100 },
      { as_of_date: "2026-03-14", value_cents: 200 },
      { as_of_date: "2026-03-15", value_cents: 175 },
    ]);
    // Upserting the same securities again does not duplicate them.
    await upsertSecurities(env.DB, [
      { plaidSecurityId: "s-vti", name: "Renamed", ticker: "VTI", type: "etf" },
    ]);
    expect(await count("securities")).toBe(2);
  });

  it("upserts investment transactions without losing a transfer marking", async () => {
    const brokerage = await seedAccount(institution, { type: "investment" });
    const accounts = new Map([["p-brokerage", brokerage]]);
    const txn = {
      plaidInvestmentTransactionId: "inv-1",
      plaidAccountId: "p-brokerage",
      plaidSecurityId: null,
      date: "2026-03-11",
      type: "cash",
      subtype: "deposit",
      quantity: 0,
      amountCents: 100000,
      feesCents: 0,
      name: "ACH DEPOSIT",
    };
    await upsertInvestmentTransactions(env.DB, accounts, new Map(), [txn]);
    await env.DB.prepare("UPDATE investment_transactions SET transfer_group_id = 'pair:1'").run();
    await upsertInvestmentTransactions(env.DB, accounts, new Map(), [
      { ...txn, name: "ACH DEPOSIT (posted)" },
    ]);
    const { results } = await env.DB.prepare(
      "SELECT name, amount_cents, transfer_group_id FROM investment_transactions"
    ).all();
    expect(results).toEqual([
      { name: "ACH DEPOSIT (posted)", amount_cents: 100000, transfer_group_id: "pair:1" },
    ]);
  });

  it("upserts a liability per account and skips unknown accounts", async () => {
    const card = await seedAccount(institution, { type: "credit" });
    const accounts = new Map([["p-card", card]]);
    const liability = {
      plaidAccountId: "p-card",
      kind: "credit" as const,
      aprBps: 2149,
      minimumPaymentCents: 3500,
      nextDueDate: "2026-04-05",
      lastStatementBalanceCents: 170877,
    };
    const now = new Date("2026-03-15T10:00:00Z");
    await upsertLiabilities(
      env.DB,
      accounts,
      [liability, { ...liability, plaidAccountId: "p-unknown" }],
      now
    );
    await upsertLiabilities(env.DB, accounts, [{ ...liability, aprBps: 2249 }], now);
    const { results } = await env.DB.prepare(
      "SELECT account_id, kind, apr_bps FROM liabilities"
    ).all();
    expect(results).toEqual([{ account_id: card, kind: "credit", apr_bps: 2249 }]);
  });
});
