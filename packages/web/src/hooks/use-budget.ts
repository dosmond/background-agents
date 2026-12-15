"use client";

import { useCallback } from "react";
import useSWR, { useSWRConfig } from "swr";
import useSWRInfinite from "swr/infinite";
import type {
  ApiCategory,
  ApiMonthlyCashflow,
  ApiNetWorthPoint,
  InstitutionsResponse,
  LinkKind,
  MonthOverviewResponse,
  TransactionDetailResponse,
  TransactionPatch,
  TransactionsResponse,
} from "@open-inspect/budget-advisor/api-types";
import { useCurrentUserAuthorization } from "@/hooks/use-current-user-authorization";
import { browserApiFetch, type BrowserApiPath } from "@/lib/browser-api-fetch";

const BUDGET_API = "/api/budget";

/** Whether the signed-in user may see Budget. Denied until their permissions load. */
export function useBudgetAccess(): { allowed: boolean; loading: boolean } {
  const { hasPermission, loading } = useCurrentUserAuthorization();
  return { allowed: hasPermission("budget.access"), loading };
}

/** A Budget GET, sent only once the user is known to have `budget.access`. */
function useBudgetResource<T>(path: BrowserApiPath | null) {
  const { allowed } = useBudgetAccess();
  const { data, error, isLoading, mutate } = useSWR<T>(allowed ? path : null, {
    keepPreviousData: true,
  });
  return { data, error: error as unknown, loading: allowed && !data && isLoading, mutate };
}

function query(params: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
  const text = search.toString();
  return text ? `?${text}` : "";
}

export function useBudgetInstitutions() {
  return useBudgetResource<InstitutionsResponse>(`${BUDGET_API}/institutions`);
}

/** The month containing the viewer's `today`, against the month before by the same day. */
export function useBudgetMonth(today: string) {
  return useBudgetResource<MonthOverviewResponse>(
    `${BUDGET_API}/overview/month${query({ today })}`
  );
}

export function useBudgetCashflow(from: string, to: string) {
  return useBudgetResource<{ cashflow: ApiMonthlyCashflow[] }>(
    `${BUDGET_API}/overview/cashflow${query({ from, to })}`
  );
}

export function useBudgetNetWorth(from: string, to: string) {
  return useBudgetResource<{ netWorth: ApiNetWorthPoint[] }>(
    `${BUDGET_API}/overview/net-worth${query({ from, to })}`
  );
}

export function useBudgetCategories() {
  return useBudgetResource<{ categories: ApiCategory[] }>(`${BUDGET_API}/categories`);
}

export function useBudgetTransaction(id: string | null) {
  return useBudgetResource<TransactionDetailResponse>(
    id ? `${BUDGET_API}/transactions/${encodeURIComponent(id)}` : null
  );
}

export interface TransactionFilters {
  q?: string;
  accountId?: string;
  categoryId?: string;
  from?: string;
  to?: string;
  uncategorised?: boolean;
}

/** The list path for a set of filters, without a cursor. */
export function budgetTransactionsPath(
  filters: TransactionFilters,
  options: { cursor?: string; limit?: number } = {}
): BrowserApiPath {
  return `${BUDGET_API}/transactions${query({
    q: filters.q?.trim() || undefined,
    accountId: filters.accountId,
    categoryId: filters.categoryId,
    from: filters.from,
    to: filters.to,
    uncategorised: filters.uncategorised ? "true" : undefined,
    cursor: options.cursor,
    limit: options.limit === undefined ? undefined : String(options.limit),
  })}`;
}

/** Newest first, a page at a time; `loadMore` asks for the page before the last one loaded. */
export function useBudgetTransactions(filters: TransactionFilters, limit?: number) {
  const { allowed } = useBudgetAccess();
  const { data, error, isLoading, isValidating, size, setSize } =
    useSWRInfinite<TransactionsResponse>(
      (index, previous: TransactionsResponse | null) => {
        if (!allowed) return null;
        if (index === 0) return budgetTransactionsPath(filters, { limit });
        if (!previous?.nextCursor) return null;
        return budgetTransactionsPath(filters, { cursor: previous.nextCursor, limit });
      },
      { revalidateFirstPage: false }
    );
  const pages = data ?? [];
  const last = pages[pages.length - 1];
  return {
    items: pages.flatMap((page) => page.items),
    summary: pages[0]?.summary ?? null,
    error: error as unknown,
    loading: allowed && !data && isLoading,
    loadingMore: isValidating && size > pages.length,
    hasMore: Boolean(last?.nextCursor),
    loadMore: () => setSize(size + 1),
  };
}

/** A failed Budget write: the server's message, and its code when it gave one. */
export class BudgetRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | undefined
  ) {
    super(message);
    this.name = "BudgetRequestError";
  }
}

async function budgetWrite<T>(path: BrowserApiPath, method: string, body?: unknown): Promise<T> {
  const response = await browserApiFetch(path, {
    method,
    ...(body === undefined
      ? {}
      : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
  });
  const data = (await response.json().catch(() => ({}))) as { error?: unknown; code?: unknown };
  if (!response.ok) {
    throw new BudgetRequestError(
      typeof data.error === "string" ? data.error : "Budget could not save that",
      response.status,
      typeof data.code === "string" ? data.code : undefined
    );
  }
  return data as T;
}

/** Every Budget read, so a write can refresh whatever showed what it changed. */
function isBudgetKey(key: unknown): boolean {
  return typeof key === "string" && key.includes(`${BUDGET_API}/`);
}

/** Budget's writes. Each one refreshes Budget's reads once it succeeds. */
export function useBudgetActions() {
  const { mutate } = useSWRConfig();
  const refresh = useCallback(() => mutate(isBudgetKey), [mutate]);
  const write = useCallback(
    async <T>(path: BrowserApiPath, method: string, body?: unknown): Promise<T> => {
      const result = await budgetWrite<T>(path, method, body);
      await refresh();
      return result;
    },
    [refresh]
  );

  return {
    updateTransaction: (id: string, patch: TransactionPatch) =>
      write<{ ok: true }>(`${BUDGET_API}/transactions/${encodeURIComponent(id)}`, "PATCH", patch),
    setAccountHidden: (id: string, isHidden: boolean) =>
      write<{ ok: true }>(`${BUDGET_API}/accounts/${encodeURIComponent(id)}`, "PATCH", {
        isHidden,
      }),
    syncInstitution: (id: string) =>
      write<{ ok: true }>(`${BUDGET_API}/institutions/${encodeURIComponent(id)}/sync`, "POST"),
    /** Plaid sandbox only: expires the institution's sign-in, so repairing one can be tried. */
    resetSandboxLogin: (id: string) =>
      write<{ ok: true }>(
        `${BUDGET_API}/institutions/${encodeURIComponent(id)}/sandbox/reset-login`,
        "POST"
      ),
    /** Disconnects an institution; `keepHistory` keeps its transactions in the ledger. */
    disconnectInstitution: (id: string, { keepHistory }: { keepHistory: boolean }) =>
      write<{ ok: true }>(
        `${BUDGET_API}/institutions/${encodeURIComponent(id)}${query({ keepHistory: String(keepHistory) })}`,
        "DELETE"
      ),
    /** A Link token for a new connection of `kind`, or to repair `institutionId`'s sign-in. */
    createLinkToken: (request: { kind: LinkKind } | { institutionId: string }) =>
      budgetWrite<{ linkToken: string }>(`${BUDGET_API}/plaid/link-token`, "POST", request),
    exchangePublicToken: (body: { publicToken: string; institutionName: string | null }) =>
      write<{ institutionId: string }>(`${BUDGET_API}/plaid/exchange`, "POST", body),
    refresh,
  };
}
