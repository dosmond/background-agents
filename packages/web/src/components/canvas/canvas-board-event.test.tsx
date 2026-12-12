// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ToolCallItemProps } from "@/components/tool-call-item";
import { getToolRenderer } from "@/components/tool-call-renderers";
import { SessionCanvasProvider } from "@/lib/session-canvas";
import { CanvasBoardEvent } from "./canvas-board-event";

afterEach(cleanup);

type ToolCallEvent = ToolCallItemProps["event"];

function saveBoard(overrides: Partial<ToolCallEvent> = {}): ToolCallEvent {
  return {
    type: "tool_call",
    tool: "save-canvas-board",
    args: { path: "/tmp/canvas/settings.html", name: "Settings" },
    callId: "call-1",
    messageId: "message-1",
    sandboxId: "sandbox-1",
    status: "completed",
    output: "Saved board b1 (version 2): Settings · Empty state\nShown 1440x900 at (0, 0).",
    timestamp: 1,
    ...overrides,
  };
}

function renderCard(event: ToolCallEvent, onOpen = vi.fn()) {
  render(
    <SessionCanvasProvider onOpen={onOpen}>
      <CanvasBoardEvent event={event} isExpanded={false} onToggle={vi.fn()} showTime={false} />
    </SessionCanvasProvider>
  );
  return onOpen;
}

describe("CanvasBoardEvent", () => {
  it("names the saved board and its version from the call's result", () => {
    renderCard(saveBoard());

    const card = screen.getByRole("button", { name: "Open Settings · Empty state on the canvas" });
    expect(card).toHaveTextContent("Drew Settings · Empty state v2");
  });

  it("opens the canvas on the board it names", () => {
    const onOpen = renderCard(saveBoard());

    fireEvent.click(screen.getByRole("button"));

    expect(onOpen).toHaveBeenCalledWith("b1");
  });

  it("leaves the version off a board's first save", () => {
    renderCard(saveBoard({ output: "Saved board b1 (version 1): Settings" }));

    expect(screen.getByRole("button")).toHaveTextContent(/^Drew SettingsOpen$/);
  });

  it("shows a board still being drawn by the name in the call, and opens nothing", () => {
    renderCard(saveBoard({ status: "running", output: undefined }));

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText("Settings")).toBeInTheDocument();
    expect(screen.getByText(/Drawing/)).toBeInTheDocument();
  });

  it("is only a record of the board outside a session page", () => {
    render(<CanvasBoardEvent event={saveBoard()} isExpanded={false} onToggle={vi.fn()} />);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText("Settings · Empty state")).toBeInTheDocument();
  });
});

describe("the save-canvas-board renderer", () => {
  it("draws the card for a save", () => {
    expect(getToolRenderer(saveBoard())?.Item).toBe(CanvasBoardEvent);
  });

  it("leaves a failed, a truncated and a subagent's save as ordinary tool rows", () => {
    expect(getToolRenderer(saveBoard({ status: "error" }))).toBeUndefined();
    expect(
      getToolRenderer(saveBoard({ truncated: { fields: ["output"], originalBytes: 9 } }))
    ).toBeUndefined();
    expect(getToolRenderer(saveBoard({ isSubtask: true }))).toBeUndefined();
  });
});
