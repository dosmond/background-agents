"use client";

import Link from "next/link";
import type { ApiRecurringAlert, ApiRecurringSeries } from "@open-inspect/budget-advisor/api-types";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { useBudgetActions } from "@/hooks/use-budget";
import { alertSentence } from "@/lib/budget-recurring";
import { cn } from "@/lib/utils";
import { MerchantLogo } from "../merchant-logo";
import { useRecurringAction } from "./use-recurring-action";

/**
 * Open alerts, one row each: a price that changed, a charge that never came, a new subscription.
 * Each can be dismissed; a missed charge can also be marked cancelled, which closes its alerts.
 * `series` supplies a new subscription's amount. `hrefFor` opens the payment, when given.
 */
export function AlertList({
  alerts,
  series,
  hrefFor,
  compact = false,
}: {
  alerts: ApiRecurringAlert[];
  series: ApiRecurringSeries[];
  hrefFor?: (seriesId: string) => string;
  /** For a narrow panel about one payment: no logo, and the buttons under the sentence. */
  compact?: boolean;
}) {
  const { dismissRecurringAlert, updateRecurringSeries } = useBudgetActions();
  const { busyKey, error, run } = useRecurringAction();

  return (
    <>
      <ul role="list" className="divide-y divide-border-muted rounded-md border border-border">
        {alerts.map((alert) => {
          const sentence = alertSentence(
            alert,
            series.find((item) => item.id === alert.seriesId)
          );
          return (
            <li
              key={alert.id}
              className={cn(
                "flex items-center gap-3 px-3 py-3",
                compact ? "flex-wrap" : "max-sm:flex-wrap"
              )}
            >
              {compact ? null : <MerchantLogo name={alert.seriesName} logoUrl={alert.logoUrl} />}
              <p className="min-w-0 flex-1 text-pretty text-foreground">
                {hrefFor ? (
                  <Link href={hrefFor(alert.seriesId)} scroll={false} className="hover:underline">
                    {sentence}
                  </Link>
                ) : (
                  sentence
                )}
              </p>
              <div
                className={cn(
                  "flex shrink-0 gap-2",
                  compact ? "w-full justify-end" : "max-sm:w-full max-sm:justify-end"
                )}
              >
                {alert.kind === "missed_charge" ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busyKey !== null}
                    onClick={() =>
                      void run(alert.id, () =>
                        updateRecurringSeries(alert.seriesId, { status: "cancelled" })
                      )
                    }
                    aria-label={`I cancelled ${alert.seriesName}`}
                  >
                    I cancelled it
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busyKey !== null}
                  onClick={() => void run(alert.id, () => dismissRecurringAlert(alert.id))}
                  aria-label={`Dismiss: ${sentence}`}
                >
                  Dismiss
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {error ? (
        <ErrorBanner role="alert" className="mt-3">
          {error}
        </ErrorBanner>
      ) : null}
    </>
  );
}

/** The page's alerts section; nothing when there are none. */
export function RecurringAlerts({
  alerts,
  series,
  hrefFor,
}: {
  alerts: ApiRecurringAlert[];
  series: ApiRecurringSeries[];
  hrefFor: (seriesId: string) => string;
}) {
  if (alerts.length === 0) return null;
  return (
    <section aria-labelledby="recurring-alerts-heading" className="text-sm/6">
      <h2 id="recurring-alerts-heading" className="pb-2 text-base/7 font-semibold text-foreground">
        Alerts
      </h2>
      <AlertList alerts={alerts} series={series} hrefFor={hrefFor} />
    </section>
  );
}
