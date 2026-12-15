// Made-up Budget data, so the screens can be looked at before any real account is connected:
// three institutions, five accounts and eighteen months of transactions and balances up to today.
// The amounts come from a fixed seed, so the same day always produces the same ledger.
// Local development only. `seed-dev.mjs` prints these as SQL; the authenticated preview runs them.

const MONTHS_OF_HISTORY = 18;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * One SQL statement per entry that replaces everything in a Budget database with the made-up data.
 * Dates run up to `now`'s calendar day where this machine is, which is the day the screens show.
 * @param {Date} [now]
 * @returns {string[]}
 */
export function budgetSeedStatements(now = new Date()) {
  const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  let state = 42;
  function random() {
    state = (state * 1664525 + 1013904223) % 2 ** 32;
    return state / 2 ** 32;
  }
  const between = (low, high) => Math.round(low + random() * (high - low));
  const iso = (date) => date.toISOString().slice(0, 10);
  const quote = (value) => (value === null ? "NULL" : `'${String(value).replaceAll("'", "''")}'`);

  const start = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - MONTHS_OF_HISTORY, 1)
  );
  const hoursAgo = (hours) => new Date(now.getTime() - hours * 60 * 60 * 1000).toISOString();

  const institutions = [
    { id: "demo-bank", name: "Demo Bank", status: "ok", lastSyncedAt: hoursAgo(2) },
    { id: "demo-card", name: "Demo Card Co", status: "needs_repair", lastSyncedAt: hoursAgo(80) },
    { id: "demo-broker", name: "Demo Brokerage", status: "ok", lastSyncedAt: hoursAgo(5) },
  ];

  const accounts = [
    {
      id: "demo-checking",
      institution: "demo-bank",
      name: "Everyday Checking",
      type: "depository",
      subtype: "checking",
      mask: "1234",
      balance: 420000,
    },
    {
      id: "demo-savings",
      institution: "demo-bank",
      name: "Rainy Day Savings",
      type: "depository",
      subtype: "savings",
      mask: "5678",
      balance: 1500000,
    },
    {
      id: "demo-credit",
      institution: "demo-card",
      name: "Rewards Card",
      type: "credit",
      subtype: "credit card",
      mask: "9012",
      balance: 135000,
    },
    {
      id: "demo-brokerage",
      institution: "demo-broker",
      name: "Index Fund Account",
      type: "investment",
      subtype: "brokerage",
      mask: "3456",
      balance: 6200000,
    },
    {
      id: "demo-loan",
      institution: "demo-bank",
      name: "Car Loan",
      type: "loan",
      subtype: "auto",
      mask: "7890",
      balance: 1150000,
    },
  ];

  // [merchant, category, account, lowest cents, highest cents, times per month]
  const spending = [
    ["Green Grocer", "groceries", "demo-credit", 4000, 14000, 6],
    ["Corner Market", "groceries", "demo-checking", 1200, 4500, 3],
    ["Noodle House", "dining", "demo-credit", 1800, 6500, 5],
    ["Daily Grind Coffee", "dining", "demo-credit", 450, 900, 9],
    ["City Transit", "transport", "demo-credit", 250, 600, 12],
    ["Fuel Stop", "transport", "demo-credit", 3500, 6500, 2],
    ["Everything Store", "shopping", "demo-credit", 1500, 12000, 4],
    ["Streamflix", "entertainment", "demo-credit", 1599, 1599, 1],
    ["City Power and Light", "utilities", "demo-checking", 7000, 16000, 1],
    ["Fibre Internet", "utilities", "demo-checking", 6500, 6500, 1],
    ["Neighbourhood Pharmacy", "health", "demo-credit", 900, 5500, 1],
    ["Shield Insurance", "insurance", "demo-checking", 14200, 14200, 1],
  ];

  // Children before parents, so the foreign keys allow each delete.
  const sql = [
    "sync_runs",
    "liabilities",
    "investment_transactions",
    "holdings",
    "securities",
    "transactions",
    "category_rules",
    "balance_snapshots",
    "accounts",
    "institutions",
  ].map((table) => `DELETE FROM ${table};`);

  for (const institution of institutions) {
    sql.push(
      `INSERT INTO institutions (id, plaid_item_id, name, access_token_encrypted, status, last_synced_at, created_at)
       VALUES (${quote(institution.id)}, ${quote(`item-${institution.id}`)}, ${quote(institution.name)}, NULL, ${quote(institution.status)}, ${quote(institution.lastSyncedAt)}, ${quote(start.toISOString())});`
    );
  }
  for (const account of accounts) {
    sql.push(
      `INSERT INTO accounts (id, institution_id, plaid_account_id, name, type, subtype, mask, current_balance_cents)
       VALUES (${quote(account.id)}, ${quote(account.institution)}, ${quote(`plaid-${account.id}`)}, ${quote(account.name)}, ${quote(account.type)}, ${quote(account.subtype)}, ${quote(account.mask)}, ${account.balance});`
    );
  }

  let sequence = 0;
  function transaction(date, accountId, amountCents, merchant, categoryId, extra = {}) {
    if (date > today) return;
    sequence += 1;
    const id = `demo-txn-${sequence}`;
    sql.push(
      `INSERT INTO transactions (id, account_id, plaid_transaction_id, posted_date, amount_cents, merchant_name, description, merchant_key, is_pending, category_id, category_source, transfer_group_id)
       VALUES (${quote(id)}, ${quote(accountId)}, ${quote(`plaid-${id}`)}, ${quote(iso(date))}, ${amountCents}, ${quote(merchant)}, ${quote(`${merchant.toUpperCase()} ${between(1000, 9999)}`)}, ${quote(merchant.toLowerCase())}, ${extra.pending ? 1 : 0}, ${quote(categoryId)}, ${quote(categoryId === "uncategorised" ? "none" : "plaid")}, ${quote(extra.transferGroup ?? null)});`
    );
  }

  for (let month = 0; month <= MONTHS_OF_HISTORY; month++) {
    const day = (number) =>
      new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + month, number));
    transaction(day(1), "demo-checking", -185000, "Maple Street Apartments", "housing");
    transaction(day(15), "demo-checking", 310000, "Acme Payroll", "income");
    transaction(day(28), "demo-checking", 310000, "Acme Payroll", "income");
    transaction(day(5), "demo-checking", -38500, "Car Loan Payment", "debt");
    // A move to savings: both sides are one transfer and count in no total.
    transaction(day(16), "demo-checking", -60000, "Transfer to Savings", "transfers", {
      transferGroup: `pair:demo-${month}`,
    });
    transaction(day(16), "demo-savings", 60000, "Transfer from Checking", "transfers", {
      transferGroup: `pair:demo-${month}`,
    });
    if (month % 5 === 2)
      transaction(
        day(between(8, 20)),
        "demo-credit",
        -between(42000, 95000),
        "Skyline Air",
        "travel"
      );
    if (month % 4 === 1)
      transaction(
        day(between(3, 25)),
        "demo-checking",
        -between(2000, 9000),
        "POS 4471 UNKNOWN",
        "uncategorised"
      );
    for (const [merchant, category, accountId, low, high, perMonth] of spending) {
      for (let count = 0; count < perMonth; count++) {
        transaction(day(between(1, 28)), accountId, -between(low, high), merchant, category);
      }
    }
  }
  transaction(today, "demo-credit", -1840, "Daily Grind Coffee", "dining", { pending: true });

  // A balance for each account every week, drifting towards today's balance.
  const totalDays = Math.round((today.getTime() - start.getTime()) / DAY_MS);
  const growth = {
    "demo-checking": 0.9,
    "demo-savings": 0.35,
    "demo-credit": 1.1,
    "demo-brokerage": 0.7,
    "demo-loan": 1.45,
  };
  for (const account of accounts) {
    for (let offset = 0; offset <= totalDays; offset += 7) {
      const progress = offset / totalDays;
      const from = account.balance * growth[account.id];
      const wobble = 1 + (random() - 0.5) * 0.04;
      const balance = Math.round((from + (account.balance - from) * progress) * wobble);
      sql.push(
        `INSERT INTO balance_snapshots (account_id, as_of_date, balance_cents) VALUES (${quote(account.id)}, ${quote(iso(new Date(start.getTime() + offset * DAY_MS)))}, ${balance});`
      );
    }
    sql.push(
      `INSERT OR REPLACE INTO balance_snapshots (account_id, as_of_date, balance_cents) VALUES (${quote(account.id)}, ${quote(iso(today))}, ${account.balance});`
    );
  }

  return sql;
}
