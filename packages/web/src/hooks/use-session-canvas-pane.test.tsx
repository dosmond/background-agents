// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SESSION_CANVAS_PANE_SIZE_PERCENT,
  useSessionCanvasPane,
} from "./use-session-canvas-pane";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("useSessionCanvasPane", () => {
  it("starts open at the default width", () => {
    const { result } = renderHook(() => useSessionCanvasPane());

    expect(result.current.isOpen).toBe(true);
    expect(result.current.sizePercent).toBe(DEFAULT_SESSION_CANVAS_PANE_SIZE_PERCENT);
  });

  it("remembers that the pane was closed, and how wide it was", async () => {
    const first = renderHook(() => useSessionCanvasPane());
    act(() => {
      first.result.current.setOpen(false);
      first.result.current.saveSizePercent(35);
    });
    first.unmount();

    const second = renderHook(() => useSessionCanvasPane());

    await waitFor(() => expect(second.result.current.isOpen).toBe(false));
    expect(second.result.current.sizePercent).toBe(35);
  });

  it("ignores a stored width that is not a share of the room", async () => {
    localStorage.setItem("open-inspect-session-canvas-pane-size-percent", "250");

    const { result } = renderHook(() => useSessionCanvasPane());

    await waitFor(() => expect(result.current.isOpen).toBe(true));
    expect(result.current.sizePercent).toBe(DEFAULT_SESSION_CANVAS_PANE_SIZE_PERCENT);
  });

  it("keeps working when browser storage is unavailable", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("Storage unavailable");
    });
    const { result } = renderHook(() => useSessionCanvasPane());

    act(() => result.current.setOpen(false));

    expect(result.current.isOpen).toBe(false);
  });
});
