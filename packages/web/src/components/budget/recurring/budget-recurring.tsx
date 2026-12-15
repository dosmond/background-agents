"use client";

import { useCallback } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { RecurringResponse } from "@open-inspect/budget-advisor/api-types";
import { StatStrip } from "@/components/budget/stat-strip";
import { ErrorBanner } from "@/components/ui/error-banner";
import { useBudgetRecurring } from "@/hooks/use-budget";
import { formatWholeCents } from "@/lib/budget-format";
import { hasRecurring, paymentCount } from "@/lib/budget-recurring";
import { cn } from "@/lib/utils";
import { RecurringAlerts } from "./recurring-alerts";
import { RecurringDetail } from "./recurring-detail";
import { AllRecurring, CancelledRecurring, UpcomingCharges } from "./recurring-lists";
import { RecurringReview } from "./recurring-review";

/**
 * The Recurring page: what recurs and what it costs a month, what changed, what Claude could not
 * decide, and what is due. The open payment lives in the address, as on Transactions, so Back on a
 * phone returns to the list.
 */
export function BudgetRecurring({ today }: { today: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const openId = searchParams.get("open") || null;
  const { data, error, loading } = useBudgetRecurring(today);

  const hrefFor = useCallback(
    (id: string) => `${pathname}?${new URLSearchParams({ open: id }).toString()}`,
    [pathname]
  );
  const close = useCallback(() => router.replace(pathname, { scroll: false }), [pathname, router]);

  return (
    <div className="flex gap-10 lg:items-start">
      <div className={cn("flex min-w-0 flex-1 flex-col gap-10", openId && "max-lg:hidden")}>
        {data ? (
          <RecurringBody data={data} today={today} openId={openId} hrefFor={hrefFor} />
        ) : error ? (
          <ErrorBanner role="alert">
            Recurring payments could not load. Refresh the page to try again.
          </ErrorBanner>
        ) : loading ? (
          <div role="status" aria-label="Loading recurring payments" className="animate-pulse">
            <div className="h-24 rounded-lg bg-muted" />
            {[0, 1, 2, 3].map((row) => (
              <div key={row} className="h-14 border-b border-border-muted">
                <div className="h-3.5 w-1/3 translate-y-5 rounded bg-muted" />
              </div>
            ))}
          </div>
        ) : null}
      </div>
      {openId ? <RecurringDetail id={openId} today={today} onClose={close} /> : null}
    </div>
  );
}

function RecurringBody({
  data,
  today,
  openId,
  hrefFor,
}: {
  data: RecurringResponse;
  today: string;
  openId: string | null;
  hrefFor: (id: string) => string;
}) {
  if (!hasRecurring(data)) {
    return (
      <div className="max-w-prose pt-2 text-sm/6">
        <h2 className="text-base/7 font-semibold text-foreground">No recurring payments yet</h2>
        <p className="text-pretty text-muted-foreground">
          Budget looks for charges that repeat, like subscriptions, bills and loan repayments, each
          time your accounts sync. Once one has charged a few times, it shows here.
        </p>
      </div>
    );
  }

  const subscriptions = data.series.filter((series) => series.kind === "subscription");
  const counted = data.series.filter((series) => !series.mayHaveEnded);

  return (
    <>
      <StatStrip
        stats={[
          {
            label: "Recurring a month",
            value: formatWholeCents(data.monthlyTotalCents),
            detail: `Across ${paymentCount(counted.length)}.`,
          },
          {
            label: `Due in the next ${data.upcoming.days} days`,
            value: formatWholeCents(data.upcoming.totalCents),
            detail: `${paymentCount(data.upcoming.items.length)}.`,
          },
          {
            label: "Subscriptions",
            value: String(subscriptions.length),
            detail: `${formatWholeCents(
              subscriptions
                .filter((series) => !series.mayHaveEnded)
                .reduce((sum, series) => sum + series.monthlyAmountCents, 0)
            )} a month.`,
          },
        ]}
      />
      <RecurringAlerts alerts={data.alerts} series={data.series} hrefFor={hrefFor} />
      <RecurringReview
        review={data.review}
        reviewingCount={data.reviewingCount}
        hrefFor={hrefFor}
      />
      <UpcomingCharges
        upcoming={data.upcoming}
        series={data.series}
        today={today}
        openId={openId}
        hrefFor={hrefFor}
      />
      <AllRecurring series={data.series} today={today} openId={openId} hrefFor={hrefFor} />
      <CancelledRecurring
        cancelled={data.cancelled}
        today={today}
        openId={openId}
        hrefFor={hrefFor}
      />
    </>
  );
}
