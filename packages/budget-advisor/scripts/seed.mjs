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
    ["Neighbourhood Pharmacy", "health", "demo-credit", 900, 5500, 1],
  ];

  // Recurring payments, each on a fixed day of the month so detection finds them:
  // [merchant, category, account, day, cents, or null for a bill that varies].
  const monthly = [
    ["Streamflix", "entertainment", "demo-credit", 12, 1599],
    ["Fibre Internet", "utilities", "demo-checking", 8, 6500],
    ["Shield Insurance", "insurance", "demo-checking", 2, 14200],
    ["City Power and Light", "utilities", "demo-checking", 20, null],
  ];
  const daysAgo = (days) => new Date(today.getTime() - days * DAY_MS);
  /** The latest date on `dayOfMonth` that is not after today. */
  const latestOn = (dayOfMonth) => {
    const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), dayOfMonth));
    return date <= today
      ? date
      : new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, dayOfMonth));
  };
  // Streamflix went up with its latest charge; the gym stopped charging ten days ago.
  const streamflixRise = iso(latestOn(12));
  const gymDue = daysAgo(10);
  const gymDay = Math.min(gymDue.getUTCDate(), 28);

  // Logos for some merchants, drawn inline so the preview needs no network; the rest show the
  // letter that stands in when Plaid has no logo.
  const logo = (background, foreground, glyph) =>
    `data:image/svg+xml;utf8,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${background}"/><text x="32" y="43" font-family="Helvetica,Arial,sans-serif" font-size="30" font-weight="700" text-anchor="middle" fill="${foreground}">${glyph}</text></svg>`
    )}`;
  const logos = {
    Streamflix: logo("#141414", "#e50914", "S"),
    Tunewave: logo("#7c4dff", "#ffffff", "T"),
    PowerGym: logo("#d84315", "#ffffff", "PG"),
    "Daily Grind Coffee": logo("#6f4e37", "#ffffff", "DG"),
    "Green Grocer": logo("#2e7d32", "#ffffff", "GG"),
    "Fibre Internet": logo("#1565c0", "#ffffff", "F"),
    "City Transit": logo("#ffb300", "#212121", "CT"),
  };

  // Children before parents, so the foreign keys allow each delete.
  const sql = [
    "recurring_series",
    "rule_suggestions",
    "agent_runs",
    "advisor_blocks",
    "advisor_steps",
    "advisor_turns",
    "advisor_chats",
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
      `INSERT INTO transactions (id, account_id, plaid_transaction_id, posted_date, amount_cents, merchant_name, description, merchant_key, is_pending, category_id, category_source, category_reason, agent_reviewed, transfer_group_id, logo_url)
       VALUES (${quote(id)}, ${quote(accountId)}, ${quote(`plaid-${id}`)}, ${quote(iso(date))}, ${amountCents}, ${quote(merchant)}, ${quote(`${merchant.toUpperCase()} ${between(1000, 9999)}`)}, ${quote(merchant.toLowerCase())}, ${extra.pending ? 1 : 0}, ${quote(categoryId)}, ${quote(extra.claudeReason ? "agent" : categoryId === "uncategorised" ? "none" : "plaid")}, ${quote(extra.claudeReason ?? null)}, ${extra.claudeReason ? 1 : 0}, ${quote(extra.transferGroup ?? null)}, ${quote(logos[merchant] ?? null)});`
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
    for (const [merchant, category, accountId, dayOfMonth, cents] of monthly) {
      const date = day(dayOfMonth);
      const amount =
        cents === null
          ? between(7000, 16000)
          : merchant === "Streamflix" && iso(date) === streamflixRise
            ? 1799
            : cents;
      transaction(date, accountId, -amount, merchant, category);
    }
    if (day(gymDay) < gymDue) {
      transaction(day(gymDay), "demo-credit", -4500, "PowerGym", "personal-care");
    }
  }
  // A subscription that started two months ago, and one that renews yearly.
  for (const monthsAgo of [0, 1, 2]) {
    const started = daysAgo(3);
    transaction(
      new Date(
        Date.UTC(started.getUTCFullYear(), started.getUTCMonth() - monthsAgo, started.getUTCDate())
      ),
      "demo-credit",
      -1099,
      "Tunewave",
      "entertainment"
    );
  }
  transaction(daysAgo(385), "demo-credit", -11999, "CloudBox Storage", "services");
  transaction(daysAgo(20), "demo-credit", -11999, "CloudBox Storage", "services");
  transaction(today, "demo-credit", -1840, "Daily Grind Coffee", "dining", { pending: true });

  // Rows the categoriser filled in, and the rule Budget suggests from them.
  const pawsLatest = latestOn(3);
  for (const monthsAgo of [0, 1, 2]) {
    transaction(
      new Date(Date.UTC(pawsLatest.getUTCFullYear(), pawsLatest.getUTCMonth() - monthsAgo, 3)),
      "demo-credit",
      -between(2500, 6500),
      "Paws and Whiskers",
      "shopping",
      { claudeReason: "Paws and Whiskers is a pet supply shop." }
    );
  }
  sql.push(
    `INSERT INTO rule_suggestions (id, merchant_key, category_id, transaction_count, status, created_at)
     VALUES ('demo-suggestion-1', 'paws and whiskers', 'shopping', 3, 'open', ${quote(today.toISOString())});`
  );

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

  sql.push(...advisorStatements(today, quote, iso));
  return sql;
}

/**
 * A weekly brief and two chats, already answered, so the Advisor screens have something to show.
 * Their figures are made up like the rest; the real advisor answers from the ledger.
 * @param {Date} today
 * @param {(value: unknown) => string} quote
 * @param {(date: Date) => string} iso
 * @returns {string[]}
 */
function advisorStatements(today, quote, iso) {
  const sql = [];
  const daysAgo = (days) => new Date(today.getTime() - days * DAY_MS);
  const at = (date, hours) => new Date(date.getTime() + hours * 60 * 60 * 1000).toISOString();
  const monday = daysAgo((today.getUTCDay() + 6) % 7);
  const lastMonday = new Date(monday.getTime() - 7 * DAY_MS);
  const lastSunday = new Date(monday.getTime() - DAY_MS);
  const monthName = (date) =>
    new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" }).format(date);
  const dayMonth = (date) =>
    new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }).format(
      date
    );
  const thisMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const previousMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));
  const daysIn = (date) =>
    new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  const running = (days, perDay) =>
    Array.from({ length: days }, (_, day) => Math.round(perDay * (day + 1) + (day % 7) * 900));
  const daily = running(today.getUTCDate(), 21_000);
  const previousDaily = running(daysIn(previousMonth), 19_500);
  const soFar = daily.at(-1);
  const sameDayBefore = previousDaily[daily.length - 1];
  const projected = soFar + previousDaily.at(-1) - sameDayBefore;
  const dollars = (cents) => `$${Math.round(cents / 100).toLocaleString("en-US")}`;
  const name = monthName(thisMonth);
  const previousName = monthName(previousMonth);

  function chat({ id, kind, title, weekOf, turns }) {
    sql.push(
      `INSERT INTO advisor_chats (id, kind, title, week_of, created_at, updated_at)
       VALUES (${quote(id)}, ${quote(kind)}, ${quote(title)}, ${quote(weekOf)}, ${quote(turns[0].created)}, ${quote(turns.at(-1).finished)});`
    );
    turns.forEach((turn, position) => {
      const turnId = `${id}-turn-${position}`;
      sql.push(
        `INSERT INTO advisor_turns (id, chat_id, position, question, today, status, answer, follow_ups, deadline_at, created_at, finished_at)
         VALUES (${quote(turnId)}, ${quote(id)}, ${position}, ${quote(turn.question)}, ${quote(iso(today))}, 'done', ${quote(turn.answer.join("\n\n"))}, ${quote(JSON.stringify(turn.followUps))}, ${quote(turn.finished)}, ${quote(turn.created)}, ${quote(turn.finished)});`
      );
      turn.steps.forEach(([summary, count], index) => {
        sql.push(
          `INSERT INTO advisor_steps (turn_id, position, summary, transaction_count) VALUES (${quote(turnId)}, ${index + 1}, ${quote(summary)}, ${count});`
        );
      });
      (turn.blocks ?? []).forEach((block, index) => {
        sql.push(
          `INSERT INTO advisor_blocks (turn_id, number, data) VALUES (${quote(turnId)}, ${index + 1}, ${quote(JSON.stringify(block))});`
        );
      });
    });
  }

  chat({
    id: "seed-chat-month",
    kind: "chat",
    title: "Why am I spending more than last month?",
    weekOf: null,
    turns: [
      {
        question: "Why am I spending more than last month?",
        created: at(today, -2),
        finished: at(today, -1.95),
        steps: [
          [`Spending from 1 to ${dayMonth(today)}: 38 transactions.`, 38],
          [`Spending in ${previousName} to the same day: 31 transactions.`, 31],
        ],
        answer: [
          `You have spent **${dollars(soFar)}** so far in ${name}, **${dollars(soFar - sameDayBefore)} more** than by the same day of ${previousName}.`,
          "{{block:1}}",
          "{{block:2}}",
          "- **Groceries is a real change.** One more visit to Green Grocer than last month.\n- **Shopping is one purchase.** A single order at Everything Store.",
          "{{block:3}}",
        ],
        followUps: [
          "Show the Green Grocer visits",
          `What will ${name} total at this rate?`,
          "Which subscriptions am I paying for?",
        ],
        blocks: [
          {
            kind: "spending_by_day",
            title: "Spending by day",
            month: iso(thisMonth).slice(0, 7),
            previousMonth: iso(previousMonth).slice(0, 7),
            dailyCents: daily,
            previousDailyCents: previousDaily,
            projectedCents: today.getUTCDate() < daysIn(today) ? projected : null,
          },
          {
            kind: "category_comparison",
            title: "What changed",
            periodLabel: name,
            comparedLabel: `${previousName} by the same day`,
            rows: [
              { category: "Groceries", cents: 28_900, comparedCents: 20_100 },
              { category: "Shopping", cents: 8_400, comparedCents: 2_600 },
              { category: "Dining", cents: 14_200, comparedCents: 12_900 },
              { category: "Everything else", cents: 26_800, comparedCents: 14_800 },
            ],
          },
          {
            kind: "transactions",
            title: `Green Grocer in ${name}`,
            items: [3, 7, 11].map((back, index) => ({
              postedDate: iso(daysAgo(back)),
              merchant: "Green Grocer",
              category: "Groceries",
              accountName: "Rewards Card",
              amountCents: -(7_000 + index * 321),
            })),
            count: 3,
            totalCents: -21_963,
            query: `q=Green+Grocer&from=${iso(thisMonth)}`,
          },
        ],
      },
    ],
  });

  chat({
    id: "seed-chat-subscriptions",
    kind: "chat",
    title: "Which subscriptions am I paying for?",
    weekOf: null,
    turns: [
      {
        question: "Which subscriptions am I paying for?",
        created: at(daysAgo(5), 19),
        finished: at(daysAgo(5), 19.05),
        steps: [["Found 6 charges that repeat every month.", 54]],
        answer: [
          "You pay for **6 subscriptions**, about **$94 a month** together.",
          "- **Streaming** is the largest group: three services at about $45 a month.\n- **Cloud storage** has charged the same amount for a year.",
          "If you want to cut one, the streaming services overlap the most.",
        ],
        followUps: ["Which one have I had the longest?"],
      },
    ],
  });

  chat({
    id: "seed-brief-last-week",
    kind: "brief",
    title: `Week of ${dayMonth(lastMonday)}`,
    weekOf: iso(lastMonday),
    turns: [
      {
        question: `Write my weekly brief for ${iso(lastMonday)} to ${iso(lastSunday)}.`,
        created: at(monday, 0.5),
        finished: at(monday, 0.55),
        steps: [
          ["Spending last week: 17 transactions.", 17],
          ["Spending the week before: 15 transactions.", 15],
        ],
        answer: [
          "You spent **$454** last week, about the same as the week before.",
          "- **Groceries ran ahead** of your usual week by about $40.\n- **One sign-in needs repair** before your next sync.",
          "Nothing else stood out.",
        ],
        followUps: ["Why did groceries run ahead?", "How does this month look so far?"],
      },
    ],
  });

  return sql;
}

/**
 * What Claude's review would have decided about the made-up recurring payments, to run after
 * Budget's detection has found them (the preview has no runner): most become active with a clean
 * name, one is left for the owner, and anything else detection found is not recurring. Tunewave,
 * which started recently, gets its new-subscription alert.
 * @param {Date} [now]
 * @returns {string[]}
 */
export function budgetRecurringReviewStatements(now = new Date()) {
  const quote = (value) => (value === null ? "NULL" : `'${String(value).replaceAll("'", "''")}'`);
  const stamp = quote(now.toISOString());
  // [name detection gives it, kind, Claude's reason, status]
  const decisions = [
    ["Maple Street Apartments", "bill", "Rent, paid on the 1st of each month.", "active"],
    ["Car Loan Payment", "loan", "The car loan's monthly repayment.", "active"],
    ["Streamflix", "subscription", "A video streaming subscription.", "active"],
    ["Fibre Internet", "bill", "Home internet, billed monthly.", "active"],
    ["Shield Insurance", "bill", "An insurance premium paid monthly.", "active"],
    ["City Power and Light", "bill", "The electricity bill; it changes with use.", "active"],
    ["PowerGym", "subscription", "A gym membership.", "active"],
    ["Tunewave", "subscription", "A music streaming subscription.", "active"],
    ["CloudBox Storage", "subscription", "Cloud storage, renewed yearly.", "active"],
    [
      "Paws and Whiskers",
      "other",
      "A pet shop charged about monthly: could be a food delivery plan, or just regular visits.",
      "unsure",
    ],
  ];
  return [
    ...decisions.map(
      ([name, kind, reason, status]) =>
        `UPDATE recurring_series SET status = ${quote(status)}, decided_by = 'claude', kind = ${quote(kind)}, review_reason = ${quote(reason)}, updated_at = ${stamp} WHERE name = ${quote(name)};`
    ),
    `UPDATE recurring_series SET status = 'not_recurring', decided_by = 'claude', updated_at = ${stamp} WHERE status = 'candidate';`,
    `INSERT OR IGNORE INTO recurring_alerts (id, series_id, kind, detail, charge_date, created_at)
     SELECT 'demo-alert-tunewave', id, 'new_subscription', '{}', last_charge_date, ${stamp}
     FROM recurring_series WHERE name = 'Tunewave';`,
  ];
}
