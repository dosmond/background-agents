import type { SandboxEvent } from "@/types/session";
import type { FlatTimelineItem, TimelineItem } from "@/lib/timeline-items";
import type { TimelineVirtualRow } from "@/lib/timeline-virtual-rows";

/** One occurrence of the query in the conversation's text. */
export interface TimelineFindMatch {
  rowIndex: number;
  /** Which occurrence this is among the row's, in reading order. */
  occurrence: number;
  /** The turn's work group this text is folded into; it must be open to show the text. */
  workGroupMessageId?: string;
  /** The subagent task section this text is folded into; it must be open to show the text. */
  taskSectionKey?: string;
}

interface Folded {
  workGroupMessageId?: string;
  taskSectionKey?: string;
}

/** The text a person reads in an event: what find looks through. */
export function timelineEventFindText(event: SandboxEvent): string {
  switch (event.type) {
    case "user_message":
    case "token":
    case "reasoning":
      return event.content;
    case "tool_result":
    case "error":
      return event.error ?? "";
    case "warning":
      return event.message;
    case "execution_complete":
      return event.success === false ? (event.error ?? "") : "";
    default:
      return "";
  }
}

export function countOccurrences(text: string, lowerQuery: string): number {
  if (!lowerQuery) return 0;
  const haystack = text.toLowerCase();
  let count = 0;
  let from = 0;
  for (;;) {
    const index = haystack.indexOf(lowerQuery, from);
    if (index < 0) return count;
    count += 1;
    from = index + lowerQuery.length;
  }
}

function flatItemText(item: FlatTimelineItem): string {
  return item.type === "single" ? timelineEventFindText(item.event) : "";
}

function* itemTexts(item: TimelineItem, folded: Folded): Generator<[string, Folded]> {
  if (item.type === "task_group") {
    const inTask = { ...folded, taskSectionKey: `${item.id}:task` };
    for (const activity of item.activity) yield [flatItemText(activity), inTask];
    return;
  }
  yield [flatItemText(item), folded];
}

/**
 * Every occurrence of `query` (ignoring case) in the conversation, in reading order. It looks
 * through what the timeline folds away too (a turn's work, a subagent's activity), and says what
 * to open to show each.
 */
export function findTimelineMatches(
  rows: readonly TimelineVirtualRow[],
  query: string
): TimelineFindMatch[] {
  const lowerQuery = query.toLowerCase();
  if (!lowerQuery.trim()) return [];

  const matches: TimelineFindMatch[] = [];
  rows.forEach((row, rowIndex) => {
    if (row.type !== "item") return;
    const { item } = row;
    let occurrence = 0;
    const scan = (text: string, folded: Folded) => {
      const count = countOccurrences(text, lowerQuery);
      for (let n = 0; n < count; n += 1) {
        matches.push({ rowIndex, occurrence, ...folded });
        occurrence += 1;
      }
    };

    if (item.type === "work_group") {
      const folded = { workGroupMessageId: item.messageId };
      for (const activity of item.activity) {
        for (const [text, inner] of itemTexts(activity, folded)) scan(text, inner);
      }
      return;
    }
    for (const [text, folded] of itemTexts(item, {})) scan(text, folded);
  });
  return matches;
}
