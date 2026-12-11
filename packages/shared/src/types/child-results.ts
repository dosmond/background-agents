/**
 * Child session kinds and the results an owned child reports to its parent.
 *
 * A parent agent chooses a child's kind when it spawns it:
 *
 * - `owned` works for the parent. When it finishes a run, its result is queued into the parent
 *   session as a `child_result` message, and the child is listed under its parent.
 * - `handoff` belongs to the person from the start. It appears in their normal session list and
 *   reports nothing back; the parent can still read its status.
 *
 * A person can take over an owned child, and the parent can release one, which turns it into a
 * handoff child. Sessions without a parent have no kind.
 */
import { z } from "zod";

export const CHILD_SESSION_KINDS = ["owned", "handoff"] as const;
export const childSessionKindSchema = z.enum(CHILD_SESSION_KINDS);
export type ChildSessionKind = z.infer<typeof childSessionKindSchema>;

/** The kind a child row without a stored kind has: children that predate kinds were owned. */
export const DEFAULT_CHILD_SESSION_KIND: ChildSessionKind = "owned";

/** How a child's run ended, as its result reports it. */
export const childRunOutcomeSchema = z.enum(["completed", "failed", "stopped"]);
export type ChildRunOutcome = z.infer<typeof childRunOutcomeSchema>;

/**
 * The most of a child's final reply one result message carries, in UTF-16 code units. The rest
 * stays in the child session, where get-child-status reads it.
 */
export const MAX_CHILD_RESULT_REPLY_CHARS = 12_000;

/**
 * What a `child_result` message is about, kept beside its text so clients can render it as a
 * result from a child rather than as a prompt someone typed.
 */
export const childResultOriginSchema = z.object({
  kind: z.literal("child_result"),
  childSessionId: z.string().min(1),
  childTitle: z.string().nullable(),
  /** The child's message whose completion ended the run; one result per such message. */
  terminalMessageId: z.string().min(1),
  outcome: childRunOutcomeSchema,
  /** A person, not the parent agent, prompted the child during the run. */
  personPrompted: z.boolean(),
  /** The reply was cut to `MAX_CHILD_RESULT_REPLY_CHARS`. */
  truncated: z.boolean(),
});
export type ChildResultOrigin = z.infer<typeof childResultOriginSchema>;

/** The idempotency key a child result is queued under in its parent: one per terminal message. */
export function childResultRequestId(childSessionId: string, terminalMessageId: string): string {
  return `child-result:${childSessionId}:${terminalMessageId}`;
}
