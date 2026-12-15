export interface Stat {
  label: string;
  value: string;
  detail: string | null;
}

/** Three figures in a row of cells, as on the boards. */
export function StatStrip({ stats }: { stats: Stat[] }) {
  return (
    <dl className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-border-muted bg-border-muted sm:grid-cols-3">
      {stats.map((stat) => (
        <div key={stat.label} className="flex min-w-0 flex-col bg-background px-4 py-3.5">
          <dt className="truncate text-xs text-muted-foreground">{stat.label}</dt>
          <dd className="mt-1 text-2xl font-semibold tracking-tight text-foreground tabular-nums">
            {stat.value}
          </dd>
          {stat.detail ? (
            <dd className="mt-0.5 truncate text-xs text-muted-foreground">{stat.detail}</dd>
          ) : null}
        </div>
      ))}
    </dl>
  );
}
