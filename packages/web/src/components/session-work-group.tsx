"use client";

import type { ReactNode } from "react";
import { ChevronRightIcon } from "@/components/ui/icons";

function formatDuration(durationMs: number): string {
  const totalSeconds = Math.round(durationMs / 1000);
  if (totalSeconds < 1) return "less than a second";

  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours > 0 ? `${hours}h` : null, minutes > 0 ? `${minutes}m` : null, `${seconds}s`]
    .filter(Boolean)
    .join(" ");
}

export function SessionWorkGroup({
  durationMs,
  isExpanded,
  onToggle,
  children,
}: {
  durationMs: number;
  isExpanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const label = `Worked for ${formatDuration(durationMs)}`;

  return (
    <div className="py-1">
      <button
        type="button"
        aria-expanded={isExpanded}
        onClick={onToggle}
        className="flex min-w-0 items-center gap-1.5 py-1 text-left text-sm text-foreground/50 transition-colors duration-200 hover:text-foreground/80"
      >
        <span>{label}</span>
        <ChevronRightIcon
          className={`h-3.5 w-3.5 shrink-0 text-foreground/45 transition-transform duration-200 ${
            isExpanded ? "rotate-90" : ""
          }`}
        />
      </button>
      {isExpanded && (
        <div className="ml-[7px] mt-1 mb-2 space-y-1 border-l border-border/60 pl-3 animate-block-fade">
          {children}
        </div>
      )}
    </div>
  );
}
