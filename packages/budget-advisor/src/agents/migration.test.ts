import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), "../../migrations/");

function migrate(db: DatabaseSync, upTo: string) {
  for (const file of readdirSync(MIGRATIONS).sort()) {
    if (file > upTo) break;
    db.exec(readFileSync(`${MIGRATIONS}${file}`, "utf8"));
  }
}

function indexes(db: DatabaseSync): string[] {
  return (
    db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'transactions' AND sql IS NOT NULL ORDER BY name"
      )
      .all() as Array<{ name: string }>
  ).map((row) => row.name);
}

describe("0005: rebuilding transactions for the categoriser", () => {
  it("keeps every row, column and index, and allows the agent source", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    migrate(db, "0004_merchant_details.sql");
    const indexesBefore = indexes(db);
    db.exec(`
      INSERT INTO institutions (id, plaid_item_id, name, created_at) VALUES ('i', 'item', 'Bank', 'now');
      INSERT INTO accounts (id, institution_id, plaid_account_id, name, type)
        VALUES ('a', 'i', 'pa', 'Card', 'credit');
      INSERT INTO transactions (id, account_id, plaid_transaction_id, posted_date, amount_cents,
        merchant_name, description, merchant_key, category_id, category_source, notes, logo_url,
        website, merchant_entity_id, plaid_category_confidence, transfer_group_id, never_pair)
      VALUES ('t', 'a', 'pt', '2026-03-01', -1599, 'Streamflix', 'STREAMFLIX', 'streamflix',
        'entertainment', 'manual', 'shared', 'https://logo', 'streamflix.com', 'ent', 'HIGH',
        'manual:t', 1);
    `);
    const before = db.prepare("SELECT * FROM transactions").get();

    db.exec(readFileSync(`${MIGRATIONS}0005_agents.sql`, "utf8"));

    expect(db.prepare("SELECT * FROM transactions").get()).toEqual({
      ...before,
      category_reason: null,
      agent_reviewed: 0,
    });
    expect(indexes(db)).toEqual([...indexesBefore, "transactions_categoriser"].sort());
    db.exec("UPDATE transactions SET category_source = 'agent', category_reason = 'Streaming'");
    expect(() => db.exec("UPDATE transactions SET category_source = 'guess'")).toThrow();
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });
});
