import { describe, expect, it } from "vitest";

import type { ProviderUsageResponse } from "./api-types";
import {
  formatResetsIn,
  ringDashArray,
  selectDisplayedUsage,
  usageLevel,
  usagePercentText,
  usageRingsLabel,
  type AvailableUsage,
} from "./usage";

const NOW = Date.parse("2026-12-11T12:00:00Z");

function available(fiveHour: number | null, sevenDay: number | null): AvailableUsage {
  return {
    status: "available",
    provider: "anthropic",
    fiveHour: fiveHour === null ? null : { percent: fiveHour, resetsAt: NOW + 3_600_000 },
    sevenDay: sevenDay === null ? null : { percent: sevenDay, resetsAt: null },
    fetchedAt: NOW,
  };
}

function unavailable(
  reason: Extract<ProviderUsageResponse, { status: "unavailable" }>["reason"]
): ProviderUsageResponse {
  return { status: "unavailable", provider: "anthropic", reason };
}

describe("usageLevel", () => {
  it("warns at 70% and turns critical at 90%", () => {
    expect(usageLevel(69.9)).toBe("normal");
    expect(usageLevel(70)).toBe("warning");
    expect(usageLevel(90)).toBe("critical");
  });
});

describe("usage text", () => {
  it("names both windows, rounding, and marks an unreported one", () => {
    expect(usageRingsLabel({ percent: 61.6, resetsAt: null }, null)).toBe(
      "Claude usage: 62% of 5-hour limit used, weekly limit unknown"
    );
    expect(usagePercentText({ percent: 18.2, resetsAt: null })).toBe("18% used");
    expect(usagePercentText(null)).toBe("Unknown");
  });

  it.each([
    [30_000, "in under a minute"],
    [45 * 60_000, "in 45m"],
    [2 * 3_600_000 + 14 * 60_000, "in 2h 14m"],
    [3 * 86_400_000 + 4 * 3_600_000, "in 3d 4h"],
    [-5_000, "in under a minute"],
  ])("formats a reset %i ms away as %s", (delta, expected) => {
    expect(formatResetsIn(NOW + delta, NOW)).toBe(expected);
  });
});

describe("ringDashArray", () => {
  it("draws the used fraction of the circumference, clamped", () => {
    const circumference = 2 * Math.PI * 10;
    expect(ringDashArray(10, 50)).toBe(`${circumference / 2} ${circumference}`);
    expect(ringDashArray(10, 140)).toBe(`${circumference} ${circumference}`);
    expect(ringDashArray(10, -1)).toBe(`0 ${circumference}`);
  });
});

describe("selectDisplayedUsage", () => {
  it("hides without a usable subscription or before any reading", () => {
    expect(selectDisplayedUsage(unavailable("not_connected"), null)).toBeNull();
    expect(selectDisplayedUsage(unavailable("insufficient_scope"), available(1, 1))).toBeNull();
    expect(selectDisplayedUsage(undefined, null)).toBeNull();
    expect(selectDisplayedUsage(unavailable("upstream_error"), null)).toBeNull();
  });

  it("shows the latest reading", () => {
    const usage = available(40, 10);
    expect(selectDisplayedUsage(usage, null)).toEqual({ usage, notice: null });
  });

  it("keeps the last reading through a transient failure", () => {
    const last = available(40, 10);
    expect(selectDisplayedUsage(unavailable("rate_limited"), last)).toEqual({
      usage: last,
      notice: expect.stringContaining("temporarily"),
    });
  });

  it("asks for a reconnect when the credential stopped working", () => {
    expect(selectDisplayedUsage(unavailable("reconnect_required"), available(1, 1))).toEqual({
      usage: null,
      notice: expect.stringContaining("Reconnect"),
    });
  });
});
