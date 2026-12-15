"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { findTimelineMatches, type TimelineFindMatch } from "@/lib/timeline-find";
import {
  clearFindHighlights,
  collectFindRanges,
  paintFindHighlights,
} from "@/lib/timeline-find-highlight";
import type { TimelineVirtualRow } from "@/lib/timeline-virtual-rows";

export function isFindShortcut(event: KeyboardEvent): boolean {
  return (
    event.code === "KeyF" &&
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    !event.shiftKey &&
    !event.isComposing
  );
}

/**
 * Find in a session. The timeline only mounts the rows near the screen, and folds a turn's work
 * away, so the browser's own find would miss most of the conversation. This looks through the
 * conversation itself, then opens and scrolls to each match.
 */
export function useTimelineFind({
  rows,
  containerRef,
  showMatch,
}: {
  rows: readonly TimelineVirtualRow[];
  containerRef: RefObject<HTMLElement | null>;
  /** Open whatever folds the match away and scroll its row into view. */
  showMatch: (match: TimelineFindMatch) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [requestedIndex, setRequestedIndex] = useState(0);
  // A fresh object per request, so choosing the same match again scrolls to it again.
  const [reveal, setReveal] = useState<{ index: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const showMatchRef = useRef(showMatch);
  showMatchRef.current = showMatch;

  const matches = useMemo(
    () => (isOpen ? findTimelineMatches(rows, query) : []),
    [isOpen, query, rows]
  );
  // The conversation can grow or shrink under an open search.
  const activeIndex = matches.length === 0 ? 0 : Math.min(requestedIndex, matches.length - 1);
  const active = matches[activeIndex] ?? null;

  const goTo = useCallback((index: number) => {
    setRequestedIndex(index);
    setReveal({ index });
  }, []);
  const next = useCallback(() => {
    if (matches.length > 0) goTo((activeIndex + 1) % matches.length);
  }, [activeIndex, goTo, matches.length]);
  const previous = useCallback(() => {
    if (matches.length > 0) goTo((activeIndex - 1 + matches.length) % matches.length);
  }, [activeIndex, goTo, matches.length]);
  const changeQuery = useCallback(
    (value: string) => {
      setQuery(value);
      goTo(0);
    },
    [goTo]
  );
  const close = useCallback(() => {
    setIsOpen(false);
    setReveal(null);
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isFindShortcut(event)) return;
      event.preventDefault();
      setIsOpen(true);
      const input = inputRef.current;
      if (input) {
        input.focus();
        input.select();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // The bar mounts when it opens, so focus once it has.
  useEffect(() => {
    if (!isOpen) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [isOpen]);

  // Moving to a match opens what folds it away; the scroll to the exact text happens in `paint`,
  // once the row has rendered.
  const pendingScrollRef = useRef(false);
  useEffect(() => {
    if (!reveal) return;
    const match = matches[Math.min(reveal.index, matches.length - 1)];
    if (!match) return;
    pendingScrollRef.current = true;
    showMatchRef.current(match);
    // `matches` is deliberately not a dependency: a new request alone moves the view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal]);

  const paint = useCallback(() => {
    const container = containerRef.current;
    if (!container || !isOpen || !query.trim()) {
      clearFindHighlights();
      return;
    }
    const ranges = collectFindRanges(container, query);
    let activeRange: Range | null = null;
    if (active) {
      const row = container.querySelector(`[data-index="${active.rowIndex}"]`);
      if (row) {
        const rowRanges = ranges.filter((range) => row.contains(range.startContainer));
        activeRange = rowRanges[Math.min(active.occurrence, rowRanges.length - 1)] ?? null;
      }
    }
    paintFindHighlights(ranges, activeRange);
    if (activeRange && pendingScrollRef.current) {
      pendingScrollRef.current = false;
      activeRange.startContainer.parentElement?.scrollIntoView?.({ block: "center" });
    }
  }, [active, containerRef, isOpen, query]);

  // Rows mount and unmount as the timeline scrolls, and text streams in: keep the marks current.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !isOpen) {
      clearFindHighlights();
      return;
    }
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        paint();
      });
    };
    schedule();
    const observer = new MutationObserver(schedule);
    observer.observe(container, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
      clearFindHighlights();
    };
  }, [containerRef, isOpen, paint]);

  return {
    isOpen,
    query,
    inputRef,
    matchCount: matches.length,
    activeIndex,
    changeQuery,
    next,
    previous,
    close,
  };
}
