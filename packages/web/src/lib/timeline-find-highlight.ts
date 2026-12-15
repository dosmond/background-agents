/** Marks the text in a row that find looks through: only what the event itself said. */
export const FIND_CONTENT_ATTRIBUTE = "data-find-content";

export const FIND_HIGHLIGHT_NAME = "session-find";
export const FIND_ACTIVE_HIGHLIGHT_NAME = "session-find-active";

function highlightRegistry(): HighlightRegistry | null {
  if (typeof CSS === "undefined" || !("highlights" in CSS) || typeof Highlight === "undefined") {
    return null;
  }
  return CSS.highlights;
}

/** The ranges of `query` (ignoring case) within the marked text under `root`, in reading order. */
export function collectFindRanges(root: Element, query: string): Range[] {
  const lowerQuery = query.toLowerCase();
  if (!lowerQuery.trim()) return [];

  const ranges: Range[] = [];
  for (const content of root.querySelectorAll(`[${FIND_CONTENT_ATTRIBUTE}]`)) {
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const haystack = (node.nodeValue ?? "").toLowerCase();
      let from = 0;
      for (;;) {
        const index = haystack.indexOf(lowerQuery, from);
        if (index < 0) break;
        const range = document.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + lowerQuery.length);
        ranges.push(range);
        from = index + lowerQuery.length;
      }
    }
  }
  return ranges;
}

/**
 * Highlights every range, and the active one apart from them. Returns whether the browser can
 * highlight at all; without it, find still moves between matches.
 */
export function paintFindHighlights(ranges: Range[], active: Range | null): boolean {
  const registry = highlightRegistry();
  if (!registry) return false;
  registry.set(FIND_HIGHLIGHT_NAME, new Highlight(...ranges.filter((range) => range !== active)));
  if (active) registry.set(FIND_ACTIVE_HIGHLIGHT_NAME, new Highlight(active));
  else registry.delete(FIND_ACTIVE_HIGHLIGHT_NAME);
  return true;
}

export function clearFindHighlights(): void {
  const registry = highlightRegistry();
  registry?.delete(FIND_HIGHLIGHT_NAME);
  registry?.delete(FIND_ACTIVE_HIGHLIGHT_NAME);
}
