"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Matches the slide below, with a little slack for the last frame. */
const CLOSE_UNMOUNT_DELAY_MS = 200;
/** Closing this soon after mounting is restoring a saved state, not a click; skip the slide. */
const RESTORE_WINDOW_MS = 300;

/**
 * Slides its content open and shut. Content mounts when opened and unmounts once the
 * closing slide ends, so collapsed content stays out of the page as before.
 */
export function Collapse({
  open,
  id,
  className,
  children,
}: {
  open: boolean;
  id?: string;
  className?: string;
  children: ReactNode;
}) {
  const [closing, setClosing] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  const mountedAtRef = useRef<number | null>(null);

  // Start the closing slide when `open` turns false (React's pattern for adjusting state
  // when a prop changes).
  if (wasOpen !== open) {
    setWasOpen(open);
    setClosing(!open);
  }

  useLayoutEffect(() => {
    mountedAtRef.current ??= Date.now();
    if (!closing) return;
    // A restore right after mounting closes before the next paint instead of sliding.
    const isRestore = Date.now() - mountedAtRef.current < RESTORE_WINDOW_MS;
    const timer = setTimeout(() => setClosing(false), CLOSE_UNMOUNT_DELAY_MS);
    if (isRestore) {
      clearTimeout(timer);
      setClosing(false);
    }
    return () => clearTimeout(timer);
  }, [closing]);

  return (
    <div
      id={id}
      className={cn(
        "grid transition-[grid-template-rows,opacity] duration-150 ease-out motion-reduce:transition-none starting:grid-rows-[0fr] starting:opacity-0",
        open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        className
      )}
    >
      <div className="min-h-0 overflow-hidden" inert={!open}>
        {open || closing ? children : null}
      </div>
    </div>
  );
}
