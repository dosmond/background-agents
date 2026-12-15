"use client";

import type { KeyboardEvent, RefObject } from "react";
import { ChevronDownIcon, ChevronUpIcon, SearchIcon, XIcon } from "@/components/ui/icons";

const BUTTON_CLASS_NAME =
  "shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground disabled:pointer-events-none disabled:opacity-40";

export function TimelineFindBar({
  inputRef,
  query,
  onQueryChange,
  matchCount,
  activeIndex,
  onNext,
  onPrevious,
  onClose,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  query: string;
  onQueryChange: (query: string) => void;
  matchCount: number;
  /** Zero-based; meaningful only while there are matches. */
  activeIndex: number;
  onNext: () => void;
  onPrevious: () => void;
  onClose: () => void;
}) {
  const hasQuery = query.trim().length > 0;
  const status = !hasQuery
    ? ""
    : matchCount === 0
      ? "No results"
      : `${activeIndex + 1} of ${matchCount}`;

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (event.shiftKey) onPrevious();
      else onNext();
    }
  };

  return (
    <div
      role="search"
      className="flex max-w-full items-center gap-1 rounded-lg border border-border bg-popover px-2 py-1 text-popover-foreground shadow-md"
    >
      <SearchIcon className="h-4 w-4 shrink-0 text-muted-foreground" />
      <input
        ref={inputRef}
        type="text"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder="Find in session"
        aria-label="Find in session"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        className="w-44 min-w-0 shrink bg-transparent px-1 py-0.5 text-sm text-foreground outline-none placeholder:text-muted-foreground/60"
      />
      <span
        role="status"
        aria-live="polite"
        className="min-w-[4.5rem] shrink-0 text-right text-xs tabular-nums text-muted-foreground"
      >
        {status}
      </span>
      <button
        type="button"
        onClick={onPrevious}
        disabled={matchCount === 0}
        className={BUTTON_CLASS_NAME}
        title="Previous match (Shift+Enter)"
        aria-label="Previous match"
      >
        <ChevronUpIcon className="h-4 w-4" />
      </button>
      <button
        type="button"
        onClick={onNext}
        disabled={matchCount === 0}
        className={BUTTON_CLASS_NAME}
        title="Next match (Enter)"
        aria-label="Next match"
      >
        <ChevronDownIcon className="h-4 w-4" />
      </button>
      <button
        type="button"
        onClick={onClose}
        className={BUTTON_CLASS_NAME}
        title="Close (Esc)"
        aria-label="Close find"
      >
        <XIcon className="h-4 w-4" />
      </button>
    </div>
  );
}
