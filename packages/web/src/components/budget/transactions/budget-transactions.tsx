"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import {
  useBudgetCategories,
  useBudgetInstitutions,
  useBudgetMonth,
  useBudgetTransactions,
} from "@/hooks/use-budget";
import {
  buildTransactionSearch,
  groupByDay,
  parseTransactionView,
  summarySentence,
  viewFilters,
  type TransactionView,
} from "@/lib/budget-transactions";
import { SEARCH_DEBOUNCE_MS } from "@/lib/search";
import { cn } from "@/lib/utils";
import { TransactionDetail } from "./transaction-detail";
import { TransactionFilters } from "./transaction-filters";
import { RuleSuggestions } from "./rule-suggestions";
import { TransactionList } from "./transaction-list";

/**
 * The Transactions page. Its filters and the open transaction live in the address: filters replace
 * the entry, opening a transaction adds one, so Back on a phone returns to the list.
 */
export function BudgetTransactions({ today }: { today: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const view = useMemo(() => parseTransactionView(searchParams), [searchParams]);
  const latestView = useRef(view);
  latestView.current = view;

  const hrefFor = useCallback(
    (next: TransactionView) => {
      const search = buildTransactionSearch(next);
      return search ? `${pathname}?${search}` : pathname;
    },
    [pathname]
  );
  const changeFilters = useCallback(
    (patch: Partial<TransactionView>) => {
      router.replace(hrefFor({ ...latestView.current, ...patch }), { scroll: false });
    },
    [hrefFor, router]
  );

  // Typing reaches the address after a pause, so each keystroke is not a request.
  const [searchText, setSearchText] = useState(view.q);
  useEffect(() => {
    if (searchText.trim() === latestView.current.q) return;
    const timeoutId = window.setTimeout(
      () => changeFilters({ q: searchText.trim() }),
      SEARCH_DEBOUNCE_MS
    );
    return () => window.clearTimeout(timeoutId);
  }, [changeFilters, searchText]);

  const filters = useMemo(() => viewFilters(view, today), [view, today]);
  const list = useBudgetTransactions(filters);
  const categories = useBudgetCategories();
  const institutions = useBudgetInstitutions();
  const month = useBudgetMonth(today);
  const days = useMemo(() => groupByDay(list.items), [list.items]);

  const openHref = useCallback((id: string) => hrefFor({ ...view, open: id }), [hrefFor, view]);
  const close = useCallback(() => {
    router.replace(hrefFor({ ...latestView.current, open: null }), { scroll: false });
  }, [hrefFor, router]);

  return (
    <div className="flex gap-10 lg:items-start">
      <div className={cn("min-w-0 flex-1", view.open && "max-lg:hidden")}>
        <p className="min-h-6 text-sm/6 text-muted-foreground">
          {list.summary ? summarySentence(list.summary, view, today) : null}
        </p>
        <TransactionFilters
          view={view}
          searchText={searchText}
          onSearchTextChange={setSearchText}
          onChange={changeFilters}
          institutions={institutions.data?.institutions ?? []}
          categories={categories.data?.categories ?? []}
          uncategorisedCount={
            view.dates === "month" && month.data ? month.data.uncategorised.count : null
          }
          today={today}
        />
        <RuleSuggestions />
        {list.error ? (
          <ErrorBanner role="alert" className="mt-8">
            Transactions could not load. Refresh the page to try again.
          </ErrorBanner>
        ) : list.loading ? (
          <div role="status" aria-label="Loading transactions" className="animate-pulse pt-8">
            {[0, 1, 2, 3, 4, 5].map((row) => (
              <div key={row} className="h-12 border-b border-border-muted">
                <div className="h-3.5 w-1/3 translate-y-4 rounded bg-muted" />
              </div>
            ))}
          </div>
        ) : days.length === 0 ? (
          <p className="pt-8 text-sm/6 text-muted-foreground">
            No transactions match these filters.
          </p>
        ) : (
          <>
            <TransactionList days={days} today={today} openId={view.open} hrefFor={openHref} />
            {list.hasMore ? (
              <div className="flex justify-center pt-8">
                <Button
                  type="button"
                  variant="outline"
                  disabled={list.loadingMore}
                  onClick={() => void list.loadMore()}
                >
                  {list.loadingMore ? "Loading…" : "Show earlier"}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
      {view.open ? (
        <TransactionDetail
          id={view.open}
          categories={categories.data?.categories ?? []}
          onClose={close}
        />
      ) : null}
    </div>
  );
}
