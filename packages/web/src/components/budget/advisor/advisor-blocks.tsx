import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import type {
  AdvisorBlock,
  AdvisorCategoryComparisonBlock,
  AdvisorSpendingByDayBlock,
  AdvisorTransactionsBlock,
} from "@open-inspect/budget-advisor/api-types";
import {
  formatCents,
  formatDayMonth,
  formatDifference,
  formatMonthName,
  formatWholeCents,
} from "@/lib/budget-format";
import { spendingByDayChart } from "@/lib/budget-advisor";

function Card({
  title,
  link,
  children,
}: {
  title: string;
  link: { href: string; label: string };
  children: ReactNode;
}) {
  return (
    <section className="rounded-lg border border-border-muted bg-card p-4">
      <div className="flex items-baseline justify-between gap-4 pb-4 text-sm/6">
        <h3 className="min-w-0 truncate font-medium text-foreground">{title}</h3>
        <Link href={link.href} className="shrink-0 font-medium text-accent hover:underline">
          {link.label}
        </Link>
      </div>
      {children}
    </section>
  );
}

function at(vars: Record<string, string>): CSSProperties {
  return Object.fromEntries(Object.entries(vars).map(([key, value]) => [`--${key}`, value]));
}

export function SpendingByDay({ block }: { block: AdvisorSpendingByDayBlock }) {
  const chart = spendingByDayChart(block);
  const name = formatMonthName(block.month);
  const previousName = formatMonthName(block.previousMonth);
  const max = chart.ticks[0] ?? 0;
  const so = block.dailyCents.at(-1) ?? 0;
  const previousTotal = block.previousDailyCents.at(-1) ?? 0;
  const y = (tick: number) => `${max ? ((max - tick) / max) * 100 : 100}%`;

  return (
    <Card title={block.title} link={{ href: "/budget", label: "Open in Overview" }}>
      <figure className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2">
        <figcaption className="sr-only">
          Spending added up day by day: {name} so far against all of {previousName}
          {chart.projected ? `, with an estimate for the rest of ${name}` : ""}.
        </figcaption>
        <div className="relative w-12 text-xs/4 text-muted-foreground tabular-nums">
          {chart.ticks.map((tick) => (
            <span
              key={tick}
              className="absolute top-(--y) right-0 -translate-y-1/2"
              style={at({ y: y(tick) })}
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
              style={at({ y: y(tick) })}
            />
          ))}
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
            {chart.projected ? (
              <polyline
                points={chart.projected}
                vectorEffect="non-scaling-stroke"
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                strokeDasharray="1 5"
                className="stroke-chart-1"
              />
            ) : null}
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
            style={at({ x: `${chart.currentEnd.x}%`, y: `${chart.currentEnd.y}%` })}
          />
          {chart.projected && chart.projectedEnd && block.projectedCents !== null ? (
            <>
              <p
                className="absolute top-(--y) left-(--x) -translate-x-full -translate-y-full pr-2 pb-2 text-xs/4 whitespace-nowrap text-muted-foreground"
                style={at({ x: `${chart.currentEnd.x}%`, y: `${chart.currentEnd.y}%` })}
              >
                <span className="font-semibold text-foreground tabular-nums">
                  {formatWholeCents(so)}
                </span>{" "}
                so far
              </p>
              <p
                className="absolute top-(--y) right-0 -translate-y-full pb-2 text-xs/4 whitespace-nowrap text-muted-foreground"
                style={at({ y: `${chart.projectedEnd.y}%` })}
              >
                <span className="font-semibold text-foreground tabular-nums">
                  About {formatWholeCents(block.projectedCents)}
                </span>{" "}
                estimated
              </p>
              <p
                className="absolute top-(--y) right-0 pt-3 text-xs/4 whitespace-nowrap text-muted-foreground max-sm:hidden"
                style={at({ y: `${chart.previousEnd.y}%` })}
              >
                <span className="font-semibold text-foreground tabular-nums">
                  {formatWholeCents(previousTotal)}
                </span>{" "}
                {previousName}
              </p>
            </>
          ) : (
            <>
              <p
                className="absolute top-(--y) left-(--x) -translate-y-full pb-3 pl-2 text-xs/4 whitespace-nowrap text-muted-foreground"
                style={at({ x: `${chart.currentEnd.x}%`, y: `${chart.currentEnd.y}%` })}
              >
                <span className="font-semibold text-foreground tabular-nums">
                  {formatWholeCents(so)}
                </span>
                <span className="max-sm:hidden"> {name}</span>
              </p>
              <p
                className="absolute top-(--y) right-0 -translate-y-full pb-2 text-xs/4 whitespace-nowrap text-muted-foreground"
                style={at({ y: `${chart.previousEnd.y}%` })}
              >
                <span className="font-semibold text-foreground tabular-nums">
                  {formatWholeCents(previousTotal)}
                </span>{" "}
                {previousName}
              </p>
            </>
          )}
        </div>
        <div />
        <div className="relative h-4 text-xs/4 text-muted-foreground tabular-nums">
          {chart.days.map(({ day, x }) => (
            <span
              key={day}
              className="absolute left-(--x) -translate-x-1/2"
              style={at({ x: `${x}%` })}
            >
              {day}
            </span>
          ))}
        </div>
      </figure>
    </Card>
  );
}

export function CategoryComparison({ block }: { block: AdvisorCategoryComparisonBlock }) {
  return (
    <div>
      <h3 className="text-sm/6 font-medium text-foreground">{block.title}</h3>
      <table className="w-full text-sm/6">
        <thead>
          <tr className="border-b border-border text-left text-muted-foreground">
            <th scope="col" className="py-2 pr-4 font-normal whitespace-nowrap">
              Category
            </th>
            <th scope="col" className="py-2 pr-4 text-right font-normal whitespace-nowrap">
              {block.periodLabel}
            </th>
            <th
              scope="col"
              className="py-2 pr-4 text-right font-normal whitespace-nowrap max-sm:hidden"
            >
              {block.comparedLabel}
            </th>
            <th scope="col" className="py-2 text-right font-normal whitespace-nowrap">
              Difference
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border-muted">
          {block.rows.map((row) => (
            <tr key={row.category}>
              <td className="py-2.5 pr-4 font-medium text-foreground">{row.category}</td>
              <td className="py-2.5 pr-4 text-right text-foreground tabular-nums">
                {formatWholeCents(row.cents)}
              </td>
              <td className="py-2.5 pr-4 text-right text-muted-foreground tabular-nums max-sm:hidden">
                {formatWholeCents(row.comparedCents)}
              </td>
              <td className="py-2.5 text-right text-foreground tabular-nums">
                {formatDifference(row.cents - row.comparedCents)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Transactions({ block }: { block: AdvisorTransactionsBlock }) {
  const counted = `${block.count.toLocaleString("en-US")} ${block.count === 1 ? "transaction" : "transactions"}`;
  const label =
    block.count > block.items.length ? `Newest ${block.items.length} of ${counted}` : counted;
  return (
    <Card
      title={block.title}
      link={{
        href: `/budget/transactions${block.query ? `?${block.query}` : ""}`,
        label: "Open in Transactions",
      }}
    >
      {block.items.length === 0 ? (
        <p className="text-sm/6 text-muted-foreground">No transactions match.</p>
      ) : (
        <table className="w-full text-sm/6">
          <thead className="sr-only">
            <tr>
              <th scope="col">Transaction</th>
              <th scope="col">Category</th>
              <th scope="col">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-muted">
            {block.items.map((item, index) => (
              <tr key={`${item.postedDate}-${index}`}>
                <td className="w-full max-w-0 py-2.5 pr-4">
                  <p className="truncate font-medium text-foreground">{item.merchant}</p>
                  <p className="truncate text-muted-foreground">
                    {formatDayMonth(item.postedDate)} · {item.accountName}
                  </p>
                </td>
                <td className="py-2.5 pr-4 align-top whitespace-nowrap text-muted-foreground max-sm:hidden">
                  {item.category}
                </td>
                <td className="py-2.5 text-right align-top whitespace-nowrap text-foreground tabular-nums">
                  {formatCents(item.amountCents)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-border">
              <td colSpan={2} className="pt-2.5 text-muted-foreground max-sm:hidden">
                {label}
              </td>
              <td className="pt-2.5 text-muted-foreground sm:hidden">{label}</td>
              <td className="pt-2.5 text-right font-medium whitespace-nowrap text-foreground tabular-nums">
                {formatCents(block.totalCents)}
              </td>
            </tr>
          </tfoot>
        </table>
      )}
    </Card>
  );
}

export function AdvisorBlockView({ block }: { block: AdvisorBlock }) {
  switch (block.kind) {
    case "spending_by_day":
      return <SpendingByDay block={block} />;
    case "category_comparison":
      return <CategoryComparison block={block} />;
    case "transactions":
      return <Transactions block={block} />;
  }
}
