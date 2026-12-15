// @vitest-environment jsdom

import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as matchers from "@testing-library/jest-dom/matchers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ApiTransaction,
  TransactionDetailResponse,
} from "@open-inspect/budget-advisor/api-types";
import type * as UseBudget from "@/hooks/use-budget";
import type { TransactionFilters } from "@/hooks/use-budget";
import { SEARCH_DEBOUNCE_MS } from "@/lib/search";
import { BudgetTransactions } from "./budget-transactions";

expect.extend(matchers);
// Radix Switch and Checkbox measure themselves with ResizeObserver, which jsdom lacks.
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
);

const state = vi.hoisted(() => ({
  params: new URLSearchParams(),
  replace: vi.fn(),
  filters: [] as unknown[],
  items: [] as unknown[],
  detail: undefined as unknown,
  detailIds: [] as unknown[],
  updateTransaction: vi.fn(),
  suggestions: [] as unknown[],
  acceptRuleSuggestion: vi.fn(),
  dismissRuleSuggestion: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: state.replace, push: vi.fn() }),
  usePathname: () => "/budget/transactions",
  useSearchParams: () => state.params,
}));
vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    scroll: _scroll,
    ...props
  }: {
    children: ReactNode;
    href: string;
    scroll?: boolean;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock("@/hooks/use-budget", async (importOriginal) => ({
  ...(await importOriginal<typeof UseBudget>()),
  useBudgetTransactions: (filters: TransactionFilters) => {
    state.filters.push(filters);
    return {
      items: state.items,
      summary: { count: state.items.length, spentCents: 7327, receivedCents: 0 },
      error: undefined,
      loading: false,
      loadingMore: false,
      hasMore: false,
      loadMore: vi.fn(),
    };
  },
  useBudgetTransaction: (id: string | null) => {
    state.detailIds.push(id);
    return { data: state.detail, error: undefined };
  },
  useBudgetCategories: () => ({
    data: {
      categories: [
        {
          id: "cat-dining",
          name: "Dining and drinks",
          parentId: null,
          stance: "flexible",
          isIncome: false,
        },
        {
          id: "cat-groceries",
          name: "Groceries",
          parentId: null,
          stance: "essential",
          isIncome: false,
        },
      ],
    },
  }),
  useBudgetInstitutions: () => ({
    data: {
      institutions: [
        {
          id: "inst-1",
          name: "Example Bank",
          accounts: [{ id: "acc-card", name: "Rewards Card", mask: "9012" }],
        },
      ],
    },
  }),
  useBudgetMonth: () => ({ data: { uncategorised: { count: 2, spentCents: 1520 } } }),
  useBudgetRuleSuggestions: () => ({ data: { suggestions: state.suggestions } }),
  useBudgetActions: () => ({
    updateTransaction: state.updateTransaction,
    acceptRuleSuggestion: state.acceptRuleSuggestion,
    dismissRuleSuggestion: state.dismissRuleSuggestion,
  }),
}));

const TODAY = "2026-12-14";

const GROCER: ApiTransaction = {
  id: "tx-grocer",
  accountId: "acc-card",
  accountName: "Rewards Card",
  postedDate: "2026-12-13",
  amountCents: -7327,
  merchantName: "Green Grocer",
  description: "GREEN GROCER 4821",
  logoUrl: "https://logos.example/green-grocer.png",
  website: "greengrocer.example",
  isPending: false,
  categoryId: "cat-dining",
  categoryName: "Dining and drinks",
  categorySource: "plaid",
  categoryReason: null,
  isTransfer: false,
  notes: null,
};

const GROCER_DETAIL: TransactionDetailResponse = {
  transaction: GROCER,
  accountMask: "9012",
  merchant: {
    name: "Green Grocer",
    year: "2026",
    visits: 41,
    spentCents: 341200,
    monthlyAverageCents: 28400,
  },
};

function renderPage(search = "") {
  state.params = new URLSearchParams(search);
  return render(<BudgetTransactions today={TODAY} />);
}

function detailPanel() {
  return within(screen.getByRole("complementary"));
}

beforeEach(() => {
  state.replace.mockReset();
  state.updateTransaction.mockReset().mockResolvedValue({ ok: true });
  state.filters = [];
  state.detailIds = [];
  state.items = [GROCER];
  state.detail = GROCER_DETAIL;
  state.suggestions = [];
  state.acceptRuleSuggestion.mockReset().mockResolvedValue({ ok: true });
  state.dismissRuleSuggestion.mockReset().mockResolvedValue({ ok: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("BudgetTransactions", () => {
  it("asks for what the address describes", () => {
    renderPage("q=grocer&account=acc-card&category=cat-dining&dates=last-month&uncategorised=true");
    expect(state.filters.at(-1)).toEqual({
      q: "grocer",
      accountId: "acc-card",
      categoryId: "cat-dining",
      from: "2026-11-01",
      to: "2026-11-30",
      uncategorised: true,
    });
  });

  it("writes filter changes to the address", () => {
    vi.useFakeTimers();
    renderPage();
    expect(
      screen.getByText("1 in December so far. $73.27 spent and $0.00 received.")
    ).toBeInTheDocument();

    const uncategorised = screen.getByRole("checkbox", { name: /Only those with no category/ });
    expect(screen.getByText("(2)")).toBeInTheDocument();
    fireEvent.click(uncategorised);
    expect(state.replace).toHaveBeenLastCalledWith("/budget/transactions?uncategorised=true", {
      scroll: false,
    });

    fireEvent.change(screen.getByRole("searchbox", { name: "Search" }), {
      target: { value: "coffee " },
    });
    expect(state.replace).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));
    expect(state.replace).toHaveBeenLastCalledWith("/budget/transactions?q=coffee", {
      scroll: false,
    });
  });

  it("groups the list by day, with each row opening its transaction", () => {
    renderPage("dates=year");
    expect(screen.getByText("Yesterday")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Green Grocer" })).toHaveAttribute(
      "href",
      "/budget/transactions?dates=year&open=tx-grocer"
    );
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
  });

  it("opens the transaction the address names, so it survives a reload", async () => {
    renderPage("dates=year&open=tx-grocer");
    expect(state.detailIds).toContain("tx-grocer");
    const panel = detailPanel();
    expect(panel.getByRole("heading", { name: "Green Grocer" })).toBeInTheDocument();
    expect(panel.getByText("13 December · Rewards Card 9012")).toBeInTheDocument();
    expect(panel.getByText("On your statement as GREEN GROCER 4821.")).toBeInTheDocument();
    expect(panel.getByRole("heading", { name: "Green Grocer this year" })).toBeInTheDocument();
    expect(panel.getByText("$3,412")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Green Grocer" })).toHaveAttribute(
      "aria-current",
      "true"
    );

    await userEvent.setup().click(panel.getByRole("button", { name: "Close" }));
    expect(state.replace).toHaveBeenLastCalledWith("/budget/transactions?dates=year", {
      scroll: false,
    });
  });

  it("saves a category with the rule for its merchant when that is ticked", async () => {
    const user = userEvent.setup();
    renderPage("open=tx-grocer");
    const panel = detailPanel();
    expect(panel.getByRole("button", { name: "Save changes" })).toBeDisabled();

    await user.click(panel.getByRole("combobox", { name: "Category" }));
    await user.click(screen.getByRole("option", { name: "Groceries" }));
    await user.click(
      panel.getByRole("checkbox", { name: "Use this for everything from Green Grocer" })
    );
    await user.click(panel.getByRole("button", { name: "Save changes" }));

    expect(state.updateTransaction).toHaveBeenCalledWith("tx-grocer", {
      categoryId: "cat-groceries",
      saveRule: true,
    });
    expect(await panel.findByRole("status")).toHaveTextContent("Saved.");
  });

  it("saves a category alone when the rule is left unticked", async () => {
    const user = userEvent.setup();
    renderPage("open=tx-grocer");
    const panel = detailPanel();
    await user.click(panel.getByRole("combobox", { name: "Category" }));
    await user.click(screen.getByRole("option", { name: "Groceries" }));
    await user.click(panel.getByRole("button", { name: "Save changes" }));
    expect(state.updateTransaction).toHaveBeenCalledWith("tx-grocer", {
      categoryId: "cat-groceries",
    });
  });

  it("marks a transaction as a transfer, with a note", async () => {
    const user = userEvent.setup();
    renderPage("open=tx-grocer");
    const panel = detailPanel();
    await user.click(panel.getByRole("switch", { name: "Transfer between my accounts" }));
    await user.type(panel.getByRole("textbox", { name: "Note" }), " Paid back ");
    await user.click(panel.getByRole("button", { name: "Save changes" }));
    expect(state.updateTransaction).toHaveBeenCalledWith("tx-grocer", {
      isTransfer: true,
      notes: "Paid back",
    });
  });

  it("shows why a save failed", async () => {
    const { BudgetRequestError } = await import("@/hooks/use-budget");
    state.updateTransaction.mockRejectedValue(
      new BudgetRequestError("That category does not exist", 400, undefined)
    );
    const user = userEvent.setup();
    renderPage("open=tx-grocer");
    const panel = detailPanel();
    await user.click(panel.getByRole("switch", { name: "Transfer between my accounts" }));
    await user.click(panel.getByRole("button", { name: "Save changes" }));
    expect(await panel.findByRole("alert")).toHaveTextContent("That category does not exist");
  });

  it("marks a category Claude chose, and gives its reason in the detail", () => {
    const byClaude: ApiTransaction = {
      ...GROCER,
      categoryId: "cat-groceries",
      categoryName: "Groceries",
      categorySource: "agent",
      categoryReason: "Green Grocer is a grocery store.",
    };
    state.items = [byClaude];
    state.detail = { ...GROCER_DETAIL, transaction: byClaude };
    renderPage("open=tx-grocer");

    const table = within(screen.getByRole("table"));
    expect(table.getAllByText("Claude")[0]).toHaveAttribute(
      "title",
      "Green Grocer is a grocery store."
    );
    expect(detailPanel().getByText("Green Grocer is a grocery store.")).toBeInTheDocument();
  });

  it("shows no marker for a category from Plaid, a rule or the owner", () => {
    renderPage("open=tx-grocer");
    expect(screen.queryByText("Claude")).not.toBeInTheDocument();
  });

  it("offers suggested rules to add or dismiss", async () => {
    const user = userEvent.setup();
    state.suggestions = [
      {
        id: "sug-1",
        merchantKey: "green grocer",
        merchantName: "Green Grocer",
        logoUrl: null,
        categoryId: "cat-groceries",
        categoryName: "Groceries",
        transactionCount: 4,
      },
    ];
    renderPage();
    const section = within(screen.getByRole("region", { name: "Suggested rules" }));
    expect(section.getByText(/You or Claude put its last 4 there/)).toBeInTheDocument();

    await user.click(section.getByRole("button", { name: "Add the rule for Green Grocer" }));
    expect(state.acceptRuleSuggestion).toHaveBeenCalledWith("sug-1");
    await user.click(section.getByRole("button", { name: "Dismiss the rule for Green Grocer" }));
    expect(state.dismissRuleSuggestion).toHaveBeenCalledWith("sug-1");
  });

  it("shows no suggestions section when there are none", () => {
    renderPage();
    expect(screen.queryByRole("region", { name: "Suggested rules" })).not.toBeInTheDocument();
  });
});
