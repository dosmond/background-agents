import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import {
  dissolveBrokenPairs,
  markTransfer,
  pairTransfers,
  unmarkTransfer,
} from "../../../src/ledger/transfers";
import {
  resetLedger,
  seedAccount,
  seedInstitution,
  seedTransaction,
  transactionRow,
} from "../helpers";

let checking: string;
let card: string;
let savings: string;
let brokerage: string;

beforeEach(async () => {
  await resetLedger();
  const institution = await seedInstitution();
  checking = await seedAccount(institution, { name: "Checking" });
  card = await seedAccount(institution, { name: "Card", type: "credit" });
  savings = await seedAccount(institution, { name: "Savings" });
  brokerage = await seedAccount(await seedInstitution(), { name: "Brokerage", type: "investment" });
});

const SINCE = "2026-01-01";

async function groupOf(id: string): Promise<string | null> {
  return (await transactionRow(id))!.transfer_group_id;
}

async function seedInvestmentCash(
  overrides: Partial<{
    id: string;
    date: string;
    amountCents: number;
    type: string;
    subtype: string;
  }> = {}
) {
  const id = overrides.id ?? `inv-${Math.random().toString(36).slice(2)}`;
  await env.DB.prepare(
    `INSERT INTO investment_transactions (id, account_id, plaid_investment_transaction_id, date, type, subtype, amount_cents, name)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'ACH')`
  )
    .bind(
      id,
      brokerage,
      `plaid-${id}`,
      overrides.date ?? "2026-03-15",
      overrides.type ?? "cash",
      overrides.subtype ?? "deposit",
      overrides.amountCents ?? 50000
    )
    .run();
  return id;
}

async function investmentGroup(id: string): Promise<string | null> {
  const row = await env.DB.prepare(
    "SELECT transfer_group_id FROM investment_transactions WHERE id = ?"
  )
    .bind(id)
    .first<{ transfer_group_id: string | null }>();
  return row!.transfer_group_id;
}

describe("pairTransfers", () => {
  it("pairs a card payment with the credit on the card account", async () => {
    const payment = await seedTransaction(checking, {
      amountCents: -20000,
      postedDate: "2026-03-15",
      plaidCategoryPrimary: "LOAN_PAYMENTS",
    });
    const credit = await seedTransaction(card, { amountCents: 20000, postedDate: "2026-03-16" });
    expect(await pairTransfers(env.DB, SINCE)).toBe(1);
    const group = await groupOf(payment);
    expect(group).toMatch(/^pair:/);
    expect(await groupOf(credit)).toBe(group);
  });

  it("pairs when only the incoming side carries a transfer category", async () => {
    const out = await seedTransaction(checking, { amountCents: -5000 });
    const incoming = await seedTransaction(savings, {
      amountCents: 5000,
      plaidCategoryPrimary: "TRANSFER_IN",
    });
    await pairTransfers(env.DB, SINCE);
    expect(await groupOf(out)).not.toBeNull();
    expect(await groupOf(incoming)).toBe(await groupOf(out));
  });

  it("does not pair opposite amounts when neither looks like a transfer", async () => {
    const purchase = await seedTransaction(card, {
      amountCents: -5000,
      plaidCategoryPrimary: "GENERAL_MERCHANDISE",
    });
    const refund = await seedTransaction(checking, {
      amountCents: 5000,
      plaidCategoryPrimary: "INCOME",
    });
    expect(await pairTransfers(env.DB, SINCE)).toBe(0);
    expect(await groupOf(purchase)).toBeNull();
    expect(await groupOf(refund)).toBeNull();
  });

  it("respects the date window", async () => {
    const out = await seedTransaction(checking, {
      amountCents: -5000,
      postedDate: "2026-03-10",
      plaidCategoryPrimary: "TRANSFER_OUT",
    });
    const sixDaysLater = await seedTransaction(savings, {
      amountCents: 5000,
      postedDate: "2026-03-16",
    });
    expect(await pairTransfers(env.DB, SINCE)).toBe(0);
    await env.DB.prepare("UPDATE transactions SET posted_date = '2026-03-15' WHERE id = ?")
      .bind(sixDaysLater)
      .run();
    expect(await pairTransfers(env.DB, SINCE)).toBe(1);
    expect(await groupOf(out)).not.toBeNull();
  });

  it("requires exact opposite amounts", async () => {
    await seedTransaction(checking, { amountCents: -5000, plaidCategoryPrimary: "TRANSFER_OUT" });
    await seedTransaction(savings, { amountCents: 4999 });
    expect(await pairTransfers(env.DB, SINCE)).toBe(0);
  });

  it("does not pair two entries in the same account", async () => {
    await seedTransaction(checking, { amountCents: -5000, plaidCategoryPrimary: "TRANSFER_OUT" });
    await seedTransaction(checking, { amountCents: 5000, plaidCategoryPrimary: "TRANSFER_IN" });
    expect(await pairTransfers(env.DB, SINCE)).toBe(0);
  });

  it("picks the closest date when several candidates qualify, and uses each row once", async () => {
    const out = await seedTransaction(checking, {
      amountCents: -5000,
      postedDate: "2026-03-10",
      plaidCategoryPrimary: "TRANSFER_OUT",
    });
    const far = await seedTransaction(savings, { amountCents: 5000, postedDate: "2026-03-14" });
    const near = await seedTransaction(savings, { amountCents: 5000, postedDate: "2026-03-11" });
    expect(await pairTransfers(env.DB, SINCE)).toBe(1);
    expect(await groupOf(near)).toBe(await groupOf(out));
    expect(await groupOf(far)).toBeNull();
  });

  it("breaks a tie on date by the lowest id", async () => {
    const out = await seedTransaction(checking, {
      amountCents: -5000,
      plaidCategoryPrimary: "TRANSFER_OUT",
    });
    const b = await seedTransaction(savings, { id: "b-row", amountCents: 5000 });
    const a = await seedTransaction(savings, { id: "a-row", amountCents: 5000 });
    await pairTransfers(env.DB, SINCE);
    expect(await groupOf(a)).toBe(await groupOf(out));
    expect(await groupOf(b)).toBeNull();
  });

  it("leaves a payment to an unconnected card unpaired", async () => {
    const payment = await seedTransaction(checking, {
      amountCents: -20000,
      plaidCategoryPrimary: "LOAN_PAYMENTS",
    });
    expect(await pairTransfers(env.DB, SINCE)).toBe(0);
    expect(await groupOf(payment)).toBeNull();
  });

  it("pairs a checking debit with a brokerage deposit", async () => {
    const debit = await seedTransaction(checking, {
      amountCents: -50000,
      postedDate: "2026-03-14",
    });
    const deposit = await seedInvestmentCash({ amountCents: 50000, date: "2026-03-15" });
    expect(await pairTransfers(env.DB, SINCE)).toBe(1);
    expect(await groupOf(debit)).toMatch(/^pair:/);
    expect(await investmentGroup(deposit)).toBe(await groupOf(debit));
  });

  it("does not pair a bank entry with a dividend or a purchase in the brokerage", async () => {
    await seedTransaction(checking, { amountCents: -50000 });
    await seedInvestmentCash({ amountCents: 50000, subtype: "dividend" });
    await seedInvestmentCash({ amountCents: 50000, type: "sell", subtype: "sell" });
    expect(await pairTransfers(env.DB, SINCE)).toBe(0);
  });

  it("leaves rows that are already grouped or marked never-pair alone", async () => {
    const grouped = await seedTransaction(checking, {
      amountCents: -5000,
      plaidCategoryPrimary: "TRANSFER_OUT",
      transferGroupId: "manual:x",
    });
    await seedTransaction(savings, { amountCents: 5000 });
    const never = await seedTransaction(checking, {
      amountCents: -7000,
      plaidCategoryPrimary: "TRANSFER_OUT",
    });
    await env.DB.prepare("UPDATE transactions SET never_pair = 1 WHERE id = ?").bind(never).run();
    await seedTransaction(savings, { amountCents: 7000 });
    expect(await pairTransfers(env.DB, SINCE)).toBe(0);
    expect(await groupOf(grouped)).toBe("manual:x");
  });

  it("is stable when run again", async () => {
    const out = await seedTransaction(checking, {
      amountCents: -5000,
      plaidCategoryPrimary: "TRANSFER_OUT",
    });
    await seedTransaction(savings, { amountCents: 5000 });
    await pairTransfers(env.DB, SINCE);
    const group = await groupOf(out);
    expect(await pairTransfers(env.DB, SINCE)).toBe(0);
    expect(await groupOf(out)).toBe(group);
  });

  it("only considers pairs near or after the given date", async () => {
    await seedTransaction(checking, {
      amountCents: -5000,
      postedDate: "2025-06-01",
      plaidCategoryPrimary: "TRANSFER_OUT",
    });
    await seedTransaction(savings, { amountCents: 5000, postedDate: "2025-06-01" });
    expect(await pairTransfers(env.DB, "2026-01-01")).toBe(0);
    expect(await pairTransfers(env.DB, "2025-06-03")).toBe(1);
  });
});

describe("dissolveBrokenPairs", () => {
  it("frees the remaining side when the other is removed", async () => {
    const out = await seedTransaction(checking, { amountCents: -5000, transferGroupId: "pair:1" });
    const incoming = await seedTransaction(savings, {
      amountCents: 5000,
      transferGroupId: "pair:1",
    });
    await env.DB.prepare("DELETE FROM transactions WHERE id = ?").bind(incoming).run();
    await dissolveBrokenPairs(env.DB);
    expect(await groupOf(out)).toBeNull();
  });

  it("frees both sides when an amount changes", async () => {
    const out = await seedTransaction(checking, { amountCents: -5100, transferGroupId: "pair:1" });
    const incoming = await seedTransaction(savings, {
      amountCents: 5000,
      transferGroupId: "pair:1",
    });
    await dissolveBrokenPairs(env.DB);
    expect(await groupOf(out)).toBeNull();
    expect(await groupOf(incoming)).toBeNull();
  });

  it("keeps intact pairs, bank-to-brokerage pairs and manual marks", async () => {
    const out = await seedTransaction(checking, { amountCents: -5000, transferGroupId: "pair:1" });
    await seedTransaction(savings, { amountCents: 5000, transferGroupId: "pair:1" });
    const debit = await seedTransaction(checking, {
      amountCents: -50000,
      transferGroupId: "pair:2",
    });
    const deposit = await seedInvestmentCash({ amountCents: 50000 });
    await env.DB.prepare(
      "UPDATE investment_transactions SET transfer_group_id = 'pair:2' WHERE id = ?"
    )
      .bind(deposit)
      .run();
    const manual = await seedTransaction(checking, {
      amountCents: -900,
      transferGroupId: "manual:1",
    });
    await dissolveBrokenPairs(env.DB);
    expect(await groupOf(out)).toBe("pair:1");
    expect(await groupOf(debit)).toBe("pair:2");
    expect(await investmentGroup(deposit)).toBe("pair:2");
    expect(await groupOf(manual)).toBe("manual:1");
  });
});

describe("manual marking", () => {
  it("marks a single row as a transfer", async () => {
    const id = await seedTransaction(checking);
    expect(await markTransfer(env.DB, id)).toBe(true);
    expect(await groupOf(id)).toMatch(/^manual:/);
    expect(await markTransfer(env.DB, "missing")).toBe(false);
  });

  it("does not replace an existing pair when marking", async () => {
    const id = await seedTransaction(checking, { transferGroupId: "pair:1" });
    await markTransfer(env.DB, id);
    expect(await groupOf(id)).toBe("pair:1");
  });

  it("unmarking clears both sides and stops the row being paired again", async () => {
    const out = await seedTransaction(checking, {
      amountCents: -5000,
      plaidCategoryPrimary: "TRANSFER_OUT",
    });
    const incoming = await seedTransaction(savings, { amountCents: 5000 });
    await pairTransfers(env.DB, SINCE);
    expect(await unmarkTransfer(env.DB, out)).toBe(true);
    expect(await groupOf(out)).toBeNull();
    expect(await groupOf(incoming)).toBeNull();
    expect(await pairTransfers(env.DB, SINCE)).toBe(0);
    expect(await unmarkTransfer(env.DB, "missing")).toBe(false);
  });

  it("marking again after unmarking makes the row a transfer once more", async () => {
    const id = await seedTransaction(checking);
    await unmarkTransfer(env.DB, id);
    await markTransfer(env.DB, id);
    expect(await transactionRow(id)).toMatchObject({ never_pair: 0 });
    expect(await groupOf(id)).toMatch(/^manual:/);
  });
});
