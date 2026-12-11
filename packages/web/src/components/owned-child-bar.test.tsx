// @vitest-environment jsdom
/// <reference types="@testing-library/jest-dom" />

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as matchers from "@testing-library/jest-dom/matchers";
import type { ReactNode } from "react";
import { SWRConfig } from "swr";
import { TEST_MODELS } from "@open-inspect/shared/models";
import type { ChildSessionSummary } from "@open-inspect/shared/types/sessions";
import { OwnedChildBar, useAgentOwnedChild } from "./owned-child-bar";

expect.extend(matchers);

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function child(id: string, overrides: Partial<ChildSessionSummary> = {}): ChildSessionSummary {
  return {
    id,
    title: "Child",
    repoOwner: "owner",
    repoName: "repo",
    baseBranch: "main",
    status: "active",
    parentSessionId: "parent",
    spawnSource: "agent",
    environmentId: null,
    createdAt: 1,
    updatedAt: 2,
    harness: "opencode",
    model: TEST_MODELS.default,
    reasoningEffort: null,
    spawnDepth: 1,
    automationId: null,
    automationRunId: null,
    scmLogin: null,
    userId: null,
    totalCost: 0,
    activeDurationMs: 0,
    messageCount: 0,
    prCount: 0,
    ...overrides,
  };
}

function withChildren(children: ChildSessionSummary[]) {
  const fetcher = vi.fn(async () => ({ children }));
  const wrapper = ({ children: content }: { children: ReactNode }) => (
    <SWRConfig value={{ fetcher, provider: () => new Map(), revalidateOnFocus: false }}>
      {content}
    </SWRConfig>
  );
  return { fetcher, wrapper };
}

describe("useAgentOwnedChild", () => {
  it.each([
    { kind: "owned" as const, owned: true },
    { kind: undefined, owned: true },
    { kind: "handoff" as const, owned: false },
  ])("reads $kind from the parent's child list as owned=$owned", async ({ kind, owned }) => {
    const { fetcher, wrapper } = withChildren([child("child-1", { childKind: kind })]);
    const { result } = renderHook(() => useAgentOwnedChild("child-1", "parent"), { wrapper });
    await waitFor(() => expect(fetcher).toHaveBeenCalledWith("/api/sessions/parent/children"));
    await waitFor(() => expect(result.current).toBe(owned));
  });

  it("does not look anything up for a session without a parent", () => {
    const { fetcher, wrapper } = withChildren([]);
    const { result } = renderHook(() => useAgentOwnedChild("session", null), { wrapper });
    expect(result.current).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("OwnedChildBar", () => {
  it("offers taking over as the main action and messaging anyway as the other", async () => {
    const onMessageAnyway = vi.fn();
    render(
      <OwnedChildBar
        sessionId="child-1"
        parentSessionId="parent"
        onMessageAnyway={onMessageAnyway}
      />
    );

    expect(screen.getByRole("region", { name: "Agent-owned session" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Message anyway" }));
    expect(onMessageAnyway).toHaveBeenCalledOnce();
  });

  it("takes the child over through the API", async () => {
    const fetch = vi.fn(async () =>
      Response.json({ sessionId: "child-1", childKind: "handoff", changed: true })
    );
    vi.stubGlobal("fetch", fetch);
    render(
      <OwnedChildBar sessionId="child-1" parentSessionId="parent" onMessageAnyway={vi.fn()} />
    );

    await userEvent.click(screen.getByRole("button", { name: "Take over" }));

    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(fetch).toHaveBeenCalledWith(
      "/api/sessions/child-1/take-over",
      expect.objectContaining({ method: "POST" })
    );
  });

  it("reports a failed take-over", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ error: "Forbidden" }, { status: 403 }))
    );
    render(
      <OwnedChildBar sessionId="child-1" parentSessionId="parent" onMessageAnyway={vi.fn()} />
    );

    await userEvent.click(screen.getByRole("button", { name: "Take over" }));

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: "Take over" })).toBeEnabled();
  });
});
