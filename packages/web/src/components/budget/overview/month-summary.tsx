import type { CSSProperties } from "react";
import type { MonthOverviewResponse } from "@open-inspect/budget-advisor/api-types";
import { formatMonthName, formatWholeCents } from "@/lib/budget-format";
import { dailyChart, monthComparison } from "@/lib/budget-overview";

/** The month's total, how it compares with last month, and the running totals drawn together. */
export function MonthSummary({ month }: { month: MonthOverviewResponse }) {
  const name = formatMonthName(month.month);
  const previousName = formatMonthName(month.previousMonth);
  const comparison = monthComparison(month);
  const chart = dailyChart(month);
  const max = chart.ticks[0] ?? 0;
  const previousTotal = month.previousDailySpending.at(-1) ?? 0;

  return (
    <>
      <div>
        <h2 id="month-heading" className="text-sm/6 font-medium text-muted-foreground">
          Spent so far in {name}
        </h2>
        <p className="pt-1 text-5xl font-semibold tracking-tight text-foreground tabular-nums">
          {formatWholeCents(month.spentCents)}
        </p>
        <p className="pt-2 text-sm/6 text-pretty text-muted-foreground">
          <span className="font-medium text-foreground">{comparison.lead}</span>
          {comparison.rest}
        </p>
      </div>
      <figure className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2">
        <figcaption className="sr-only">
          Spending added up day by day: {name} so far against all of {previousName}.
          {chart.incomeY === null
            ? null
            : ` A line marks income so far: ${formatWholeCents(month.incomeCents)}.`}
        </figcaption>
        <div className="relative w-12 text-xs/4 text-muted-foreground tabular-nums">
          {chart.ticks.map((tick) => (
            <span
              key={tick}
              className="absolute top-(--y) right-0 -translate-y-1/2"
              style={{ "--y": `${max ? ((max - tick) / max) * 100 : 100}%` } as CSSProperties}
            >
              {formatWholeCents(tick)}
            </span>
          ))}
        </div>
        <div className="relative h-56">
          {chart.ticks.map((tick) => (
            <div
              key={tick}
              className="absolute inset-x-0 top-(--y) border-t border-border-muted"
              style={{ "--y": `${max ? ((max - tick) / max) * 100 : 100}%` } as CSSProperties}
            />
          ))}
          {chart.incomeY === null ? null : (
            <div
              className="absolute inset-x-0 top-(--y) -translate-y-1/2 border-t-2 border-dashed border-success"
              style={{ "--y": `${chart.incomeY}%` } as CSSProperties}
            />
          )}
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            fill="none"
            aria-hidden="true"
            className="absolute inset-0 size-full overflow-visible"
          >
            <polyline
              points={chart.previous}
              vectorEffect="non-scaling-stroke"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              className="stroke-foreground/25"
            />
            <polyline
              points={chart.current}
              vectorEffect="non-scaling-stroke"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              className="stroke-chart-1"
            />
          </svg>
          <span
            className="absolute top-(--y) left-(--x) size-2.5 -translate-1/2 rounded-full bg-chart-1 ring-2 ring-background"
            style={
              { "--x": `${chart.currentEnd.x}%`, "--y": `${chart.currentEnd.y}%` } as CSSProperties
            }
          />
          <p
            className="absolute top-(--y) left-(--x) -translate-y-full pb-3 pl-2 text-xs/4 whitespace-nowrap text-muted-foreground"
            style={
              { "--x": `${chart.currentEnd.x}%`, "--y": `${chart.currentEnd.y}%` } as CSSProperties
            }
          >
            <span className="font-semibold text-foreground tabular-nums">
              {formatWholeCents(month.spentCents)}
            </span>
            <span className="max-sm:hidden"> {name} so far</span>
          </p>
          <p
            className="absolute top-(--y) right-0 -translate-y-full pb-2 text-xs/4 whitespace-nowrap text-muted-foreground"
            style={{ "--y": `${chart.previousEnd.y}%` } as CSSProperties}
          >
            <span className="font-semibold text-foreground tabular-nums">
              {formatWholeCents(previousTotal)}
            </span>{" "}
            {previousName}
          </p>
        </div>
        <div />
        <div className="relative h-4 text-xs/4 text-muted-foreground tabular-nums">
          {chart.days.map(({ day, x }) => (
            <span
              key={day}
              className="absolute left-(--x) -translate-x-1/2"
              style={{ "--x": `${x}%` } as CSSProperties}
            >
              {day}
            </span>
          ))}
        </div>
        {chart.incomeY === null ? null : (
          <p
            aria-hidden="true"
            className="col-start-2 flex items-center gap-2 text-xs/4 text-muted-foreground"
          >
            <span className="w-4 border-t-2 border-dashed border-success" />
            <span>
              Income so far{" "}
              <span className="font-semibold text-foreground tabular-nums">
                {formatWholeCents(month.incomeCents)}
              </span>
            </span>
          </p>
        )}
      </figure>
    </>
  );
}
