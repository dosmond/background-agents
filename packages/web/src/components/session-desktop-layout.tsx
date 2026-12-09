"use client";

import type { ReactNode } from "react";

interface SessionDesktopLayoutProps {
  /** The session's header and banners, above the main column only. */
  header?: ReactNode;
  workspace: ReactNode;
  sidebar: ReactNode;
  changes: ReactNode | null;
}

/**
 * An open diff takes over the main column beside the details sidebar. The
 * timeline/terminal subtree stays mounted underneath, so scroll position and the
 * composer draft survive opening and closing it. The header spans only the main
 * column, so the sidebar runs the full height with its own top bar, as in editors.
 */
export function SessionDesktopLayout({
  header,
  workspace,
  sidebar,
  changes,
}: SessionDesktopLayoutProps) {
  return (
    <>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-clip">
        {header}
        <div className="flex min-h-0 min-w-0 flex-1 overflow-clip">
          <div hidden={Boolean(changes)} className="h-full min-h-0 min-w-0 flex-1 overflow-clip">
            {workspace}
          </div>
          {changes && <div className="h-full min-h-0 min-w-0 flex-1">{changes}</div>}
        </div>
      </div>
      {sidebar}
    </>
  );
}
