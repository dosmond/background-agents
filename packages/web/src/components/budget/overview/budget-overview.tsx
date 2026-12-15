"use client";

import { ErrorBanner } from "@/components/ui/error-banner";
import {
  useBudgetCashflow,
  useBudgetInstitutions,
  useBudgetMonth,
  useBudgetNetWorth,
  useBudgetRecurring,
  useBudgetTransactions,
} from "@/hooks/use-budget";
import { useNow } from "@/hooks/use-now";
import { formatMonthName, formatWholeCents } from "@/lib/budget-format";
import { attentionItems, netWorthChange } from "@/lib/budget-overview";
import { OVERVIEW_HISTORY_MONTHS, recentMonths } from "@/lib/budget-overview-data";
import { AdvisorShortcut } from "./advisor-shortcut";
import { CategoryComparison } from "./category-comparison";
import { LatestTransactions } from "./latest-transactions";
import { MonthSummary } from "./month-summary";
import { NeedsAttention } from "./needs-attention";
import { OverTime } from "./over-time";
import { RecurringSummary } from "./recurring-summary";
import { StatStrip } from "@/components/budget/stat-strip";

const LATEST_TRANSACTION_COUNT = 4;

/** The Overview: this month against the last, what needs the owner, and the longer view. */
export function BudgetOverview({ today }: { today: string }) {
  const now = useNow();
  const month = useBudgetMonth(today);
  const institutions = useBudgetInstitutions();
  const latest = useBudgetTransactions({}, LATEST_TRANSACTION_COUNT);
  const from = `${recentMonths(today, OVERVIEW_HISTORY_MONTHS)[0]}-01`;
  const cashflow = useBudgetCashflow(from, today);
  const netWorth = useBudgetNetWorth(from, today);
  const recurring = useBudgetRecurring(today);

  const failed = [month, institutions, cashflow, netWorth].some((resource) => resource.error);
  if (!month.data) {
    return failed ? (
      <ErrorBanner role="alert">Budget could not load. Refresh the page to try again.</ErrorBanner>
    ) : (
      <div role="status" aria-label="Loading Budget" className="animate-pulse space-y-6">
        <div className="h-28 rounded-lg bg-muted" />
        <div className="h-56 rounded-lg bg-muted" />
      </div>
    );
  }

  const data = month.data;
  const previous = cashflow.data?.cashflow.find((row) => row.month === data.previousMonth);
  const points = netWorth.data?.netWorth ?? [];
  const saved = previous ? previous.incomeCents - previous.spendingCents : null;

  return (
    <>
      {failed ? (
        <ErrorBanner role="alert" className="mb-6">
          Some of Budget could not load. Refresh the page to try again.
        </ErrorBanner>
      ) : null}
      <div className="grid grid-cols-1 gap-x-16 gap-y-12 lg:grid-cols-3">
        <section
          aria-labelledby="month-heading"
          className="flex min-w-0 flex-col gap-6 lg:col-span-2"
        >
          <MonthSummary month={data} />
          <StatStrip
            stats={[
              {
                label: `Income in ${formatMonthName(data.month)}`,
                value: formatWholeCents(data.incomeCents),
                detail: previous
                  ? `${formatMonthName(data.previousMonth)}: ${formatWholeCents(previous.incomeCents)}.`
                  : null,
              },
              {
                label: `Saved in ${formatMonthName(data.previousMonth)}`,
                value: saved === null ? "—" : formatWholeCents(saved),
                detail:
                  saved !== null && previous && previous.incomeCents > 0
                    ? `${Math.round((saved / previous.incomeCents) * 100)}% of what came in.`
                    : null,
              },
              {
                label: "Net worth",
                value: points.length ? formatWholeCents(points.at(-1)!.netWorthCents) : "—",
                detail: netWorthChange(points),
              },
            ]}
          />
        </section>
        <div className="flex min-w-0 flex-col gap-10">
          <AdvisorShortcut />
          <NeedsAttention
            items={attentionItems(institutions.data?.institutions ?? [], data, new Date(now))}
          />
          <RecurringSummary recurring={recurring.data} today={today} />
          <LatestTransactions transactions={latest.items} today={today} />
        </div>
      </div>
      <CategoryComparison month={data} />
      <OverTime today={today} cashflow={cashflow.data?.cashflow ?? []} netWorth={points} />
    </>
  );
}
