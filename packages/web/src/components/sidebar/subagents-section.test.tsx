// @vitest-environment jsdom
/// <reference types="@testing-library/jest-dom" />

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as matchers from "@testing-library/jest-dom/matchers";
import type { SandboxEvent } from "@/types/session";
import { SubagentsSection } from "./subagents-section";

expect.extend(matchers);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const NOW = 1_700_000_100_000;

function report(
  taskCallId: string,
  overrides: Partial<Extract<SandboxEvent, { type: "subagent" }>> = {}
): SandboxEvent {
  return {
    type: "subagent",
    sandboxId: "sandbox-1",
    messageId: "message-1",
    taskCallId,
    phase: "started",
    status: "running",
    startedAtMs: NOW - 65_000,
    timestamp: 1,
    ...overrides,
  };
}

describe("SubagentsSection", () => {
  it("renders nothing without subagents", () => {
    const { container } = render(<SubagentsSection events={[]} isProcessing />);
    expect(container).toBeEmptyDOMElement();
  });

  it("lists running subagents first with a live indicator and ticking elapsed time", () => {
    vi.useFakeTimers({ now: NOW });
    render(
      <SubagentsSection
        isProcessing
        events={[
          report("done", {
            phase: "finished",
            status: "completed",
            description: "Summarize the logs",
            durationMs: 4_000,
          }),
          report("live", {
            phase: "progress",
            description: "Map the auth flow",
            subagentType: "Explore",
            toolUses: 3,
            lastToolName: "Grep",
          }),
        ]}
      />
    );

    expect(screen.getByRole("heading", { name: "Subagents" })).toBeInTheDocument();
    expect(screen.getByText("1 running")).toBeInTheDocument();
    const [first, second] = screen.getAllByRole("listitem");
    expect(within(first).getByText("Map the auth flow")).toBeInTheDocument();
    expect(within(first).getByTestId("subagent-live-indicator")).toBeInTheDocument();
    expect(within(first).getByText("1m 05s")).toBeInTheDocument();
    expect(within(first).getByText("3 tools · Grep")).toBeInTheDocument();
    expect(within(first).getByText("Explore")).toBeInTheDocument();

    expect(within(second).getByText("Summarize the logs")).toBeInTheDocument();
    expect(within(second).queryByTestId("subagent-live-indicator")).not.toBeInTheDocument();
    expect(within(second).getByText("done")).toBeInTheDocument();
    expect(within(second).getByText("4s")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(within(first).getByText("1m 07s")).toBeInTheDocument();
  });

  it("shows each finished status", () => {
    render(
      <SubagentsSection
        isProcessing={false}
        events={[
          report("a", { phase: "finished", status: "failed", description: "A" }),
          report("b", { phase: "finished", status: "stopped", description: "B" }),
        ]}
      />
    );
    expect(screen.getByText("2 finished")).toBeInTheDocument();
    expect(screen.getByText("failed")).toBeInTheDocument();
    expect(screen.getByText("stopped")).toBeInTheDocument();
  });

  it("reveals the chosen subagent's task", async () => {
    const onReveal = vi.fn();
    render(
      <SubagentsSection
        isProcessing
        onReveal={onReveal}
        events={[report("task-7", { messageId: "message-3", description: "Fix the test" })]}
      />
    );
    await userEvent.click(screen.getByRole("button", { name: /Fix the test/ }));
    expect(onReveal).toHaveBeenCalledExactlyOnceWith({
      messageId: "message-3",
      taskCallId: "task-7",
    });
  });
});
