// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import * as matchers from "@testing-library/jest-dom/matchers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MonthOverviewResponse } from "@open-inspect/budget-advisor/api-types";
import { BudgetOverview } from "./budget-overview";

expect.extend(matchers);

const data = vi.hoisted(() => ({
  month: undefined as unknown,
  institutions: undefined as unknown,
  cashflow: undefined as unknown,
  netWorth: undefined as unknown,
  latest: [] as unknown[],
  error: undefined as unknown,
  advisor: undefined as unknown,
}));
vi.mock("@/hooks/use-budget", () => ({
  useBudgetMonth: () => ({ data: data.month, error: data.error }),
  useBudgetInstitutions: () => ({ data: data.institutions }),
  useBudgetCashflow: () => ({ data: data.cashflow }),
  useBudgetNetWorth: () => ({ data: data.netWorth }),
  useBudgetTransactions: () => ({ items: data.latest }),
  useBudgetAdvisorChats: () => ({ data: data.advisor }),
}));
vi.mock("@/hooks/use-now", () => ({ useNow: () => Date.parse("2026-12-14T18:00:00Z") }));

const TODAY = "2026-12-14";

function emptyMonth(): MonthOverviewResponse {
  return {
    month: "2026-12",
    previousMonth: "2026-11",
    throughDate: TODAY,
    dailySpending: Array.from({ length: 14 }, () => 0),
    previousDailySpending: Array.from({ length: 30 }, () => 0),
    spentCents: 0,
    previousSpentCents: 0,
    incomeCents: 0,
    uncategorised: { count: 0, spentCents: 0 },
    categories: [],
  };
}

beforeEach(() => {
  data.month = emptyMonth();
  data.institutions = { institutions: [], slotsUsed: 0, slotLimit: 10, plaidEnvironment: null };
  data.cashflow = { cashflow: [] };
  data.netWorth = { netWorth: [] };
  data.latest = [];
  data.error = undefined;
  data.advisor = { chats: [], unavailable: null };
});
afterEach(cleanup);

describe("BudgetOverview", () => {
  it("reads sensibly with an empty ledger", () => {
    render(<BudgetOverview today={TODAY} />);
    expect(screen.getByRole("heading", { name: "Spent so far in December" })).toBeInTheDocument();
    expect(screen.getByText("About the same")).toBeInTheDocument();
    expect(screen.getByText("Nothing needs you right now.")).toBeInTheDocument();
    expect(screen.getByText("No transactions yet.")).toBeInTheDocument();
    expect(screen.getByText("Nothing spent yet this month.")).toBeInTheDocument();
    expect(
      screen.getByText("Net worth appears once an account has a balance.")
    ).toBeInTheDocument();
  });

  it("shows a loading state, then a failure, before the month arrives", () => {
    data.month = undefined;
    const { rerender } = render(<BudgetOverview today={TODAY} />);
    expect(screen.getByRole("status", { name: "Loading Budget" })).toBeInTheDocument();
    data.error = new Error("503");
    rerender(<BudgetOverview today={TODAY} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Budget could not load.");
  });

  it("lists an institution needing repair and the uncategorised transactions", () => {
    data.month = { ...emptyMonth(), uncategorised: { count: 2, spentCents: 2400 } };
    data.institutions = {
      slotsUsed: 1,
      slotLimit: 10,
      plaidEnvironment: null,
      institutions: [
        {
          id: "demo-card",
          name: "Demo Card Co",
          status: "needs_repair",
          lastSyncedAt: "2026-12-11T18:00:00Z",
          createdAt: "2025-06-01T00:00:00Z",
          isStale: true,
          lastRun: null,
          accounts: [],
        },
      ],
    };
    render(<BudgetOverview today={TODAY} />);
    const attention = screen.getByRole("region", { name: "Needs attention" });
    expect(
      within(attention).getByText("Demo Card Co needs you to sign in again")
    ).toBeInTheDocument();
    expect(within(attention).getByRole("link", { name: "Repair" })).toHaveAttribute(
      "href",
      "/budget/accounts"
    );
    expect(within(attention).getByRole("link", { name: "Review" })).toHaveAttribute(
      "href",
      "/budget/transactions?uncategorised=true"
    );
  });

  it("shows income and spending as a table on request", () => {
    data.cashflow = {
      cashflow: [{ month: "2026-11", incomeCents: 620000, spendingCents: 451200 }],
    };
    render(<BudgetOverview today={TODAY} />);
    fireEvent.click(screen.getByRole("button", { name: "Show as a table" }));
    const table = screen.getByRole("table", { name: "Income and spending for each month" });
    const november = within(table).getByRole("row", { name: /Nov/ });
    expect(november).toHaveTextContent("$6,200");
    expect(november).toHaveTextContent("$4,512");
    expect(screen.getByText("Saved in November")).toBeInTheDocument();
    expect(screen.getByText("$1,688")).toBeInTheDocument();
    expect(screen.getByText("27% of what came in.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show as a chart" }));
    expect(screen.queryByRole("table", { name: "Income and spending for each month" })).toBeNull();
  });

  it("links to the latest weekly brief", () => {
    data.advisor = {
      unavailable: null,
      chats: [
        {
          id: "brief-1",
          kind: "brief",
          title: "Week of 7 December",
          weekOf: "2026-12-07",
          createdAt: "2026-12-14T14:00:00Z",
          updatedAt: "2026-12-14T14:02:00Z",
          answering: false,
        },
      ],
    };
    render(<BudgetOverview today={TODAY} />);
    expect(screen.getByRole("link", { name: "week of 7 December" })).toHaveAttribute(
      "href",
      "/budget/advisor/brief-1"
    );
    expect(screen.getByRole("link", { name: "Ask a question" })).toHaveAttribute(
      "href",
      "/budget/advisor"
    );
  });

  it("leaves the advisor out where it is not set up", () => {
    data.advisor = { chats: [], unavailable: "not_configured" };
    render(<BudgetOverview today={TODAY} />);
    expect(screen.queryByRole("heading", { name: "Advisor" })).toBeNull();
  });
});
