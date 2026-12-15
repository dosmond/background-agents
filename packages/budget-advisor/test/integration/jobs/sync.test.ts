import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { PLAID_PAGE_SIZE, SYNC_MAX_RETRIES } from "../../../src/constants";
import type { BudgetDeps, SyncMessage } from "../../../src/deps";
import { enqueueAllInstitutions, runSyncJob } from "../../../src/jobs/queue";
import { createWebhookVerifier } from "../../../src/plaid-webhook";
import { syncInstitution } from "../../../src/jobs/sync";
import type { PlaidAccount, PlaidInvestmentTransaction } from "../../../src/plaid/types";
import { fakePlaid, page, plaidError, type FakePlaidScript } from "../fake-plaid";
import {
  count,
  institutionRow,
  plaidTransaction,
  resetLedger,
  seedConnectedInstitution,
  seedInstitution,
  transactionByPlaidId,
} from "../helpers";

const NOW = new Date("2026-03-20T12:00:00Z");
let institutionId: string;
const agentRuns: string[] = [];

beforeEach(async () => {
  agentRuns.length = 0;
  await resetLedger();
  institutionId = await seedConnectedInstitution();
});

const checking: PlaidAccount = {
  plaidAccountId: "plaid-acct",
  name: "Checking",
  officialName: null,
  type: "depository",
  subtype: "checking",
  mask: "0000",
  currentBalanceCents: 123400,
  availableBalanceCents: 120000,
};

/** Deps for a host with Plaid settings, talking to a scripted Plaid. */
function deps(script: FakePlaidScript, sent: SyncMessage[] = []): BudgetDeps {
  return {
    db: env.DB,
    plaid: {
      client: fakePlaid(script).client,
      environment: "sandbox",
      tokenEncryptionKey: env.TEST_TOKEN_ENCRYPTION_KEY,
    },
    advisor: {
      model: "claude-test",
      startRun: async ({ runPath }) => void agentRuns.push(runPath),
      credential: async () => "claude-setup-token",
    },
    enqueueSync: async (message) => void sent.push(message),
    verifyWebhook: createWebhookVerifier(),
    now: () => NOW,
  };
}

function run(
  script: FakePlaidScript,
  trigger: SyncMessage["trigger"] = "webhook",
  id = institutionId
) {
  const plaid = fakePlaid(script);
  const runDeps: BudgetDeps = {
    ...deps({}),
    plaid: {
      client: plaid.client,
      environment: "sandbox",
      tokenEncryptionKey: env.TEST_TOKEN_ENCRYPTION_KEY,
    },
  };
  return { plaid, result: syncInstitution(runDeps, { institutionId: id, trigger }) };
}

const threePages = (): FakePlaidScript["pages"] => [
  page({
    accounts: [checking],
    added: [plaidTransaction({ plaidTransactionId: "a" })],
    nextCursor: "c1",
    hasMore: true,
  }),
  page({
    accounts: [checking],
    added: [plaidTransaction({ plaidTransactionId: "b" })],
    nextCursor: "c2",
    hasMore: true,
  }),
  page({
    accounts: [checking],
    added: [plaidTransaction({ plaidTransactionId: "c", plaidCategoryPrimary: "TRAVEL" })],
    nextCursor: "c3",
  }),
];

async function ledgerState() {
  const { results } = await env.DB.prepare(
    `SELECT plaid_transaction_id, amount_cents, category_id, category_source, transfer_group_id IS NOT NULL AS grouped
     FROM transactions ORDER BY plaid_transaction_id`
  ).all();
  return results;
}

async function lastRun() {
  return env.DB.prepare(
    "SELECT * FROM sync_runs ORDER BY started_at DESC, rowid DESC LIMIT 1"
  ).first<{
    triggered_by: string;
    outcome: string;
    added: number;
    modified: number;
    removed: number;
    error_code: string | null;
    error_message: string | null;
    finished_at: string | null;
  }>();
}

describe("transactions sync", () => {
  it("stores every row of a multi-page first sync and saves the final cursor", async () => {
    const { plaid, result } = run({ pages: threePages() });
    expect(await result).toEqual({ outcome: "ok" });
    expect(plaid.callsTo("syncTransactionsPage").map((args) => args[1])).toEqual([
      null,
      "c1",
      "c2",
    ]);
    expect(await count("transactions")).toBe(3);
    expect(await institutionRow(institutionId)).toMatchObject({
      transactions_cursor: "c3",
      status: "ok",
      last_synced_at: NOW.toISOString(),
    });
    expect(await lastRun()).toMatchObject({
      triggered_by: "webhook",
      outcome: "ok",
      added: 3,
      modified: 0,
      removed: 0,
    });
  });

  it("categorises new rows, stores accounts and snapshots balances", async () => {
    await run({ pages: threePages() }).result;
    expect(await transactionByPlaidId("c")).toMatchObject({
      category_id: "travel",
      category_source: "plaid",
    });
    const account = await env.DB.prepare(
      "SELECT name, current_balance_cents FROM accounts"
    ).first();
    expect(account).toEqual({ name: "Checking", current_balance_cents: 123400 });
    const snapshot = await env.DB.prepare(
      "SELECT as_of_date, balance_cents FROM balance_snapshots"
    ).first();
    expect(snapshot).toEqual({ as_of_date: "2026-03-20", balance_cents: 123400 });
  });

  it("starts the categoriser after a sync that brought new rows, and only then", async () => {
    await run({ pages: threePages() }).result;
    expect(agentRuns).toEqual([expect.stringMatching(/^\/budget\/agent-runs\//)]);
    await env.DB.prepare("UPDATE agent_runs SET status = 'done'").run();
    await run({ pages: [page({ nextCursor: "c9" })] }).result;
    expect(agentRuns).toHaveLength(1);
  });

  it("changes nothing when run again with no new data", async () => {
    await run({ pages: threePages() }).result;
    const before = await ledgerState();
    const { plaid, result } = run({});
    expect(await result).toEqual({ outcome: "ok" });
    expect(plaid.callsTo("syncTransactionsPage").map((args) => args[1])).toEqual(["c3"]);
    expect(await ledgerState()).toEqual(before);
    expect((await institutionRow(institutionId))!.transactions_cursor).toBe("c3");
  });

  it("leaves the cursor unset after a mid-sync failure, and a rerun matches a clean run", async () => {
    const pages = threePages()!;
    const failed = run({ pages: [pages[0]!, plaidError("INSTITUTION_DOWN", "INSTITUTION_ERROR")] });
    expect(await failed.result).toEqual({
      outcome: "error",
      retryable: true,
      errorCode: "INSTITUTION_DOWN",
    });
    expect((await institutionRow(institutionId))!.transactions_cursor).toBeNull();
    expect(await lastRun()).toMatchObject({ outcome: "error", error_code: "INSTITUTION_DOWN" });

    await run({ pages: threePages() }).result;
    const afterRerun = await ledgerState();

    await resetLedger();
    institutionId = await seedConnectedInstitution();
    await run({ pages: threePages() }).result;
    expect(afterRerun).toEqual(await ledgerState());
    expect(afterRerun).toHaveLength(3);
  });

  it("applies the same changes twice without duplicating when the cursor was not saved", async () => {
    await run({ pages: threePages() }).result;
    // Simulate a run that applied its changes but failed before saving the cursor.
    await env.DB.prepare("UPDATE institutions SET transactions_cursor = NULL").run();
    const before = await ledgerState();
    await run({ pages: threePages() }).result;
    expect(await ledgerState()).toEqual(before);
  });

  it("restarts from the starting cursor when Plaid's data changes mid-pagination", async () => {
    const pages = threePages()!;
    const { plaid, result } = run({
      pages: [
        pages[0]!,
        plaidError("TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION", "TRANSACTIONS_ERROR"),
        ...threePages()!,
      ],
    });
    expect(await result).toEqual({ outcome: "ok" });
    expect(plaid.callsTo("syncTransactionsPage").map((args) => args[1])).toEqual([
      null,
      "c1",
      null,
      "c1",
      "c2",
    ]);
    expect(await count("transactions")).toBe(3);
  });

  it("gives up as retryable when the data keeps changing", async () => {
    const mutation = () =>
      plaidError("TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION", "TRANSACTIONS_ERROR");
    const { result } = run({ pages: [mutation(), mutation(), mutation(), mutation(), mutation()] });
    expect(await result).toMatchObject({ outcome: "error", retryable: true });
    expect(await count("transactions")).toBe(0);
  });

  it("finishes normally and keeps the cursor unset when Plaid has no data ready", async () => {
    const { result } = run({ pages: [page({ accounts: [checking], nextCursor: "" })] }, "initial");
    expect(await result).toEqual({ outcome: "ok" });
    expect(await institutionRow(institutionId)).toMatchObject({
      transactions_cursor: null,
      status: "ok",
    });
    expect(await lastRun()).toMatchObject({ outcome: "ok", added: 0 });
  });

  it("stores the accounts of an Item whose history is not ready yet", async () => {
    await run({ accounts: [checking], pages: [page()] }).result;
    expect(await env.DB.prepare("SELECT name FROM accounts").first()).toEqual({
      name: "Checking",
    });
    expect((await institutionRow(institutionId))?.transactions_cursor).toBeNull();
  });

  it("refreshes the balance of an account with no new transactions", async () => {
    await run({ pages: threePages() }).result;
    await run({ accounts: [{ ...checking, currentBalanceCents: 99900 }] }).result;
    expect(await env.DB.prepare("SELECT current_balance_cents FROM accounts").first()).toEqual({
      current_balance_cents: 99900,
    });
  });

  it("refetches the whole history once when asked, keeping what the owner set", async () => {
    await run({ pages: threePages() }).result;
    await env.DB.prepare(
      `UPDATE transactions SET notes = 'shared', category_id = 'travel', category_source = 'manual'
       WHERE plaid_transaction_id = 'a'`
    ).run();
    await env.DB.prepare("UPDATE institutions SET refetch_requested = 1 WHERE id = ?")
      .bind(institutionId)
      .run();

    const logoUrl = "https://plaid-merchant-logos.plaid.com/acme.png";
    const { plaid, result } = run({
      pages: [
        page({
          added: [
            plaidTransaction({
              plaidTransactionId: "a",
              logoUrl,
              website: "acme.com",
              merchantEntityId: "entity-acme",
              plaidCategoryConfidence: "HIGH",
            }),
          ],
          nextCursor: "c9",
        }),
      ],
    });
    expect(await result).toEqual({ outcome: "ok" });

    expect(plaid.callsTo("syncTransactionsPage")[0]![1]).toBeNull();
    expect(
      await env.DB.prepare(
        `SELECT logo_url, website, merchant_entity_id, plaid_category_confidence, notes,
           category_id, category_source FROM transactions WHERE plaid_transaction_id = 'a'`
      ).first()
    ).toEqual({
      logo_url: logoUrl,
      website: "acme.com",
      merchant_entity_id: "entity-acme",
      plaid_category_confidence: "HIGH",
      notes: "shared",
      category_id: "travel",
      category_source: "manual",
    });
    expect(await count("transactions")).toBe(3);
    expect(await institutionRow(institutionId)).toMatchObject({
      transactions_cursor: "c9",
      refetch_requested: 0,
    });

    const next = run({ pages: [page({ nextCursor: "c10" })] });
    await next.result;
    expect(next.plaid.callsTo("syncTransactionsPage")[0]![1]).toBe("c9");
  });

  it("keeps a refetch requested until Plaid has data to send", async () => {
    await env.DB.prepare("UPDATE institutions SET refetch_requested = 1 WHERE id = ?")
      .bind(institutionId)
      .run();
    await run({ pages: [page({ accounts: [checking], nextCursor: "" })] }).result;
    expect(await institutionRow(institutionId)).toMatchObject({ refetch_requested: 1 });
  });

  it("applies modifications and removals from later syncs", async () => {
    await run({ pages: threePages() }).result;
    await run({
      pages: [
        page({
          modified: [plaidTransaction({ plaidTransactionId: "a", amountCents: -4242 })],
          removedIds: ["b"],
          nextCursor: "c4",
        }),
      ],
    }).result;
    expect(await transactionByPlaidId("a")).toMatchObject({ amount_cents: -4242 });
    expect(await transactionByPlaidId("b")).toBeNull();
    expect(await lastRun()).toMatchObject({ added: 0, modified: 1, removed: 1 });
    expect((await institutionRow(institutionId))!.transactions_cursor).toBe("c4");
  });

  it("pairs a transfer between two of the owner's accounts", async () => {
    const savings: PlaidAccount = { ...checking, plaidAccountId: "plaid-savings", name: "Savings" };
    await run({
      pages: [
        page({
          accounts: [checking, savings],
          added: [
            plaidTransaction({
              plaidTransactionId: "out",
              amountCents: -5000,
              plaidCategoryPrimary: "TRANSFER_OUT",
            }),
            plaidTransaction({
              plaidTransactionId: "in",
              plaidAccountId: "plaid-savings",
              amountCents: 5000,
            }),
          ],
          nextCursor: "c1",
        }),
      ],
    }).result;
    const out = await transactionByPlaidId("out");
    expect(out!.transfer_group_id).toMatch(/^pair:/);
    expect((await transactionByPlaidId("in"))!.transfer_group_id).toBe(out!.transfer_group_id);
  });

  it("dissolves a pair when one side is removed in a later sync", async () => {
    const savings: PlaidAccount = { ...checking, plaidAccountId: "plaid-savings", name: "Savings" };
    await run({
      pages: [
        page({
          accounts: [checking, savings],
          added: [
            plaidTransaction({
              plaidTransactionId: "out",
              amountCents: -5000,
              plaidCategoryPrimary: "TRANSFER_OUT",
            }),
            plaidTransaction({
              plaidTransactionId: "in",
              plaidAccountId: "plaid-savings",
              amountCents: 5000,
            }),
          ],
          nextCursor: "c1",
        }),
      ],
    }).result;
    await run({ pages: [page({ removedIds: ["in"], nextCursor: "c2" })] }).result;
    expect((await transactionByPlaidId("out"))!.transfer_group_id).toBeNull();
  });
});

describe("failures", () => {
  it("marks the institution for repair on a broken login and does not ask for a retry", async () => {
    const { result } = run({ pages: [plaidError("ITEM_LOGIN_REQUIRED")] });
    expect(await result).toEqual({ outcome: "needs_repair" });
    expect((await institutionRow(institutionId))!.status).toBe("needs_repair");
    expect(await lastRun()).toMatchObject({
      outcome: "needs_repair",
      error_code: "ITEM_LOGIN_REQUIRED",
    });
  });

  it("restores ok status when a later sync succeeds", async () => {
    await run({ pages: [plaidError("ITEM_LOGIN_REQUIRED")] }).result;
    await run({ pages: threePages() }).result;
    expect((await institutionRow(institutionId))!.status).toBe("ok");
  });

  it("reports a Plaid error that retrying cannot fix as not retryable", async () => {
    const { result } = run({ pages: [plaidError("INVALID_ACCESS_TOKEN", "INVALID_INPUT")] });
    expect(await result).toEqual({
      outcome: "error",
      retryable: false,
      errorCode: "INVALID_ACCESS_TOKEN",
    });
  });

  it("treats an unexpected error as retryable and does not store its message", async () => {
    await env.DB.prepare(
      "UPDATE institutions SET access_token_encrypted = 'not-a-real-token' WHERE id = ?"
    )
      .bind(institutionId)
      .run();
    const { result } = run({ pages: threePages() });
    expect(await result).toEqual({
      outcome: "error",
      retryable: true,
      errorCode: "INTERNAL_ERROR",
    });
    expect(await lastRun()).toMatchObject({
      outcome: "error",
      error_message: "Unexpected error during sync",
    });
  });

  it("skips a disconnected or unknown institution without recording a run", async () => {
    const disconnected = await seedConnectedInstitution({ status: "disconnected" });
    expect(await run({}, "cron", disconnected).result).toEqual({ outcome: "skipped" });
    expect(await run({}, "cron", "missing").result).toEqual({ outcome: "skipped" });
    expect(await count("sync_runs")).toBe(0);
  });
});

describe("investments and liabilities", () => {
  const brokerage: PlaidAccount = {
    ...checking,
    plaidAccountId: "plaid-brokerage",
    name: "Brokerage",
    type: "investment",
    currentBalanceCents: 1000000,
  };
  const investmentTxn = (
    id: string,
    overrides: Partial<PlaidInvestmentTransaction> = {}
  ): PlaidInvestmentTransaction => ({
    plaidInvestmentTransactionId: id,
    plaidAccountId: "plaid-brokerage",
    plaidSecurityId: "sec-1",
    date: "2026-03-10",
    type: "buy",
    subtype: "buy",
    quantity: 1,
    amountCents: -10000,
    feesCents: 0,
    name: "BUY",
    ...overrides,
  });
  const security = { plaidSecurityId: "sec-1", name: "Fund", ticker: "FND", type: "etf" };
  const fullScript = (): FakePlaidScript => ({
    item: {
      itemId: "item-1",
      institutionName: "Bank",
      products: ["transactions", "investments", "liabilities"],
    },
    pages: [page({ accounts: [checking], nextCursor: "c1" })],
    holdings: {
      accounts: [brokerage],
      holdings: [
        {
          plaidAccountId: "plaid-brokerage",
          plaidSecurityId: "sec-1",
          quantity: 2,
          priceCents: 5000,
          valueCents: 10000,
          costBasisCents: 8000,
        },
      ],
      securities: [security],
    },
    investmentPages: [{ transactions: [investmentTxn("i1")], securities: [security], total: 1 }],
    liabilities: [
      {
        plaidAccountId: "plaid-acct",
        kind: "credit",
        aprBps: 1999,
        minimumPaymentCents: 2500,
        nextDueDate: "2026-04-01",
        lastStatementBalanceCents: 50000,
      },
    ],
  });

  it("fetches holdings, investment transactions and liabilities on a cron run", async () => {
    const { plaid, result } = run(fullScript(), "cron");
    expect(await result).toEqual({ outcome: "ok" });
    expect(plaid.callsTo("getHoldings")).toHaveLength(1);
    expect(await count("holdings")).toBe(1);
    expect(await count("investment_transactions")).toBe(1);
    expect(await count("liabilities")).toBe(1);
    expect(await count("accounts")).toBe(2);
    const snapshots = await env.DB.prepare(
      "SELECT balance_cents FROM balance_snapshots ORDER BY balance_cents"
    ).all();
    expect(snapshots.results).toEqual([{ balance_cents: 123400 }, { balance_cents: 1000000 }]);
  });

  it("skips them on a webhook run", async () => {
    const { plaid, result } = run(fullScript(), "webhook");
    expect(await result).toEqual({ outcome: "ok" });
    expect(plaid.callsTo("getHoldings")).toHaveLength(0);
    expect(plaid.callsTo("getInvestmentTransactionsPage")).toHaveLength(0);
    expect(plaid.callsTo("getLiabilities")).toHaveLength(0);
  });

  it("fetches investments but not liabilities on a webhook run about investments", async () => {
    const plaid = fakePlaid(fullScript());
    const result = await syncInstitution(
      { ...deps({}), plaid: { ...deps({}).plaid!, client: plaid.client } },
      { institutionId, trigger: "webhook", includeInvestments: true }
    );
    expect(result).toEqual({ outcome: "ok" });
    expect(plaid.callsTo("getHoldings")).toHaveLength(1);
    expect(plaid.callsTo("getInvestmentTransactionsPage")).toHaveLength(1);
    expect(plaid.callsTo("getLiabilities")).toHaveLength(0);
    expect(await count("holdings")).toBe(1);
    expect(await lastRun()).toMatchObject({ triggered_by: "webhook", outcome: "ok" });
  });

  it("skips products the institution does not have", async () => {
    const script = fullScript();
    script.item = { itemId: "item-1", institutionName: "Bank", products: ["transactions"] };
    const { plaid, result } = run(script, "cron");
    await result;
    expect(plaid.callsTo("getHoldings")).toHaveLength(0);
    expect(plaid.callsTo("getLiabilities")).toHaveLength(0);
  });

  it("skips the transaction steps for an investment-only institution", async () => {
    const script = fullScript();
    script.item = { itemId: "item-1", institutionName: "Broker", products: ["investments"] };
    const { plaid, result } = run(script, "cron");
    expect(await result).toEqual({ outcome: "ok" });
    expect(plaid.callsTo("syncTransactionsPage")).toHaveLength(0);
    expect(await count("holdings")).toBe(1);
    expect((await institutionRow(institutionId))!.transactions_cursor).toBeNull();
  });

  it("asks for the full history on the first run and an overlapping window afterwards", async () => {
    const first = run(fullScript(), "initial");
    await first.result;
    expect(first.plaid.callsTo("getInvestmentTransactionsPage")[0]![1]).toEqual({
      startDate: "2024-03-20",
      endDate: "2026-03-20",
      offset: 0,
    });

    await env.DB.prepare("UPDATE institutions SET last_synced_at = '2026-03-18T09:00:00Z'").run();
    const later = run(fullScript(), "cron");
    await later.result;
    expect(later.plaid.callsTo("getInvestmentTransactionsPage")[0]![1]).toEqual({
      startDate: "2026-02-16",
      endDate: "2026-03-20",
      offset: 0,
    });
  });

  it("pages through investment transactions by offset", async () => {
    const script = fullScript();
    const firstPage = Array.from({ length: PLAID_PAGE_SIZE }, (_, i) => investmentTxn(`bulk-${i}`));
    script.investmentPages = [
      { transactions: firstPage, securities: [security], total: PLAID_PAGE_SIZE + 2 },
      {
        transactions: [investmentTxn("tail-1"), investmentTxn("tail-2")],
        securities: [security],
        total: PLAID_PAGE_SIZE + 2,
      },
    ];
    const { plaid, result } = run(script, "cron");
    expect(await result).toEqual({ outcome: "ok" });
    expect(
      plaid
        .callsTo("getInvestmentTransactionsPage")
        .map((args) => (args[1] as { offset: number }).offset)
    ).toEqual([0, PLAID_PAGE_SIZE]);
    expect(await count("investment_transactions")).toBe(PLAID_PAGE_SIZE + 2);
  });

  it("pairs a bank debit with a brokerage deposit", async () => {
    const script = fullScript();
    script.pages = [
      page({
        accounts: [checking],
        added: [
          plaidTransaction({
            plaidTransactionId: "to-broker",
            amountCents: -50000,
            postedDate: "2026-03-09",
          }),
        ],
        nextCursor: "c1",
      }),
    ];
    script.investmentPages = [
      {
        transactions: [
          investmentTxn("deposit", {
            type: "cash",
            subtype: "deposit",
            amountCents: 50000,
            plaidSecurityId: null,
          }),
        ],
        securities: [],
        total: 1,
      },
    ];
    await run(script, "cron").result;
    expect((await transactionByPlaidId("to-broker"))!.transfer_group_id).toMatch(/^pair:/);
  });
});

describe("sync job", () => {
  const message = (): SyncMessage => ({ institutionId, trigger: "webhook" });
  const down = () => ({ pages: [plaidError("INSTITUTION_DOWN", "INSTITUTION_ERROR")] });

  it("acknowledges a successful sync", async () => {
    expect(await runSyncJob(deps({ pages: threePages() }), message(), 1)).toBe("ack");
  });

  it("retries a transient failure with a doubling delay", async () => {
    expect(await runSyncJob(deps(down()), message(), 1)).toEqual({ retryDelayMs: 60_000 });
    expect(await runSyncJob(deps(down()), message(), 3)).toEqual({ retryDelayMs: 240_000 });
    expect((await institutionRow(institutionId))!.status).toBe("ok");
  });

  it("marks the institution in error once retries are used up", async () => {
    expect(await runSyncJob(deps(down()), message(), SYNC_MAX_RETRIES + 1)).toBe("ack");
    expect((await institutionRow(institutionId))!.status).toBe("error");
  });

  it("does not retry a failure that retrying cannot fix", async () => {
    const script = { pages: [plaidError("INVALID_ACCESS_TOKEN", "INVALID_INPUT")] };
    expect(await runSyncJob(deps(script), message(), 1)).toBe("ack");
    expect((await institutionRow(institutionId))!.status).toBe("error");
  });

  it("acknowledges a broken login without retrying", async () => {
    const script = { pages: [plaidError("ITEM_LOGIN_REQUIRED")] };
    expect(await runSyncJob(deps(script), message(), 1)).toBe("ack");
    expect((await institutionRow(institutionId))!.status).toBe("needs_repair");
  });

  it("skips quietly on a host without Plaid settings", async () => {
    const withoutPlaid = { ...deps({}), plaid: null };
    expect(await runSyncJob(withoutPlaid, message(), 1)).toBe("ack");
    expect((await institutionRow(institutionId))!.status).toBe("ok");
    expect(await count("sync_runs")).toBe(0);
  });
});

describe("daily run", () => {
  it("queues every institution except disconnected ones", async () => {
    const repair = await seedInstitution({ status: "needs_repair" });
    await seedInstitution({ status: "disconnected" });
    const sent: SyncMessage[] = [];
    expect(await enqueueAllInstitutions(deps({}, sent), "cron")).toBe(2);
    expect(sent.map((body) => body.institutionId).sort()).toEqual([institutionId, repair].sort());
    expect(sent.every((body) => body.trigger === "cron")).toBe(true);
  });
});
