// @vitest-environment jsdom

import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useClaudeUsage } from "./use-claude-usage";

const mocks = vi.hoisted(() => ({ canRead: true, fetch: vi.fn() }));
vi.mock("@/hooks/use-current-user-authorization", () => ({
  useCurrentUserAuthorization: () => ({ hasPermission: () => mocks.canRead }),
}));
vi.mock("@/lib/browser-api-fetch", () => ({ browserApiFetch: mocks.fetch }));

const LOCAL = {
  status: "available",
  provider: "anthropic",
  fiveHour: { percent: 8, resetsAt: 1 },
  sevenDay: { percent: 28, resetsAt: 2 },
  source: "usage_api",
  fetchedAt: 3,
} as const;
const SERVER = { status: "unavailable", provider: "anthropic", reason: "insufficient_scope" };

function wrapper({ children }: { children: ReactNode }) {
  return (
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>{children}</SWRConfig>
  );
}

function setDesktop(claudeUsage?: () => Promise<unknown>) {
  (window as unknown as { desktop?: unknown }).desktop = claudeUsage ? { claudeUsage } : undefined;
}

beforeEach(() => {
  mocks.canRead = true;
  mocks.fetch.mockReset().mockResolvedValue(Response.json(SERVER));
});

afterEach(() => {
  cleanup();
  setDesktop();
});

describe("useClaudeUsage", () => {
  it("uses the desktop app's reading when it has one", async () => {
    setDesktop(async () => LOCAL);
    const { result } = renderHook(() => useClaudeUsage(), { wrapper });
    await waitFor(() => expect(result.current).toEqual(LOCAL));
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("falls back to the server when the desktop app has none", async () => {
    setDesktop(async () => ({
      status: "unavailable",
      provider: "anthropic",
      reason: "not_connected",
    }));
    const { result } = renderHook(() => useClaudeUsage(), { wrapper });
    await waitFor(() => expect(result.current).toEqual(SERVER));
  });

  it("asks the desktop app even without permission to read the server's accounts", async () => {
    mocks.canRead = false;
    setDesktop(async () => LOCAL);
    const { result } = renderHook(() => useClaudeUsage(), { wrapper });
    await waitFor(() => expect(result.current).toEqual(LOCAL));
  });

  it("asks only the server in a browser", async () => {
    const { result } = renderHook(() => useClaudeUsage(), { wrapper });
    await waitFor(() => expect(result.current).toEqual(SERVER));
  });
});
