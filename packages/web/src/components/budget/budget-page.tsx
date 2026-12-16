"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { CollapsedSidebarControls, useSidebarContext } from "@/components/sidebar-layout";
import { ErrorBanner } from "@/components/ui/error-banner";
import { useBudgetAccess } from "@/hooks/use-budget";
import { cn } from "@/lib/utils";

export const BUDGET_TABS = [
  { href: "/budget", label: "Overview" },
  { href: "/budget/transactions", label: "Transactions" },
  { href: "/budget/recurring", label: "Recurring" },
  { href: "/budget/accounts", label: "Accounts" },
  { href: "/budget/advisor", label: "Advisor" },
] as const;

/** Whether `pathname` is in a tab: Overview only on its own path, the others with their pages. */
export function isCurrentBudgetTab(href: string, pathname: string): boolean {
  return href === "/budget"
    ? pathname === href
    : pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * Every Budget page: a scroll container with a sticky header (title, an optional note and actions,
 * then the section links), and the page itself only when the user has `budget.access`.
 */
export function BudgetPage({
  note,
  actions,
  children,
  className,
}: {
  /** A line beside the title, hidden on phones. */
  note?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const pathname = usePathname();
  const { showsPageSidebarControls } = useSidebarContext();
  const { allowed, loading } = useBudgetAccess();

  return (
    // `relative` makes this the box the tables' visually hidden captions and headers sit in.
    // Without it they sit in the page body, below the window, and the whole app scrolls.
    <div className="relative h-full overflow-y-auto">
      <header className="sticky top-0 z-20 shrink-0 border-b border-border-muted bg-[color-mix(in_srgb,var(--background)_88%,transparent)] backdrop-blur-sm">
        <div className="mx-auto flex min-h-10.5 max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-2.5 sm:px-6 lg:px-8">
          {showsPageSidebarControls && <CollapsedSidebarControls />}
          <div className="flex min-w-0 flex-1 items-baseline gap-3">
            <h1 className="text-lg font-semibold text-foreground">Budget</h1>
            {note && allowed ? (
              <span className="truncate text-xs text-muted-foreground max-md:hidden">{note}</span>
            ) : null}
          </div>
          {actions && allowed ? <div className="flex items-center gap-2">{actions}</div> : null}
        </div>
        <div className="mx-auto flex max-w-7xl items-end px-4 sm:px-6 lg:px-8">
          <nav aria-label="Budget" className="-mb-px flex min-w-0 gap-5 overflow-x-auto">
            {BUDGET_TABS.map((tab) => {
              const current = isCurrentBudgetTab(tab.href, pathname);
              return (
                <Link
                  key={tab.href}
                  href={tab.href}
                  aria-current={current ? "page" : undefined}
                  className={cn(
                    "shrink-0 border-b-2 py-2 text-sm transition-colors",
                    current
                      ? "border-accent text-foreground"
                      : "border-transparent text-muted-foreground hover:text-foreground"
                  )}
                >
                  {tab.label}
                </Link>
              );
            })}
          </nav>
        </div>
      </header>
      <main className={cn("mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8", className)}>
        {allowed ? (
          children
        ) : loading ? null : (
          <ErrorBanner role="alert">You do not have permission to view Budget.</ErrorBanner>
        )}
      </main>
    </div>
  );
}
