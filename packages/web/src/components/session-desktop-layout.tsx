"use client";

import type { ReactNode } from "react";
import { Group as PanelGroup, Panel, Separator as PanelResizeHandle } from "react-resizable-panels";

const MAIN_PANEL_ID = "session-main";
const CANVAS_PANEL_ID = "session-canvas";

/** The design canvas beside the main column, and how much of their shared width it takes. */
export interface SessionCanvasSlot {
  pane: ReactNode;
  sizePercent: number;
  /** Called when someone drags the handle between the two, with the canvas's new share. */
  onResize: (sizePercent: number) => void;
}

interface SessionDesktopLayoutProps {
  /** The session's header and banners, above the main column only. */
  header?: ReactNode;
  workspace: ReactNode;
  sidebar: ReactNode;
  changes: ReactNode | null;
  canvas?: SessionCanvasSlot | null;
}

/**
 * An open diff takes over the main column beside the details sidebar. The
 * timeline/terminal subtree stays mounted underneath, so scroll position and the
 * composer draft survive opening and closing it. The header spans only the main
 * column, so the sidebar runs the full height with its own top bar, as in editors.
 *
 * An open canvas sits between the main column and the sidebar, behind a handle that
 * resizes the two. The main column keeps its place in the tree whether or not the
 * canvas is open, for the same reason.
 */
export function SessionDesktopLayout({
  header,
  workspace,
  sidebar,
  changes,
  canvas = null,
}: SessionDesktopLayoutProps) {
  return (
    <>
      <div className="min-h-0 min-w-0 flex-1 overflow-clip">
        <PanelGroup
          orientation="horizontal"
          id="session-canvas-split"
          style={{ overflow: "clip" }}
          onLayoutChanged={(layout, meta) => {
            const sizePercent = layout[CANVAS_PANEL_ID];
            if (canvas && meta.isUserInteraction && sizePercent !== undefined) {
              canvas.onResize(sizePercent);
            }
          }}
        >
          <Panel
            id={MAIN_PANEL_ID}
            defaultSize={canvas ? `${100 - canvas.sizePercent}%` : "100%"}
            minSize="30%"
            style={{ minWidth: 0, overflow: "clip" }}
          >
            <div className="flex h-full min-h-0 min-w-0 flex-col overflow-clip">
              {header}
              <div className="flex min-h-0 min-w-0 flex-1 overflow-clip">
                <div
                  hidden={Boolean(changes)}
                  className="h-full min-h-0 min-w-0 flex-1 overflow-clip"
                >
                  {workspace}
                </div>
                {changes && <div className="h-full min-h-0 min-w-0 flex-1">{changes}</div>}
              </div>
            </div>
          </Panel>
          {canvas && (
            <>
              <PanelResizeHandle
                aria-label="Resize the canvas"
                className="w-1.5 cursor-col-resize bg-border-muted transition-colors hover:bg-accent"
              />
              <Panel
                id={CANVAS_PANEL_ID}
                defaultSize={`${canvas.sizePercent}%`}
                minSize="25%"
                maxSize="70%"
                style={{ minWidth: 0, overflow: "clip" }}
              >
                {canvas.pane}
              </Panel>
            </>
          )}
        </PanelGroup>
      </div>
      {sidebar}
    </>
  );
}
