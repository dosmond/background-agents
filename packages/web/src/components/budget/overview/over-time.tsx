"use client";

import { useState, type CSSProperties } from "react";
import type {
  AccountType,
  ApiMonthlyCashflow,
  ApiNetWorthPoint,
} from "@open-inspect/budget-advisor/api-types";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  ACCOUNT_TYPE_LABELS,
  formatCompactCents,
  formatMonthTick,
  formatWholeCents,
} from "@/lib/budget-format";
import { fromTop, niceTicks } from "@/lib/budget-overview";
import {
  cashflowByMonth,
  DEFAULT_PERIOD_MONTHS,
  monthEnds,
  netWorthInMonths,
  PERIOD_MONTHS,
  recentMonths,
  type PeriodMonths,
} from "@/lib/budget-overview-data";

const PERIOD_OPTIONS = PERIOD_MONTHS.map((months) => ({
  value: String(months) as `${PeriodMonths}`,
  label: `${months} months`,
}));

/** Credit and loan balances are amounts owed, so they count against net worth. */
const NET_WORTH_PARTS: Array<{ type: AccountType; sign: 1 | -1 }> = [
  { type: "depository", sign: 1 },
  { type: "investment", sign: 1 },
  { type: "credit", sign: -1 },
  { type: "loan", sign: -1 },
];

function MonthAxis({ months }: { months: string[] }) {
  return (
    <div className="flex text-xs/4 text-muted-foreground">
      {months.map((month) => (
        <span key={month} className="min-w-0 flex-1 text-center">
          <span className="sm:hidden" aria-hidden="true">
            {formatMonthTick(month).charAt(0)}
          </span>
          <span className="max-sm:sr-only">{formatMonthTick(month).replace(/ \d{4}$/, "")}</span>
        </span>
      ))}
    </div>
  );
}

function Gridlines({ ticks, min, max }: { ticks: number[]; min: number; max: number }) {
  return ticks.map((tick) => (
    <div
      key={tick}
      className="absolute inset-x-0 top-(--y) border-t border-border-muted"
      style={{ "--y": `${fromTop(tick, min, max)}%` } as CSSProperties}
    />
  ));
}

function AxisLabels({ ticks, min, max }: { ticks: number[]; min: number; max: number }) {
  return (
    <div className="relative w-8 text-xs/4 text-muted-foreground tabular-nums">
      {ticks.map((tick) => (
        <span
          key={tick}
          className="absolute top-(--y) right-0 -translate-y-1/2"
          style={{ "--y": `${fromTop(tick, min, max)}%` } as CSSProperties}
        >
          {formatCompactCents(tick)}
        </span>
      ))}
    </div>
  );
}

function CashflowChart({ rows }: { rows: ApiMonthlyCashflow[] }) {
  const [asTable, setAsTable] = useState(false);
  const top = Math.max(0, ...rows.flatMap((row) => [row.incomeCents, row.spendingCents]));
  const ticks = niceTicks(0, top, 4);
  const max = ticks.at(-1) ?? 0;
  const height = (cents: number) => (max ? (Math.max(0, cents) / max) * 100 : 0);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h3 className="text-sm/6 font-medium text-foreground">Income and spending</h3>
        <p className="flex items-center gap-4 text-sm/6 text-muted-foreground">
          <span className="flex items-center gap-2">
            <span className="size-2.5 rounded-xs bg-chart-1" />
            Income
          </span>
          <span className="flex items-center gap-2">
            <span className="size-2.5 rounded-xs bg-chart-2" />
            Spending
          </span>
        </p>
      </div>
      {asTable ? (
        <table className="w-full text-sm/6">
          <caption className="sr-only">Income and spending for each month</caption>
          <thead className="border-b border-border text-muted-foreground">
            <tr>
              <th scope="col" className="py-2 text-left font-normal">
                Month
              </th>
              <th scope="col" className="py-2 text-right font-normal">
                Income
              </th>
              <th scope="col" className="py-2 text-right font-normal">
                Spending
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-muted tabular-nums">
            {rows.map((row) => (
              <tr key={row.month}>
                <th scope="row" className="py-2 text-left font-medium text-foreground">
                  {formatMonthTick(row.month)}
                </th>
                <td className="py-2 text-right">{formatWholeCents(row.incomeCents)}</td>
                <td className="py-2 text-right">{formatWholeCents(row.spendingCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <figure className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2">
          <figcaption className="sr-only">
            Income and spending for each of the last {rows.length} months.
          </figcaption>
          <AxisLabels ticks={[...ticks].reverse()} min={0} max={max} />
          <div className="relative h-56">
            <Gridlines ticks={ticks} min={0} max={max} />
            <div className="absolute inset-0 flex items-end">
              {rows.map((row) => (
                <div
                  key={row.month}
                  className="flex h-full min-w-0 flex-1 items-end justify-center gap-0.5"
                >
                  <div
                    className="h-(--h) w-full max-w-3 rounded-t-[2px] bg-chart-1"
                    style={{ "--h": `${height(row.incomeCents)}%` } as CSSProperties}
                  />
                  <div
                    className="h-(--h) w-full max-w-3 rounded-t-[2px] bg-chart-2"
                    style={{ "--h": `${height(row.spendingCents)}%` } as CSSProperties}
                  />
                </div>
              ))}
            </div>
          </div>
          <div />
          <MonthAxis months={rows.map((row) => row.month)} />
        </figure>
      )}
      <p className="text-sm/6">
        <button
          type="button"
          onClick={() => setAsTable((value) => !value)}
          className="font-medium text-accent hover:underline"
        >
          {asTable ? "Show as a chart" : "Show as a table"}
        </button>
      </p>
    </div>
  );
}

function NetWorthChart({ points, months }: { points: ApiNetWorthPoint[]; months: string[] }) {
  const values = points.map((point) => point.netWorthCents);
  const latest = points.at(-1);
  const ticks = values.length ? niceTicks(Math.min(...values), Math.max(...values), 3) : [0];
  const min = ticks[0] ?? 0;
  const max = ticks.at(-1) ?? 0;
  const line = points
    .map((point, index) => {
      const x = points.length > 1 ? (index / (points.length - 1)) * 100 : 100;
      return `${x.toFixed(2)},${fromTop(point.netWorthCents, min, max).toFixed(2)}`;
    })
    .join(" ");

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <h3 className="text-sm/6 font-medium text-foreground">Net worth</h3>
      {latest ? (
        <>
          <figure className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2">
            <figcaption className="sr-only">
              Net worth over the last {months.length} months. Month ends:{" "}
              {monthEnds(points)
                .map((point) => `${point.date}: ${formatWholeCents(point.netWorthCents)}`)
                .join(", ")}
              .
            </figcaption>
            <AxisLabels ticks={[...ticks].reverse()} min={min} max={max} />
            <div className="relative h-56">
              <Gridlines ticks={ticks} min={min} max={max} />
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                fill="none"
                aria-hidden="true"
                className="absolute inset-0 size-full overflow-visible"
              >
                <polyline
                  points={line}
                  vectorEffect="non-scaling-stroke"
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  className="stroke-chart-1"
                />
              </svg>
              <span
                className="absolute top-(--y) right-0 size-2.5 translate-x-1/2 -translate-y-1/2 rounded-full bg-chart-1 ring-2 ring-background"
                style={{ "--y": `${fromTop(latest.netWorthCents, min, max)}%` } as CSSProperties}
              />
            </div>
            <div />
            <MonthAxis months={months} />
          </figure>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm/6 sm:grid-cols-4">
            {NET_WORTH_PARTS.map(({ type, sign }) => (
              <div key={type}>
                <dt className="truncate font-medium text-foreground">
                  {ACCOUNT_TYPE_LABELS[type]}
                </dt>
                <dd className="text-muted-foreground tabular-nums">
                  {formatWholeCents(sign * latest.byType[type])}
                </dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <p className="text-sm/6 text-muted-foreground">
          Net worth appears once an account has a balance.
        </p>
      )}
    </div>
  );
}

/** Income, spending and net worth over the period chosen. */
export function OverTime({
  today,
  cashflow,
  netWorth,
}: {
  today: string;
  cashflow: ApiMonthlyCashflow[];
  netWorth: ApiNetWorthPoint[];
}) {
  const [period, setPeriod] = useState<PeriodMonths>(DEFAULT_PERIOD_MONTHS);
  const months = recentMonths(today, period);

  return (
    <section aria-labelledby="trends-heading" className="mt-8 border-t border-border pt-8">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 pb-6">
        <h2 id="trends-heading" className="text-base/7 font-semibold text-foreground">
          Over time
        </h2>
        <SegmentedControl
          label="Period"
          value={String(period) as `${PeriodMonths}`}
          options={PERIOD_OPTIONS}
          onValueChange={(value) => setPeriod(Number(value) as PeriodMonths)}
        />
      </div>
      <div className="grid grid-cols-1 gap-x-16 gap-y-12 lg:grid-cols-2">
        <CashflowChart rows={cashflowByMonth(cashflow, months)} />
        <NetWorthChart points={netWorthInMonths(netWorth, months)} months={months} />
      </div>
    </section>
  );
}
