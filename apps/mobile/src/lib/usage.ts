/**
 * Claude subscription usage, as the sessions screen shows it: the same rules as the web app's
 * usage rings (`packages/web/src/components/usage-rings.tsx`), without React Native imports so
 * they can be tested.
 */

import type { ProviderUsageResponse, ProviderUsageWindow } from "./api-types";

/** How often the rings refresh while the sessions screen is open and the app is in front. */
export const USAGE_POLL_INTERVAL_MS = 60_000;
/** At or above this percent a window reads as running low. */
export const USAGE_WARNING_PERCENT = 70;
/** At or above this percent a window reads as nearly exhausted. */
export const USAGE_CRITICAL_PERCENT = 90;

export type UsageLevel = "normal" | "warning" | "critical";

export function usageLevel(percent: number): UsageLevel {
  if (percent >= USAGE_CRITICAL_PERCENT) return "critical";
  if (percent >= USAGE_WARNING_PERCENT) return "warning";
  return "normal";
}

function roundedPercent(window: ProviderUsageWindow | null): number | null {
  return window ? Math.round(window.percent) : null;
}

/** "Claude usage: 62% of 5-hour limit used, 18% of weekly limit used", for screen readers. */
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

/** "62% used", or "Unknown" for a window the provider did not report. */
export function usagePercentText(window: ProviderUsageWindow | null): string {
  const percent = roundedPercent(window);
  return percent === null ? "Unknown" : `${percent}% used`;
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

/** The SVG dash pattern that draws `percent` of a ring of this radius. */
export function ringDashArray(radius: number, percent: number): string {
  const circumference = 2 * Math.PI * radius;
  const fraction = Math.min(100, Math.max(0, percent)) / 100;
  return `${circumference * fraction} ${circumference}`;
}

export type AvailableUsage = Extract<ProviderUsageResponse, { status: "available" }>;

/**
 * What the indicator shows: the latest reading, the last good reading while the provider is
 * briefly unavailable, or nothing (null) when no usable subscription is connected. `current` is
 * undefined before the first answer.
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
      return lastAvailable
        ? {
            usage: lastAvailable,
            notice: "Usage is temporarily unavailable; showing the last reading.",
          }
        : null;
  }
}
