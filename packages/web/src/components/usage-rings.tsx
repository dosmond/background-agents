"use client";

import { useEffect, useState } from "react";
import type {
  ProviderUsageResponse,
  ProviderUsageWindow,
} from "@open-inspect/shared/types/provider-usage";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useClaudeUsage } from "@/hooks/use-claude-usage";
import { cn } from "@/lib/utils";

/** At or above this percent a window reads as running low. */
export const USAGE_WARNING_PERCENT = 70;
/** At or above this percent a window reads as nearly exhausted. */
export const USAGE_CRITICAL_PERCENT = 90;

type UsageLevel = "normal" | "warning" | "critical";

export function usageLevel(percent: number): UsageLevel {
  if (percent >= USAGE_CRITICAL_PERCENT) return "critical";
  if (percent >= USAGE_WARNING_PERCENT) return "warning";
  return "normal";
}

const LEVEL_TEXT_CLASS: Record<UsageLevel, string> = {
  normal: "text-foreground/65",
  warning: "text-warning",
  critical: "text-destructive",
};

function roundedPercent(window: ProviderUsageWindow | null): number | null {
  return window ? Math.round(window.percent) : null;
}

/** "62% of 5-hour limit used, 18% of weekly limit used", for assistive technology. */
export function usageRingsLabel(
  fiveHour: ProviderUsageWindow | null,
  sevenDay: ProviderUsageWindow | null
): string {
  const part = (window: ProviderUsageWindow | null, name: string) => {
    const percent = roundedPercent(window);
    return percent === null ? `${name} limit unknown` : `${percent}% of ${name} limit used`;
  };
  return `Claude usage: ${part(fiveHour, "5-hour")}, ${part(sevenDay, "weekly")}`;
}

/** "in 2h 14m", "in 3d 4h", "in under a minute". */
export function formatResetsIn(resetsAt: number, now: number): string {
  const minutes = Math.max(0, Math.floor((resetsAt - now) / 60_000));
  if (minutes < 1) return "in under a minute";
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  if (days > 0) return hours > 0 ? `in ${days}d ${hours}h` : `in ${days}d`;
  if (hours > 0) return mins > 0 ? `in ${hours}h ${mins}m` : `in ${hours}h`;
  return `in ${mins}m`;
}

function Ring({
  radius,
  strokeWidth,
  window,
}: {
  radius: number;
  strokeWidth: number;
  window: ProviderUsageWindow | null;
}) {
  const circumference = 2 * Math.PI * radius;
  const fraction = window ? window.percent / 100 : 0;
  return (
    <>
      <circle
        cx={16}
        cy={16}
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        className="text-foreground/10"
      />
      {window && fraction > 0 && (
        <circle
          data-usage-level={usageLevel(window.percent)}
          cx={16}
          cy={16}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={`${circumference * fraction} ${circumference}`}
          transform="rotate(-90 16 16)"
          className={cn(
            "transition-[stroke-dasharray] duration-500 motion-reduce:transition-none",
            LEVEL_TEXT_CLASS[usageLevel(window.percent)]
          )}
        />
      )}
    </>
  );
}

/**
 * Two concentric usage rings: the outer for the five-hour session window, the
 * inner for the weekly window. Each fills clockwise from the top with the
 * percent used and shifts toward warning and destructive colors as it fills.
 */
export function UsageRings({
  fiveHour,
  sevenDay,
  className,
}: {
  fiveHour: ProviderUsageWindow | null;
  sevenDay: ProviderUsageWindow | null;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 32 32"
      role="img"
      aria-label={usageRingsLabel(fiveHour, sevenDay)}
      className={cn("size-6", className)}
    >
      <Ring radius={13} strokeWidth={3} window={fiveHour} />
      <Ring radius={7.5} strokeWidth={3} window={sevenDay} />
    </svg>
  );
}

function UsageRow({
  label,
  window,
  now,
  showWeekday,
}: {
  label: string;
  window: ProviderUsageWindow | null;
  now: number;
  showWeekday: boolean;
}) {
  const percent = roundedPercent(window);
  const resetsAt = window?.resetsAt ?? null;
  const absolute =
    resetsAt === null
      ? null
      : new Intl.DateTimeFormat(undefined, {
          ...(showWeekday ? { weekday: "short" } : {}),
          hour: "numeric",
          minute: "2-digit",
        }).format(resetsAt);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-xs font-medium text-foreground">{label}</span>
        <span
          className={cn(
            "text-xs tabular-nums",
            window ? LEVEL_TEXT_CLASS[usageLevel(window.percent)] : "text-muted-foreground"
          )}
        >
          {percent === null ? "Unknown" : `${percent}% used`}
        </span>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-foreground/10">
        {window && (
          <div
            className={cn(
              "h-full rounded-full bg-current",
              LEVEL_TEXT_CLASS[usageLevel(window.percent)]
            )}
            style={{ width: `${window.percent}%` }}
          />
        )}
      </div>
      {resetsAt !== null && (
        <span className="text-[11px] text-muted-foreground" title={absolute ?? undefined}>
          Resets {formatResetsIn(resetsAt, now)}
          {absolute ? ` · ${absolute}` : ""}
        </span>
      )}
    </div>
  );
}

type AvailableUsage = Extract<ProviderUsageResponse, { status: "available" }>;

/**
 * What the indicator shows: the latest reading, the last good reading while the provider
 * is briefly unavailable, or nothing when no usable subscription is connected.
 */
export function selectDisplayedUsage(
  current: ProviderUsageResponse | undefined,
  lastAvailable: AvailableUsage | null
): { usage: AvailableUsage | null; notice: string | null } | null {
  if (!current) return lastAvailable ? { usage: lastAvailable, notice: null } : null;
  if (current.status === "available") return { usage: current, notice: null };
  switch (current.reason) {
    case "not_connected":
    case "insufficient_scope":
      return null;
    case "reconnect_required":
      return { usage: null, notice: "Reconnect your Claude account in Settings to see usage." };
    case "rate_limited":
    case "upstream_error":
      return {
        usage: lastAvailable,
        notice: "Usage is temporarily unavailable; showing the last reading.",
      };
  }
}

/**
 * The compact indicator for the navigation rail and the mobile drawer: the rings
 * as a button whose popover gives percentages and reset times. Renders nothing
 * without a connected Claude subscription that reports usage.
 */
export function ClaudeUsageIndicator({ side = "right" }: { side?: "right" | "top" }) {
  const current = useClaudeUsage();
  const [lastAvailable, setLastAvailable] = useState<AvailableUsage | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (current?.status === "available") setLastAvailable(current);
  }, [current]);

  const displayed = selectDisplayedUsage(current, lastAvailable);
  if (!displayed) return null;
  const { usage, notice } = displayed;
  const fiveHour = usage?.fiveHour ?? null;
  const sevenDay = usage?.sevenDay ?? null;
  const label = notice && !usage ? "Claude usage unavailable" : usageRingsLabel(fiveHour, sevenDay);

  return (
    <Popover onOpenChange={(open) => open && setNow(Date.now())}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          title={label}
          className="flex size-9 items-center justify-center rounded-[10px] text-muted-foreground outline-hidden transition-colors hover:bg-foreground/[0.07] focus-visible:ring-1 focus-visible:ring-ring"
        >
          <UsageRings fiveHour={fiveHour} sevenDay={sevenDay} className="pointer-events-none" />
        </button>
      </PopoverTrigger>
      <PopoverContent side={side} align="end" className="w-60 p-3">
        <div className="flex flex-col gap-3">
          <div className="text-xs font-semibold text-foreground">Claude usage</div>
          {usage && (
            <>
              <UsageRow label="Session (5 hours)" window={fiveHour} now={now} showWeekday={false} />
              <UsageRow label="Weekly" window={sevenDay} now={now} showWeekday />
              {usage.modelWeekly?.map((window) => (
                <UsageRow
                  key={window.model}
                  label={`Weekly · ${window.model}`}
                  window={window}
                  now={now}
                  showWeekday
                />
              ))}
            </>
          )}
          {notice && <p className="text-[11px] text-muted-foreground">{notice}</p>}
          {usage && (
            <p className="text-[11px] text-secondary-foreground">
              Updated{" "}
              {new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(
                usage.fetchedAt
              )}
              {usage.source === "rate_limit_headers" ? " · from rate-limit headers" : ""}
            </p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
