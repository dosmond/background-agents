import type { CSSProperties } from "react";
import type { MonthOverviewResponse } from "@open-inspect/budget-advisor/api-types";
import { formatDifference, formatMonthName, formatWholeCents } from "@/lib/budget-format";
import { categoryBars } from "@/lib/budget-overview";

function Legend({ name, previousName }: { name: string; previousName: string }) {
  return (
    <>
      <span className="flex items-center gap-2">
        <span className="h-2 w-4 rounded-r-[2px] bg-chart-1" />
        {name} so far
      </span>
      <span className="flex items-center gap-2">
        <span className="h-4 w-0.5 bg-foreground" />
        {previousName} by this day
      </span>
    </>
  );
}

/** Each category this month against the same days of last month. */
export function CategoryComparison({ month }: { month: MonthOverviewResponse }) {
  const name = formatMonthName(month.month);
  const previousName = formatMonthName(month.previousMonth);
  const days = Number(month.throughDate.slice(8, 10));
  const bars = categoryBars(month);

  return (
    <section aria-labelledby="categories-heading" className="mt-12 border-t border-border pt-8">
      <div className="flex flex-col gap-1 pb-5">
        <h2 id="categories-heading" className="text-base/7 font-semibold text-foreground">
          Where {name} went
        </h2>
        <p className="text-sm/6 text-pretty text-muted-foreground">
          Each category against the same {days} {days === 1 ? "day" : "days"} of {previousName}.
          Transfers between your accounts are left out.
        </p>
      </div>
      {bars.length === 0 ? (
        <p className="text-sm/6 text-muted-foreground">Nothing spent yet this month.</p>
      ) : (
        <>
          <div
            className="grid grid-cols-[11rem_1fr_5rem_9rem] gap-x-6 border-b border-border pb-2 text-sm/6 text-muted-foreground max-sm:hidden"
            aria-hidden="true"
          >
            <p>Category</p>
            <p className="flex items-center gap-4">
              <Legend name={name} previousName={previousName} />
            </p>
            <p className="text-right">{name}</p>
            <p className="text-right whitespace-nowrap">Against {previousName}</p>
          </div>
          <p
            className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm/6 text-muted-foreground sm:hidden"
            aria-hidden="true"
          >
            <Legend name={name} previousName={previousName} />
          </p>
          <ul role="list" className="divide-y divide-border-muted text-sm/6">
            {bars.map((bar) => (
              <li
                key={bar.id}
                className="grid grid-cols-[1fr_auto] items-center gap-x-6 gap-y-2 py-3 sm:grid-cols-[11rem_1fr_5rem_9rem]"
              >
                <p className="truncate font-medium text-foreground">{bar.name}</p>
                <div className="relative h-2 max-sm:order-last max-sm:col-span-full">
                  <div
                    className="h-2 w-(--now) min-w-0.5 rounded-r-[2px] bg-chart-1"
                    style={{ "--now": `${bar.now}%` } as CSSProperties}
                  />
                  <div
                    className="absolute -inset-y-1 left-(--before) w-0.5 -translate-x-1/2 bg-foreground outline-2 outline-background"
                    style={{ "--before": `${bar.before}%` } as CSSProperties}
                  />
                </div>
                <p className="text-right text-foreground tabular-nums">
                  <span className="sr-only">{name} so far: </span>
                  {formatWholeCents(bar.spentCents)}
                </p>
                <p className="text-right text-muted-foreground tabular-nums max-sm:hidden">
                  <span className="sr-only">Against {previousName}: </span>
                  {formatDifference(bar.differenceCents)}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
