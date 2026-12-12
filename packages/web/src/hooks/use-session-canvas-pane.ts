"use client";

import { useCallback, useEffect, useState } from "react";

const DEFAULT_SESSION_CANVAS_PANE_OPEN = true;
/** The share of the width the pane takes beside the conversation until someone resizes it. */
export const DEFAULT_SESSION_CANVAS_PANE_SIZE_PERCENT = 50;
const SESSION_CANVAS_PANE_OPEN_STORAGE_KEY = "open-inspect-session-canvas-pane-open";
const SESSION_CANVAS_PANE_SIZE_STORAGE_KEY = "open-inspect-session-canvas-pane-size-percent";

function readSizePercent(): number {
  try {
    const stored = Number(localStorage.getItem(SESSION_CANVAS_PANE_SIZE_STORAGE_KEY));
    return stored > 0 && stored < 100 ? stored : DEFAULT_SESSION_CANVAS_PANE_SIZE_PERCENT;
  } catch {
    return DEFAULT_SESSION_CANVAS_PANE_SIZE_PERCENT;
  }
}

/**
 * Whether the canvas pane is open beside the conversation, and how much of the width it takes.
 * Both are remembered in this browser. The pane starts open, so the canvas shows up as soon as
 * a session has boards; closing it keeps it closed for later sessions too.
 */
export function useSessionCanvasPane() {
  const [isOpen, setIsOpen] = useState(DEFAULT_SESSION_CANVAS_PANE_OPEN);
  const [sizePercent, setSizePercent] = useState(DEFAULT_SESSION_CANVAS_PANE_SIZE_PERCENT);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(SESSION_CANVAS_PANE_OPEN_STORAGE_KEY);
      if (stored === "true" || stored === "false") setIsOpen(stored === "true");
    } catch {
      // Storage is optional; the pane keeps DEFAULT_SESSION_CANVAS_PANE_OPEN.
    }
    setSizePercent(readSizePercent());
  }, []);

  const setOpen = useCallback((next: boolean) => {
    setIsOpen(next);
    try {
      localStorage.setItem(SESSION_CANVAS_PANE_OPEN_STORAGE_KEY, String(next));
    } catch {
      // Continue with the in-memory preference when storage is unavailable.
    }
  }, []);

  const saveSizePercent = useCallback((next: number) => {
    setSizePercent(next);
    try {
      localStorage.setItem(SESSION_CANVAS_PANE_SIZE_STORAGE_KEY, String(next));
    } catch {
      // Continue with the in-memory size when storage is unavailable.
    }
  }, []);

  return { isOpen, setOpen, sizePercent, saveSizePercent };
}
