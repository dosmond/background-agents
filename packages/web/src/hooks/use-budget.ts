"use client";

import { useCallback, useEffect } from "react";
import useSWR, { useSWRConfig } from "swr";
import useSWRInfinite from "swr/infinite";
import type {
  AdvisorChatResponse,
  AdvisorChatsResponse,
  ApiCategory,
  ApiMonthlyCashflow,
  ApiNetWorthPoint,
  InstitutionsResponse,
  LinkKind,
  MonthOverviewResponse,
  RecurringResponse,
  RecurringSeriesPatch,
  RecurringSeriesResponse,
  RuleSuggestionsResponse,
  TransactionDetailResponse,
  TransactionPatch,
  TransactionsResponse,
} from "@open-inspect/budget-advisor/api-types";
import { useCurrentUserAuthorization } from "@/hooks/use-current-user-authorization";
import { ADVISOR_POLL_INTERVAL_MS, isOpenTurn } from "@/lib/budget-advisor";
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

/** Rules Budget suggests from what the owner and the categoriser keep choosing for a merchant. */
export function useBudgetRuleSuggestions() {
  return useBudgetResource<RuleSuggestionsResponse>(`${BUDGET_API}/rule-suggestions`);
}

/** Recurring payments, what is due from the viewer's `today`, and their open alerts. */
export function useBudgetRecurring(today: string) {
  return useBudgetResource<RecurringResponse>(`${BUDGET_API}/recurring${query({ today })}`);
}

/** One recurring payment with its charges, newest first, and its open alerts. */
export function useBudgetRecurringSeries(id: string | null) {
  return useBudgetResource<RecurringSeriesResponse>(
    id ? `${BUDGET_API}/recurring/${encodeURIComponent(id)}` : null
  );
}

export function useBudgetTransaction(id: string | null) {
  return useBudgetResource<TransactionDetailResponse>(
    id ? `${BUDGET_API}/transactions/${encodeURIComponent(id)}` : null
  );
}

/** The advisor's chats and briefs; checks again while one of them is being answered. */
export function useBudgetAdvisorChats() {
  const { allowed } = useBudgetAccess();
  const { data, error, isLoading } = useSWR<AdvisorChatsResponse>(
    allowed ? `${BUDGET_API}/advisor/chats` : null,
    {
      keepPreviousData: true,
      refreshInterval: (latest) =>
        latest?.chats.some((chat) => chat.answering) ? ADVISOR_POLL_INTERVAL_MS : 0,
    }
  );
  return { data, error: error as unknown, loading: allowed && !data && isLoading };
}

/** One chat with its turns; checks again while its latest question is being answered. */
export function useBudgetAdvisorChat(id: string) {
  const { allowed } = useBudgetAccess();
  const { data, error, isLoading } = useSWR<AdvisorChatResponse>(
    allowed ? `${BUDGET_API}/advisor/chats/${encodeURIComponent(id)}` : null,
    {
      refreshInterval: (latest) => (latest?.turns.some(isOpenTurn) ? ADVISOR_POLL_INTERVAL_MS : 0),
    }
  );
  return { data, error: error as unknown, loading: allowed && !data && isLoading };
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

/**
 * Reloads every page of each transaction list on screen. SWR's filtered `mutate` skips infinite
 * lists, so a Budget write reaches them through their own `mutate`, which refetches all pages.
 */
const transactionListReloads = new Set<() => Promise<unknown>>();

/** Newest first, a page at a time; `loadMore` asks for the page before the last one loaded. */
export function useBudgetTransactions(filters: TransactionFilters, limit?: number) {
  const { allowed } = useBudgetAccess();
  const { data, error, isLoading, isValidating, size, setSize, mutate } =
    useSWRInfinite<TransactionsResponse>(
      (index, previous: TransactionsResponse | null) => {
        if (!allowed) return null;
        if (index === 0) return budgetTransactionsPath(filters, { limit });
        if (!previous?.nextCursor) return null;
        return budgetTransactionsPath(filters, { cursor: previous.nextCursor, limit });
      },
      { revalidateFirstPage: false }
    );
  useEffect(() => {
    const reload = () => mutate();
    transactionListReloads.add(reload);
    return () => void transactionListReloads.delete(reload);
  }, [mutate]);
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
  const refresh = useCallback(
    () =>
      Promise.all([mutate(isBudgetKey), ...[...transactionListReloads].map((reload) => reload())]),
    [mutate]
  );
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
    /** Saves a suggested rule, which recategorises the merchant's other transactions. */
    acceptRuleSuggestion: (id: string) =>
      write<{ ok: true }>(
        `${BUDGET_API}/rule-suggestions/${encodeURIComponent(id)}/accept`,
        "POST"
      ),
    /** Drops a suggestion; the same merchant and category is not suggested again. */
    dismissRuleSuggestion: (id: string) =>
      write<{ ok: true }>(
        `${BUDGET_API}/rule-suggestions/${encodeURIComponent(id)}/dismiss`,
        "POST"
      ),
    /** The owner's correction to a recurring payment; Budget never overrides it. */
    updateRecurringSeries: (id: string, patch: RecurringSeriesPatch) =>
      write<{ ok: true }>(`${BUDGET_API}/recurring/${encodeURIComponent(id)}`, "PATCH", patch),
    dismissRecurringAlert: (id: string) =>
      write<{ ok: true }>(
        `${BUDGET_API}/recurring/alerts/${encodeURIComponent(id)}/dismiss`,
        "POST"
      ),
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
    /** Starts a chat with its first question; `today` is the asker's date. */
    askAdvisor: (question: string, today: string) =>
      write<{ chatId: string; turnId: string }>(`${BUDGET_API}/advisor/chats`, "POST", {
        question,
        today,
      }),
    /** Asks a follow-up in a chat or a brief. */
    askFollowUp: (chatId: string, question: string, today: string) =>
      write<{ turnId: string }>(
        `${BUDGET_API}/advisor/chats/${encodeURIComponent(chatId)}/turns`,
        "POST",
        { question, today }
      ),
    deleteAdvisorChat: (chatId: string) =>
      write<{ ok: true }>(`${BUDGET_API}/advisor/chats/${encodeURIComponent(chatId)}`, "DELETE"),
    exchangePublicToken: (body: { publicToken: string; institutionName: string | null }) =>
      write<{ institutionId: string }>(`${BUDGET_API}/plaid/exchange`, "POST", body),
    refresh,
  };
}
