import { describe, expect, it } from "vitest";
import type { ApiAccount, ApiInstitution } from "@open-inspect/budget-advisor/api-types";
import { accountTotals, institutionsInOrder, statusBadge, syncLine } from "./budget-accounts";

const NOW = new Date("2026-12-14T12:00:00Z");

function account(overrides: Partial<ApiAccount>): ApiAccount {
  return {
    id: "acc",
    name: "Everyday Checking",
    officialName: null,
    type: "depository",
    subtype: null,
    mask: "1234",
    currentBalanceCents: 0,
    availableBalanceCents: null,
    isHidden: false,
    ...overrides,
  };
}

function institution(overrides: Partial<ApiInstitution>): ApiInstitution {
  return {
    id: "inst",
    name: "Demo Bank",
    status: "ok",
    lastSyncedAt: "2026-12-14T10:00:00Z",
    createdAt: "2026-01-01T00:00:00Z",
    isStale: false,
    accounts: [],
    lastRun: null,
    ...overrides,
  };
}

describe("accountTotals", () => {
  it("adds up what is owned and owed, leaving out hidden accounts and missing balances", () => {
    const totals = accountTotals([
      institution({
        accounts: [
          account({ id: "a", currentBalanceCents: 420000 }),
          account({ id: "b", type: "investment", currentBalanceCents: 6200000 }),
          account({ id: "c", type: "credit", currentBalanceCents: 135000 }),
          account({ id: "d", type: "loan", currentBalanceCents: 1150000 }),
          account({ id: "e", currentBalanceCents: 999900, isHidden: true }),
          account({ id: "f", currentBalanceCents: null }),
        ],
      }),
    ]);
    expect(totals).toEqual({
      ownCents: 6620000,
      oweCents: 1285000,
      netWorthCents: 5335000,
      count: 4,
    });
  });
});

describe("statusBadge and syncLine", () => {
  it("says nothing extra for a working connection", () => {
    const working = institution({});
    expect(statusBadge(working)).toBeNull();
    expect(syncLine(working, NOW)).toBe("Last synced 2 hours ago.");
  });

  it("explains a sign-in that needs repair", () => {
    const broken = institution({ status: "needs_repair", lastSyncedAt: "2026-12-11T12:00:00Z" });
    expect(statusBadge(broken)).toEqual({ label: "Sign-in needed", tone: "warning" });
    expect(syncLine(broken, NOW)).toBe(
      "Last synced 3 days ago. New transactions will not arrive until you sign in again."
    );
  });

  it("names a failing sync's error, a stale one, and a disconnected one", () => {
    const failing = institution({
      status: "error",
      lastRun: {
        triggeredBy: "cron",
        startedAt: "2026-12-14T11:00:00Z",
        finishedAt: "2026-12-14T11:00:01Z",
        outcome: "error",
        added: 0,
        modified: 0,
        removed: 0,
        errorCode: "INSTITUTION_DOWN",
      },
    });
    expect(statusBadge(failing)?.label).toBe("Sync failing");
    expect(syncLine(failing, NOW)).toContain("(INSTITUTION_DOWN)");
    expect(statusBadge(institution({ isStale: true }))?.label).toBe("Not syncing");
    expect(syncLine(institution({ status: "disconnected" }), NOW)).toBe(
      "No longer syncing. Its history stays in Budget."
    );
    expect(syncLine(institution({ lastSyncedAt: null }), NOW)).toBe("First sync in progress.");
  });
});

describe("institutionsInOrder", () => {
  it("puts what needs the owner first and what is disconnected last", () => {
    const order = institutionsInOrder([
      institution({ id: "gone", status: "disconnected" }),
      institution({ id: "bank" }),
      institution({ id: "card", status: "needs_repair" }),
      institution({ id: "broker" }),
    ]).map((item) => item.id);
    expect(order).toEqual(["card", "bank", "broker", "gone"]);
  });
});
