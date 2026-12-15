import Link from "next/link";
import type { RecurringResponse } from "@open-inspect/budget-advisor/api-types";
import { formatWholeCents } from "@/lib/budget-format";
import { dueAmount, dueDay, hasRecurring, paymentCount } from "@/lib/budget-recurring";
import { MerchantLogo } from "../merchant-logo";

/** How many upcoming charges the Overview lists. */
const UPCOMING_SHOWN = 3;

/** What recurs a month, the next few charges and any open alerts, linking to the Recurring tab. */
export function RecurringSummary({
  recurring,
  today,
}: {
  recurring: RecurringResponse | undefined;
  today: string;
}) {
  const next = recurring?.upcoming.items.slice(0, UPCOMING_SHOWN) ?? [];
  const alertCount = recurring?.alerts.length ?? 0;
  return (
    <section aria-labelledby="recurring-summary-heading">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="recurring-summary-heading" className="text-base/7 font-semibold text-foreground">
          Recurring this month
        </h2>
        <Link
          href="/budget/recurring"
          className="text-sm/6 font-medium text-accent hover:underline"
        >
          See all
        </Link>
      </div>
      {!recurring ? null : !hasRecurring(recurring) ? (
        <p className="pt-2 text-sm/6 text-muted-foreground">
          Subscriptions and bills show here once Budget finds them.
        </p>
      ) : (
        <div className="text-sm/6">
          <p className="pt-1 text-2xl font-semibold tracking-tight text-foreground tabular-nums">
            {formatWholeCents(recurring.monthlyTotalCents)}
            <span className="ml-1.5 text-sm font-normal tracking-normal text-muted-foreground">
              a month
            </span>
          </p>
          {alertCount > 0 ? (
            <p className="pt-1">
              <Link href="/budget/recurring" className="font-medium text-warning hover:underline">
                {alertCount} {alertCount === 1 ? "alert" : "alerts"} to look at
              </Link>
            </p>
          ) : null}
          {next.length === 0 ? (
            <p className="pt-2 text-muted-foreground">
              Nothing due in the next {recurring.upcoming.days} days.
            </p>
          ) : (
            <>
              <p className="pt-3 text-muted-foreground">
                {paymentCount(recurring.upcoming.items.length)} due in the next{" "}
                {recurring.upcoming.days} days, {formatWholeCents(recurring.upcoming.totalCents)} in
                all. Next:
              </p>
              <ul role="list" className="divide-y divide-border-muted">
                {next.map((item) => (
                  <li
                    key={`${item.seriesId}-${item.date}`}
                    className="flex items-center gap-3 py-3"
                  >
                    <MerchantLogo name={item.name} logoUrl={item.logoUrl} />
                    <div className="min-w-0 flex-1">
                      <Link
                        href={`/budget/recurring?open=${encodeURIComponent(item.seriesId)}`}
                        className="block truncate font-medium text-foreground hover:underline"
                      >
                        {item.name}
                      </Link>
                      <p className="truncate text-muted-foreground">{dueDay(item.date, today)}</p>
                    </div>
                    <p className="whitespace-nowrap text-foreground tabular-nums">
                      {dueAmount(item, recurring.series)}
                    </p>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </section>
  );
}
