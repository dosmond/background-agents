"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";

interface SessionCanvasLinks {
  /** Open the session's canvas, zoomed to `boardId` when it is given. */
  openCanvas(boardId?: string): void;
}

const SessionCanvasContext = createContext<SessionCanvasLinks | null>(null);

/** Lets the canvas cards in the session timeline open the canvas on the board they name. */
export function SessionCanvasProvider({
  onOpen,
  children,
}: {
  onOpen: (boardId?: string) => void;
  children: ReactNode;
}) {
  const value = useMemo<SessionCanvasLinks>(() => ({ openCanvas: onOpen }), [onOpen]);
  return <SessionCanvasContext.Provider value={value}>{children}</SessionCanvasContext.Provider>;
}

/** Null outside a session page, where a canvas card is only a record of what was drawn. */
export function useSessionCanvasLinks(): SessionCanvasLinks | null {
  return useContext(SessionCanvasContext);
}
