import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import {
  applyTransactions,
  InvalidCursorError,
  listTransactions,
  merchantKey,
  setNotes,
} from "../../../src/ledger/transactions";
import {
  count,
  plaidTransaction,
  resetLedger,
  seedAccount,
  seedInstitution,
  seedTransaction,
  transactionByPlaidId,
} from "../helpers";

let accountIds: Map<string, string>;
let accountId: string;

beforeEach(async () => {
  await resetLedger();
  accountId = await seedAccount(await seedInstitution());
  accountIds = new Map([["plaid-acct", accountId]]);
});

const none = { added: [], modified: [], removedIds: [] };

describe("merchantKey", () => {
  it("prefers the merchant, lower-cases and collapses whitespace", () => {
    expect(merchantKey("  Whole   Foods ", "WHOLEFDS #123")).toBe("whole foods");
    expect(merchantKey(null, "SHELL  OIL 5551212")).toBe("shell oil 5551212");
  });
});

describe("applyTransactions", () => {
  it("inserts added rows and reports what it touched", async () => {
    const result = await applyTransactions(env.DB, accountIds, {
      ...none,
      added: [
        plaidTransaction({ plaidTransactionId: "p1" }),
        plaidTransaction({ plaidTransactionId: "p2" }),
      ],
    });
    expect(result).toMatchObject({ added: 2, modified: 0, removed: 0 });
    expect(result.touchedIds).toHaveLength(2);
    expect(await count("transactions")).toBe(2);
    const row = await transactionByPlaidId("p1");
    expect(row).toMatchObject({
      amount_cents: -1000,
      merchant_key: "acme",
      category_source: "none",
    });
  });

  it("leaves identical rows when the same changes are applied twice", async () => {
    const changes = {
      added: [plaidTransaction({ plaidTransactionId: "p1" })],
      modified: [plaidTransaction({ plaidTransactionId: "p2", amountCents: -250 })],
      removedIds: ["p-gone"],
    };
    await applyTransactions(env.DB, accountIds, changes);
    const first = await env.DB.prepare(
      "SELECT * FROM transactions ORDER BY plaid_transaction_id"
    ).all();
    await applyTransactions(env.DB, accountIds, changes);
    const second = await env.DB.prepare(
      "SELECT * FROM transactions ORDER BY plaid_transaction_id"
    ).all();
    expect(second.results).toEqual(first.results);
  });

  it("updates Plaid's columns on a modified row and keeps the owner's", async () => {
    const id = await seedTransaction(accountId, {
      categoryId: "groceries",
      categorySource: "manual",
      notes: "split with Sam",
      transferGroupId: "manual:1",
      amountCents: -1000,
    });
    await applyTransactions(env.DB, accountIds, {
      ...none,
      modified: [
        plaidTransaction({
          plaidTransactionId: `plaid-${id}`,
          amountCents: -1234,
          merchantName: "Acme Market",
        }),
      ],
    });
    expect(await transactionByPlaidId(`plaid-${id}`)).toMatchObject({
      id,
      amount_cents: -1234,
      merchant_key: "acme market",
      category_id: "groceries",
      category_source: "manual",
      notes: "split with Sam",
      transfer_group_id: "manual:1",
    });
  });

  it("carries notes, transfer marking and a manual category from pending to posted", async () => {
    const pendingId = await seedTransaction(accountId, {
      isPending: true,
      categoryId: "dining",
      categorySource: "manual",
      notes: "team lunch",
      transferGroupId: "pair:abc",
    });
    await env.DB.prepare("UPDATE transactions SET never_pair = 1 WHERE id = ?")
      .bind(pendingId)
      .run();

    await applyTransactions(env.DB, accountIds, {
      added: [
        plaidTransaction({
          plaidTransactionId: "posted",
          pendingPlaidTransactionId: `plaid-${pendingId}`,
        }),
      ],
      modified: [],
      // Plaid also reports the pending row as removed; order must not matter.
      removedIds: [`plaid-${pendingId}`],
    });

    expect(await transactionByPlaidId(`plaid-${pendingId}`)).toBeNull();
    expect(await transactionByPlaidId("posted")).toMatchObject({
      category_id: "dining",
      category_source: "manual",
      notes: "team lunch",
      transfer_group_id: "pair:abc",
      never_pair: 1,
      is_pending: 0,
    });
    expect(await count("transactions")).toBe(1);
  });

  it("does not carry a category that was not set by hand", async () => {
    const pendingId = await seedTransaction(accountId, {
      isPending: true,
      categoryId: "dining",
      categorySource: "plaid",
    });
    await applyTransactions(env.DB, accountIds, {
      ...none,
      added: [
        plaidTransaction({
          plaidTransactionId: "posted",
          pendingPlaidTransactionId: `plaid-${pendingId}`,
        }),
      ],
    });
    expect(await transactionByPlaidId("posted")).toMatchObject({
      category_id: "uncategorised",
      category_source: "none",
    });
  });

  it("accepts a posted row whose pending predecessor was never seen", async () => {
    await applyTransactions(env.DB, accountIds, {
      ...none,
      added: [
        plaidTransaction({ plaidTransactionId: "posted", pendingPlaidTransactionId: "unknown" }),
      ],
    });
    expect(await transactionByPlaidId("posted")).toMatchObject({
      notes: null,
      transfer_group_id: null,
    });
  });

  it("is unchanged when a pending-to-posted change is replayed", async () => {
    const pendingId = await seedTransaction(accountId, { isPending: true, notes: "keep me" });
    const changes = {
      ...none,
      added: [
        plaidTransaction({
          plaidTransactionId: "posted",
          pendingPlaidTransactionId: `plaid-${pendingId}`,
        }),
      ],
    };
    await applyTransactions(env.DB, accountIds, changes);
    await applyTransactions(env.DB, accountIds, changes);
    expect(await transactionByPlaidId("posted")).toMatchObject({ notes: "keep me" });
    expect(await count("transactions")).toBe(1);
  });

  it("deletes removed rows and ignores ids it does not know", async () => {
    const id = await seedTransaction(accountId);
    const result = await applyTransactions(env.DB, accountIds, {
      ...none,
      removedIds: [`plaid-${id}`, "never-existed"],
    });
    expect(result.removed).toBe(2);
    expect(await count("transactions")).toBe(0);
  });

  it("skips rows for accounts it does not know", async () => {
    const result = await applyTransactions(env.DB, accountIds, {
      ...none,
      added: [plaidTransaction({ plaidAccountId: "someone-else" })],
    });
    expect(result.touchedIds).toEqual([]);
    expect(await count("transactions")).toBe(0);
  });

  it("writes a thousand rows across several batches", async () => {
    const added = Array.from({ length: 1000 }, (_, i) =>
      plaidTransaction({ plaidTransactionId: `bulk-${i}`, amountCents: -(i + 1) })
    );
    const result = await applyTransactions(env.DB, accountIds, { ...none, added });
    expect(result.touchedIds).toHaveLength(1000);
    expect(await count("transactions")).toBe(1000);
    const total = await env.DB.prepare(
      "SELECT SUM(amount_cents) AS total FROM transactions"
    ).first<{ total: number }>();
    expect(total?.total).toBe(-500500);
  });
});

describe("listTransactions", () => {
  it("returns newest first with account and category names", async () => {
    await seedTransaction(accountId, { id: "old", postedDate: "2026-01-01" });
    await seedTransaction(accountId, {
      id: "new",
      postedDate: "2026-02-01",
      categoryId: "groceries",
      categorySource: "plaid",
    });
    const { items, nextCursor } = await listTransactions(env.DB, {});
    expect(items.map((item) => item.id)).toEqual(["new", "old"]);
    expect(items[0]).toMatchObject({
      accountName: "Checking",
      categoryName: "Groceries",
      isTransfer: false,
      isPending: false,
    });
    expect(nextCursor).toBeNull();
  });

  it("pages through every row exactly once, including rows on the same date", async () => {
    for (let i = 0; i < 7; i++) {
      await seedTransaction(accountId, {
        id: `t${i}`,
        postedDate: i < 4 ? "2026-03-01" : "2026-03-02",
      });
    }
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await listTransactions(env.DB, { limit: 3, cursor });
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
    expect(seen.slice(0, 3)).toEqual(["t6", "t5", "t4"]);
  });

  it("filters by search text, account, category, dates and uncategorised", async () => {
    const other = await seedAccount(await seedInstitution(), { name: "Card" });
    await seedTransaction(accountId, {
      id: "a",
      merchantName: "Trader Joe's",
      categoryId: "groceries",
      categorySource: "plaid",
      postedDate: "2026-03-05",
    });
    await seedTransaction(other, {
      id: "b",
      merchantName: null,
      description: "JOE COFFEE 100%",
      postedDate: "2026-03-10",
    });
    await seedTransaction(other, { id: "c", merchantName: "Shell", postedDate: "2026-04-01" });

    const ids = async (filters: Parameters<typeof listTransactions>[1]) =>
      (await listTransactions(env.DB, filters)).items.map((item) => item.id).sort();

    expect(await ids({ q: "joe" })).toEqual(["a", "b"]);
    expect(await ids({ q: "100%" })).toEqual(["b"]);
    expect(await ids({ q: "%" })).toEqual(["b"]);
    expect(await ids({ accountId: other })).toEqual(["b", "c"]);
    expect(await ids({ categoryId: "groceries" })).toEqual(["a"]);
    expect(await ids({ uncategorised: true })).toEqual(["b", "c"]);
    expect(await ids({ from: "2026-03-06", to: "2026-03-31" })).toEqual(["b"]);
  });

  it("rejects a cursor it did not produce", async () => {
    await expect(listTransactions(env.DB, { cursor: "garbage" })).rejects.toBeInstanceOf(
      InvalidCursorError
    );
  });
});

describe("setNotes", () => {
  it("stores notes, clears blank ones and reports a missing row", async () => {
    const id = await seedTransaction(accountId);
    expect(await setNotes(env.DB, id, "hello")).toBe(true);
    expect((await listTransactions(env.DB, {})).items[0]!.notes).toBe("hello");
    await setNotes(env.DB, id, "   ");
    expect((await listTransactions(env.DB, {})).items[0]!.notes).toBeNull();
    expect(await setNotes(env.DB, "missing", "x")).toBe(false);
  });
});
