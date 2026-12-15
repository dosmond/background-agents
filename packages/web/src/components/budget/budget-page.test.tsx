// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import * as matchers from "@testing-library/jest-dom/matchers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BudgetPage } from "./budget-page";

expect.extend(matchers);

const mocks = vi.hoisted(() => ({ allowed: true, loading: false, pathname: "/budget" }));
vi.mock("@/hooks/use-budget", () => ({
  useBudgetAccess: () => ({ allowed: mocks.allowed, loading: mocks.loading }),
}));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));
vi.mock("@/components/sidebar-layout", () => ({
  CollapsedSidebarControls: () => <button type="button">Open sidebar</button>,
  useSidebarContext: () => ({ showsPageSidebarControls: true }),
}));

beforeEach(() => {
  mocks.allowed = true;
  mocks.loading = false;
  mocks.pathname = "/budget";
});
afterEach(cleanup);

describe("BudgetPage", () => {
  it("marks the current section and shows the page with its note and actions", () => {
    mocks.pathname = "/budget/transactions";
    render(
      <BudgetPage note="Monday 14 December" actions={<button type="button">Add account</button>}>
        <p>Ledger</p>
      </BudgetPage>
    );
    expect(screen.getByRole("link", { name: "Transactions" })).toHaveAttribute(
      "aria-current",
      "page"
    );
    expect(screen.getByRole("link", { name: "Overview" })).not.toHaveAttribute("aria-current");
    expect(
      screen.getAllByRole("link", { name: /./ }).map((link) => link.getAttribute("href"))
    ).toEqual([
      "/budget",
      "/budget/transactions",
      "/budget/recurring",
      "/budget/accounts",
      "/budget/advisor",
    ]);
    expect(screen.getByText("Ledger")).toBeInTheDocument();
    expect(screen.getByText("Monday 14 December")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add account" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open sidebar" })).toBeInTheDocument();
  });

  it("marks Recurring while a payment is open in it", () => {
    mocks.pathname = "/budget/recurring";
    render(
      <BudgetPage>
        <p>Ledger</p>
      </BudgetPage>
    );
    expect(screen.getByRole("link", { name: "Recurring" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Transactions" })).not.toHaveAttribute("aria-current");
  });

  it("shows the notice, and never mounts the page, without budget.access", () => {
    mocks.allowed = false;
    const Page = vi.fn(() => <p>Ledger</p>);
    render(
      <BudgetPage note="Monday 14 December">
        <Page />
      </BudgetPage>
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "You do not have permission to view Budget."
    );
    expect(Page).not.toHaveBeenCalled();
    expect(screen.queryByText("Monday 14 December")).not.toBeInTheDocument();
  });

  it("shows nothing while permissions load", () => {
    mocks.allowed = false;
    mocks.loading = true;
    render(
      <BudgetPage>
        <p>Ledger</p>
      </BudgetPage>
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("Ledger")).not.toBeInTheDocument();
  });
});
