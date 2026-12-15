import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { count, resetLedger, seedAccount, seedInstitution, seedTransaction } from "./helpers";

beforeEach(resetLedger);

describe("schema", () => {
  it("creates every ledger table", async () => {
    const { results } = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table'"
    ).all<{ name: string }>();
    const names = results.map((row) => row.name);
    for (const table of [
      "institutions",
      "accounts",
      "balance_snapshots",
      "categories",
      "plaid_category_map",
      "category_rules",
      "transactions",
      "securities",
      "holdings",
      "investment_transactions",
      "liabilities",
      "sync_runs",
      "recurring_series",
      "recurring_series_keys",
      "recurring_series_charges",
      "recurring_alerts",
    ]) {
      expect(names).toContain(table);
    }
  });

  it("seeds the starting categories and maps every Plaid primary category", async () => {
    expect(await count("categories")).toBe(20);
    const income = await env.DB.prepare("SELECT id FROM categories WHERE is_income = 1").all<{
      id: string;
    }>();
    expect(income.results.map((row) => row.id)).toEqual(["income"]);

    const mapped = await env.DB.prepare(
      "SELECT plaid_category, category_id FROM plaid_category_map"
    ).all<{ plaid_category: string; category_id: string }>();
    const byKey = new Map(mapped.results.map((row) => [row.plaid_category, row.category_id]));
    for (const primary of [
      "INCOME",
      "LOAN_DISBURSEMENTS",
      "LOAN_PAYMENTS",
      "TRANSFER_IN",
      "TRANSFER_OUT",
      "BANK_FEES",
      "ENTERTAINMENT",
      "FOOD_AND_DRINK",
      "GENERAL_MERCHANDISE",
      "HOME_IMPROVEMENT",
      "MEDICAL",
      "PERSONAL_CARE",
      "GENERAL_SERVICES",
      "GOVERNMENT_AND_NON_PROFIT",
      "TRANSPORTATION",
      "TRAVEL",
      "RENT_AND_UTILITIES",
      "OTHER",
    ]) {
      expect(byKey.has(primary), primary).toBe(true);
    }
    expect(byKey.get("FOOD_AND_DRINK_GROCERIES")).toBe("groceries");
    expect(byKey.get("RENT_AND_UTILITIES_RENT")).toBe("housing");
  });

  it("rejects values outside each enumerated column", async () => {
    const institutionId = await seedInstitution();
    const accountId = await seedAccount(institutionId);
    const invalid = [
      env.DB.prepare("UPDATE institutions SET status = 'broken' WHERE id = ?").bind(institutionId),
      env.DB.prepare("UPDATE accounts SET type = 'crypto' WHERE id = ?").bind(accountId),
      env.DB.prepare("UPDATE categories SET stance = 'ignore' WHERE id = 'groceries'"),
      env.DB.prepare(
        "INSERT INTO sync_runs (id, institution_id, triggered_by, started_at) VALUES ('r1', ?, 'magic', 'now')"
      ).bind(institutionId),
      env.DB.prepare(
        "INSERT INTO liabilities (account_id, kind, updated_at) VALUES (?, 'payday', 'now')"
      ).bind(accountId),
    ];
    for (const statement of invalid) {
      await expect(statement.run()).rejects.toThrow(/CHECK constraint/);
    }
    const txn = await seedTransaction(accountId);
    await expect(
      env.DB.prepare("UPDATE transactions SET category_source = 'guess' WHERE id = ?")
        .bind(txn)
        .run()
    ).rejects.toThrow(/CHECK constraint/);
  });

  it("rejects a transaction pointing at a missing category", async () => {
    const accountId = await seedAccount(await seedInstitution());
    await expect(seedTransaction(accountId, { categoryId: "nope" })).rejects.toThrow(/FOREIGN KEY/);
  });

  it("removes an account's data when the account is deleted", async () => {
    const accountId = await seedAccount(await seedInstitution());
    await seedTransaction(accountId);
    await env.DB.prepare(
      "INSERT INTO balance_snapshots (account_id, as_of_date, balance_cents) VALUES (?, '2026-03-15', 100)"
    )
      .bind(accountId)
      .run();
    await env.DB.prepare("DELETE FROM accounts WHERE id = ?").bind(accountId).run();
    expect(await count("transactions")).toBe(0);
    expect(await count("balance_snapshots")).toBe(0);
  });
});
