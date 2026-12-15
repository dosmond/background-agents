// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BudgetRequestError,
  budgetTransactionsPath,
  useBudgetActions,
  useBudgetInstitutions,
  useBudgetRecurring,
  useBudgetRecurringSeries,
  useBudgetTransactions,
} from "./use-budget";

const mocks = vi.hoisted(() => ({ allowed: true, fetcher: vi.fn(), fetch: vi.fn() }));
vi.mock("@/hooks/use-current-user-authorization", () => ({
  useCurrentUserAuthorization: () => ({
    hasPermission: (permission: string) => permission === "budget.access" && mocks.allowed,
    loading: false,
  }),
}));
vi.mock("@/lib/browser-api-fetch", () => ({ browserApiFetch: mocks.fetch }));

function wrapper({ children }: { children: ReactNode }) {
  return (
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, fetcher: mocks.fetcher }}>
      {children}
    </SWRConfig>
  );
}

const page = (ids: string[], nextCursor: string | null, summary: unknown = null) => ({
  items: ids.map((id) => ({ id })),
  nextCursor,
  summary,
});

beforeEach(() => {
  mocks.allowed = true;
  mocks.fetcher.mockReset();
  mocks.fetch.mockReset();
});

afterEach(cleanup);

describe("Budget reads", () => {
  it("send nothing without budget.access", async () => {
    mocks.allowed = false;
    const { result } = renderHook(() => useBudgetInstitutions(), { wrapper });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(result.current.data).toBeUndefined();
    expect(result.current.loading).toBe(false);
    expect(mocks.fetcher).not.toHaveBeenCalled();
  });

  it("load with budget.access", async () => {
    mocks.fetcher.mockResolvedValue({ institutions: [], slotsUsed: 0, slotLimit: 10 });
    const { result } = renderHook(() => useBudgetInstitutions(), { wrapper });
    await waitFor(() => expect(result.current.data?.slotLimit).toBe(10));
    expect(mocks.fetcher).toHaveBeenCalledWith("/api/budget/institutions");
  });
});

describe("budgetTransactionsPath", () => {
  it("puts only the filters that are set in the address", () => {
    expect(budgetTransactionsPath({})).toBe("/api/budget/transactions");
    expect(
      budgetTransactionsPath(
        { q: "  coffee ", accountId: "a-1", from: "2026-12-01", uncategorised: true },
        { cursor: "2026-12-01|t", limit: 20 }
      )
    ).toBe(
      "/api/budget/transactions?q=coffee&accountId=a-1&from=2026-12-01&uncategorised=true&cursor=2026-12-01%7Ct&limit=20"
    );
  });
});

describe("useBudgetTransactions", () => {
  it("keeps the first page's summary and loads earlier pages by cursor", async () => {
    mocks.fetcher.mockImplementation(async (path: string) =>
      path.includes("cursor=")
        ? page(["t-3"], null)
        : page(["t-1", "t-2"], "c-1", { count: 3, spentCents: 10, receivedCents: 0 })
    );
    const { result } = renderHook(() => useBudgetTransactions({ from: "2026-12-01" }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.items).toHaveLength(2));
    expect(result.current.hasMore).toBe(true);
    expect(result.current.summary).toEqual({ count: 3, spentCents: 10, receivedCents: 0 });

    act(() => void result.current.loadMore());
    await waitFor(() =>
      expect(result.current.items.map((item) => item.id)).toEqual(["t-1", "t-2", "t-3"])
    );
    expect(result.current.hasMore).toBe(false);
    expect(result.current.summary).toEqual({ count: 3, spentCents: 10, receivedCents: 0 });
  });

  it("reloads every page after a Budget write", async () => {
    let category = "Shopping";
    mocks.fetcher.mockImplementation(async (path: string) => ({
      ...(path.includes("cursor=")
        ? page(["t-2"], null)
        : page(["t-1"], "c-1", { count: 2, spentCents: 10, receivedCents: 0 })),
      items: [{ id: path.includes("cursor=") ? "t-2" : "t-1", categoryName: category }],
    }));
    mocks.fetch.mockResolvedValue(Response.json({ ok: true }));
    const { result } = renderHook(
      () => ({ list: useBudgetTransactions({}), actions: useBudgetActions() }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.list.items).toHaveLength(1));
    act(() => void result.current.list.loadMore());
    await waitFor(() => expect(result.current.list.items).toHaveLength(2));

    category = "Groceries";
    await act(() => result.current.actions.acceptRuleSuggestion("s-1"));
    await waitFor(() =>
      expect(result.current.list.items.map((item) => item.categoryName)).toEqual([
        "Groceries",
        "Groceries",
      ])
    );
  });
});

describe("useBudgetActions", () => {
  it("sends a transaction patch as JSON", async () => {
    mocks.fetch.mockResolvedValue(Response.json({ ok: true }));
    const { result } = renderHook(() => useBudgetActions(), { wrapper });
    await result.current.updateTransaction("t/1", { categoryId: "groceries", saveRule: true });
    expect(mocks.fetch).toHaveBeenCalledWith("/api/budget/transactions/t%2F1", {
      method: "PATCH",
      body: JSON.stringify({ categoryId: "groceries", saveRule: true }),
      headers: { "Content-Type": "application/json" },
    });
  });

  it("expires a sandbox sign-in through its own route", async () => {
    mocks.fetch.mockResolvedValue(Response.json({ ok: true }));
    const { result } = renderHook(() => useBudgetActions(), { wrapper });
    await result.current.resetSandboxLogin("i 1");
    expect(mocks.fetch).toHaveBeenCalledWith("/api/budget/institutions/i%201/sandbox/reset-login", {
      method: "POST",
    });
  });

  it("says whether a disconnect keeps the history", async () => {
    mocks.fetch.mockResolvedValue(Response.json({ ok: true }));
    const { result } = renderHook(() => useBudgetActions(), { wrapper });
    await result.current.disconnectInstitution("i1", { keepHistory: true });
    expect(mocks.fetch).toHaveBeenCalledWith("/api/budget/institutions/i1?keepHistory=true", {
      method: "DELETE",
    });
  });

  it("corrects a recurring payment and dismisses an alert, then reloads both views", async () => {
    let name = "STREAMFLIX";
    mocks.fetcher.mockImplementation(async (path: string) =>
      path.startsWith("/api/budget/recurring?")
        ? { series: [{ id: "s 1", name }] }
        : { series: { id: "s 1", name } }
    );
    mocks.fetch.mockResolvedValue(Response.json({ ok: true }));
    const { result } = renderHook(
      () => ({
        list: useBudgetRecurring("2026-12-15"),
        detail: useBudgetRecurringSeries("s 1"),
        actions: useBudgetActions(),
      }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.detail.data?.series.name).toBe("STREAMFLIX"));
    expect(mocks.fetcher).toHaveBeenCalledWith("/api/budget/recurring?today=2026-12-15");
    expect(mocks.fetcher).toHaveBeenCalledWith("/api/budget/recurring/s%201");

    name = "Streamflix";
    await act(() => result.current.actions.updateRecurringSeries("s 1", { name }));
    expect(mocks.fetch).toHaveBeenCalledWith("/api/budget/recurring/s%201", {
      method: "PATCH",
      body: JSON.stringify({ name: "Streamflix" }),
      headers: { "Content-Type": "application/json" },
    });
    await waitFor(() => {
      expect(result.current.list.data?.series[0]?.name).toBe("Streamflix");
      expect(result.current.detail.data?.series.name).toBe("Streamflix");
    });

    await result.current.actions.dismissRecurringAlert("a/1");
    expect(mocks.fetch).toHaveBeenLastCalledWith("/api/budget/recurring/alerts/a%2F1/dismiss", {
      method: "POST",
    });
  });

  it("keeps the server's code when a write fails", async () => {
    mocks.fetch.mockResolvedValue(
      Response.json({ error: "Plaid is not set up", code: "plaid_not_configured" }, { status: 503 })
    );
    const { result } = renderHook(() => useBudgetActions(), { wrapper });
    const failure = await result.current.createLinkToken({ kind: "bank" }).catch((e) => e);
    expect(failure).toBeInstanceOf(BudgetRequestError);
    expect(failure).toMatchObject({ status: 503, code: "plaid_not_configured" });
  });
});
