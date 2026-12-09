import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

/**
 * Dimmed text with a bright band sweeping across it, for work that is still running.
 * A masked window slides right while a full-brightness copy slides left inside it, so the
 * bright letters stay lined up with the dim ones.
 */
export function Shimmer({
  children,
  durationMs = 1600,
  className,
}: {
  children: string;
  durationMs?: number;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "relative inline-block text-[color-mix(in_oklab,var(--color-foreground)_40%,transparent)] motion-reduce:text-muted-foreground",
        className
      )}
      style={
        {
          "--spread": `${children.length * 2}px`,
          "--shimmer-duration": `${durationMs}ms`,
        } as CSSProperties
      }
    >
      {children}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 animate-shimmer-window overflow-hidden [mask-image:linear-gradient(90deg,#0000_calc(50%-var(--spread)),#000,#0000_calc(50%+var(--spread)))] motion-reduce:hidden"
      >
        <span
          data-text={children}
          className="block size-full animate-shimmer-text whitespace-nowrap text-foreground before:content-[attr(data-text)]"
        />
      </span>
    </span>
  );
}
