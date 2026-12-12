// @vitest-environment jsdom
/// <reference types="@testing-library/jest-dom" />

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import * as matchers from "@testing-library/jest-dom/matchers";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProviderUsageResponse } from "@open-inspect/shared/types/provider-usage";
import {
  ClaudeUsageIndicator,
  UsageRings,
  formatResetsIn,
  selectDisplayedUsage,
  usageLevel,
} from "./usage-rings";

expect.extend(matchers);

const mocks = vi.hoisted(() => ({ usage: undefined as ProviderUsageResponse | undefined }));
vi.mock("@/hooks/use-claude-usage", () => ({ useClaudeUsage: () => mocks.usage }));

afterEach(() => {
  cleanup();
  mocks.usage = undefined;
});

const NOW = Date.parse("2026-12-11T12:00:00Z");

function available(
  fiveHour: number | null,
  sevenDay: number | null
): Extract<ProviderUsageResponse, { status: "available" }> {
  return {
    status: "available",
    provider: "anthropic",
    fiveHour: fiveHour === null ? null : { percent: fiveHour, resetsAt: NOW + 2 * 3_600_000 },
    sevenDay: sevenDay === null ? null : { percent: sevenDay, resetsAt: null },
    fetchedAt: NOW,
  };
}

describe("UsageRings", () => {
  it("names both percentages for assistive technology", () => {
    render(
      <UsageRings
        fiveHour={{ percent: 61.6, resetsAt: null }}
        sevenDay={{ percent: 18, resetsAt: null }}
      />
    );
    expect(
      screen.getByRole("img", {
        name: "Claude usage: 62% of 5-hour limit used, 18% of weekly limit used",
      })
    ).toBeInTheDocument();
  });

  it("draws only the track for a window the provider did not report", () => {
    const { container } = render(
      <UsageRings fiveHour={{ percent: 95, resetsAt: null }} sevenDay={null} />
    );
    expect(screen.getByRole("img")).toHaveAccessibleName(
      "Claude usage: 95% of 5-hour limit used, weekly limit unknown"
    );
    const arcs = container.querySelectorAll("[data-usage-level]");
    expect(arcs).toHaveLength(1);
    expect(arcs[0]).toHaveAttribute("data-usage-level", "critical");
  });

  it("shifts level as usage gets high", () => {
    expect(usageLevel(10)).toBe("normal");
    expect(usageLevel(70)).toBe("warning");
    expect(usageLevel(90)).toBe("critical");
  });
});

describe("formatResetsIn", () => {
  it.each([
    [30_000, "in under a minute"],
    [45 * 60_000, "in 45m"],
    [2 * 3_600_000, "in 2h"],
    [2 * 3_600_000 + 14 * 60_000, "in 2h 14m"],
    [3 * 86_400_000 + 4 * 3_600_000, "in 3d 4h"],
    [-5_000, "in under a minute"],
  ])("formats %i ms as %s", (delta, expected) => {
    expect(formatResetsIn(NOW + delta, NOW)).toBe(expected);
  });
});

describe("selectDisplayedUsage", () => {
  it("hides without a usable subscription", () => {
    for (const reason of ["not_connected", "insufficient_scope"] as const) {
      expect(
        selectDisplayedUsage({ status: "unavailable", provider: "anthropic", reason }, null)
      ).toBeNull();
    }
    expect(selectDisplayedUsage(undefined, null)).toBeNull();
  });

  it("keeps the last reading through a transient failure", () => {
    const last = available(40, 10);
    expect(
      selectDisplayedUsage(
        { status: "unavailable", provider: "anthropic", reason: "rate_limited" },
        last
      )
    ).toMatchObject({ usage: last, notice: expect.stringContaining("temporarily") });
  });
});

describe("ClaudeUsageIndicator", () => {
  it("renders nothing when no subscription is connected", () => {
    mocks.usage = { status: "unavailable", provider: "anthropic", reason: "not_connected" };
    const { container } = render(<ClaudeUsageIndicator />);
    expect(container).toBeEmptyDOMElement();
  });

  it("opens a popover with percentages and reset times", async () => {
    mocks.usage = available(62, 18);
    render(<ClaudeUsageIndicator />);
    const trigger = screen.getByRole("button", {
      name: "Claude usage: 62% of 5-hour limit used, 18% of weekly limit used",
    });
    fireEvent.click(trigger);
    expect(await screen.findByText("Session (5 hours)")).toBeInTheDocument();
    expect(screen.getByText("62% used")).toBeInTheDocument();
    expect(screen.getByText("18% used")).toBeInTheDocument();
    expect(screen.getByText(/^Resets in /)).toBeInTheDocument();
    expect(screen.queryByText(/from rate-limit headers/)).not.toBeInTheDocument();
  });

  it("adds a row for each model's weekly limit", async () => {
    mocks.usage = {
      ...available(10, 28),
      modelWeekly: [{ model: "Fable", percent: 4, resetsAt: null }],
    };
    render(<ClaudeUsageIndicator />);
    fireEvent.click(screen.getByRole("button", { name: /Claude usage/ }));
    expect(await screen.findByText("Weekly · Fable")).toBeInTheDocument();
    expect(screen.getByText("4% used")).toBeInTheDocument();
  });

  it("notes a reading taken from rate-limit headers", async () => {
    mocks.usage = { ...available(30, 5), source: "rate_limit_headers" };
    render(<ClaudeUsageIndicator />);
    fireEvent.click(screen.getByRole("button", { name: /Claude usage/ }));
    expect(await screen.findByText(/from rate-limit headers/)).toBeInTheDocument();
  });

  it("asks for a reconnect when the credential is no longer usable", async () => {
    mocks.usage = { status: "unavailable", provider: "anthropic", reason: "reconnect_required" };
    render(<ClaudeUsageIndicator />);
    fireEvent.click(screen.getByRole("button", { name: "Claude usage unavailable" }));
    expect(await screen.findByText(/Reconnect your Claude account/)).toBeInTheDocument();
  });
});
