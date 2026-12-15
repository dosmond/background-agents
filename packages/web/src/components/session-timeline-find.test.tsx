// @vitest-environment jsdom
/// <reference types="@testing-library/jest-dom" />

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as matchers from "@testing-library/jest-dom/matchers";
import type { SandboxEvent } from "@/types/session";
import { SessionTimeline } from "./session-timeline";

expect.extend(matchers);

const baseTimelineProps = {
  sessionId: "session-1",
  currentParticipantId: null,
  participantProfiles: {},
  isProcessing: false,
  showSkeleton: false,
  onLoadOlder: () => {},
  onOpenMedia: () => {},
} as const;

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    }
  );
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const events: SandboxEvent[] = [
  { type: "user_message", content: "Update the dependency", messageId: "m1", timestamp: 100 },
  {
    type: "token",
    messageId: "m1",
    content: "I will inspect the lockfile before updating it.",
    sandboxId: "s1",
    timestamp: 101,
  },
  { type: "context_compacted", messageId: "m1", sandboxId: "s1", timestamp: 102 },
  {
    type: "token",
    messageId: "m1",
    content: "The dependency is updated.",
    sandboxId: "s1",
    timestamp: 188,
  },
  { type: "execution_complete", messageId: "m1", success: true, sandboxId: "s1", timestamp: 189 },
];

function openFind() {
  fireEvent.keyDown(window, { code: "KeyF", key: "f", ctrlKey: true });
  return screen.getByRole("textbox", { name: "Find in session" });
}

describe("find in a session", () => {
  it("opens on Cmd/Ctrl+F in place of the browser's find, and closes on Escape", async () => {
    render(<SessionTimeline {...baseTimelineProps} events={events} />);
    expect(screen.queryByRole("search")).not.toBeInTheDocument();

    const prevented = !fireEvent.keyDown(window, { code: "KeyF", key: "f", metaKey: true });
    expect(prevented).toBe(true);
    const input = screen.getByRole("textbox", { name: "Find in session" });
    expect(input).toHaveFocus();

    await userEvent.type(input, "{Escape}");
    expect(screen.queryByRole("search")).not.toBeInTheDocument();
  });

  it("counts matches and moves between them", async () => {
    render(<SessionTimeline {...baseTimelineProps} events={events} />);
    const input = openFind();

    await userEvent.type(input, "dependency");
    expect(screen.getByRole("status", { name: "" })).toHaveTextContent("1 of 2");

    await userEvent.type(input, "{Enter}");
    expect(screen.getByRole("status", { name: "" })).toHaveTextContent("2 of 2");

    await userEvent.type(input, "{Enter}");
    expect(screen.getByRole("status", { name: "" })).toHaveTextContent("1 of 2");

    await userEvent.type(input, "{Shift>}{Enter}{/Shift}");
    expect(screen.getByRole("status", { name: "" })).toHaveTextContent("2 of 2");
  });

  it("says when nothing matches", async () => {
    render(<SessionTimeline {...baseTimelineProps} events={events} />);
    await userEvent.type(openFind(), "zebra");

    expect(screen.getByText("No results")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next match" })).toBeDisabled();
  });

  it("opens the folded work that holds the match", async () => {
    render(<SessionTimeline {...baseTimelineProps} events={events} />);
    const disclosure = screen.getByRole("button", { name: /Worked for/ });
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(/inspect the lockfile/)).not.toBeInTheDocument();

    await userEvent.type(openFind(), "lockfile");

    expect(disclosure).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/inspect the lockfile/)).toBeInTheDocument();
  });
});
