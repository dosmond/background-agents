"use client";

import Link from "next/link";
import type { ApiRecurringSeries } from "@open-inspect/budget-advisor/api-types";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { useBudgetActions } from "@/hooks/use-budget";
import { CADENCE_LABELS, paymentCount, recurringAmount } from "@/lib/budget-recurring";
import { MerchantLogo } from "../merchant-logo";
import { ClaudeMarker } from "../transactions/claude-marker";
import { useRecurringAction } from "./use-recurring-action";

/**
 * Payments Claude could not decide on, each with its reason, for the owner to confirm or not; and a
 * quiet note while Claude is still reviewing others. Nothing when there is neither.
 */
export function RecurringReview({
  review,
  reviewingCount,
  hrefFor,
}: {
  review: ApiRecurringSeries[];
  reviewingCount: number;
  hrefFor: (id: string) => string;
}) {
  const { updateRecurringSeries } = useBudgetActions();
  const { busyKey, error, run } = useRecurringAction();
  if (review.length === 0 && reviewingCount === 0) return null;

  const reviewing =
    reviewingCount > 0 ? (
      <p className="text-muted-foreground">
        {review.length > 0
          ? `Claude is reviewing ${reviewingCount} more.`
          : `Claude is reviewing ${paymentCount(reviewingCount)} Budget found.`}
      </p>
    ) : null;

  if (review.length === 0) return <div className="text-sm/6">{reviewing}</div>;

  return (
    <section aria-labelledby="recurring-review-heading" className="text-sm/6">
      <h2 id="recurring-review-heading" className="text-base/7 font-semibold text-foreground">
        Needs your review
      </h2>
      <p className="pb-2 text-pretty text-muted-foreground">
        Claude could not tell whether these recur. Your answer is final.
      </p>
      <ul role="list" className="divide-y divide-border-muted rounded-md border border-border">
        {review.map((series) => (
          <li key={series.id} className="flex items-start gap-3 px-3 py-3 max-sm:flex-wrap">
            <MerchantLogo name={series.name} logoUrl={series.logoUrl} className="mt-0.5" />
            <div className="min-w-0 flex-1">
              <p className="font-medium text-foreground">
                <Link href={hrefFor(series.id)} scroll={false} className="hover:underline">
                  {series.name}
                </Link>
              </p>
              <p className="text-muted-foreground">
                {CADENCE_LABELS[series.cadence]} · {recurringAmount(series)}
              </p>
              {series.reviewReason ? (
                <p className="flex items-start gap-2 pt-1 text-pretty text-muted-foreground">
                  <ClaudeMarker reason={null} decided="says" className="mt-0.5 shrink-0" />
                  <span>{series.reviewReason}</span>
                </p>
              ) : null}
            </div>
            <div className="flex shrink-0 gap-2 max-sm:w-full max-sm:justify-end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busyKey !== null}
                onClick={() =>
                  void run(series.id, () =>
                    updateRecurringSeries(series.id, { status: "not_recurring" })
                  )
                }
                aria-label={`${series.name} is not recurring`}
              >
                Not recurring
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={busyKey !== null}
                onClick={() =>
                  void run(series.id, () => updateRecurringSeries(series.id, { status: "active" }))
                }
                aria-label={`${series.name} is recurring`}
              >
                Recurring
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {error ? (
        <ErrorBanner role="alert" className="mt-3">
          {error}
        </ErrorBanner>
      ) : null}
      {reviewing ? <div className="pt-3">{reviewing}</div> : null}
    </section>
  );
}
