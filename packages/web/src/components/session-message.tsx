"use client";

import Link from "next/link";
import { useState } from "react";
import type { SessionMessageOrigin } from "@open-inspect/shared/types/session-messages";

/**
 * A message another session's agent (or a person, from outside the chat) sent this session. It
 * reads as a compact "Message from <sender>" row that links to the sending session; the full
 * text the agent received opens on demand.
 */
export function SessionMessageCard({
  origin,
  content,
  personName,
}: {
  origin: SessionMessageOrigin;
  content: string;
  /** How to name a person sender: "you" for the viewer, otherwise their name. */
  personName: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const { sender } = origin;
  const senderName =
    sender.kind === "session" ? sender.title || sender.sessionId : personName || "a person";
  const bodyId = `session-message-${origin.messageId}`;

  return (
    <div className="flex w-full min-w-0 max-w-[min(100%,36rem)] flex-col rounded-xl border border-border bg-muted/40 px-3 py-2 text-sm">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={bodyId}
          onClick={() => setExpanded((value) => !value)}
          className="flex min-w-0 items-center gap-1.5 text-left font-medium text-foreground hover:underline"
        >
          <span aria-hidden className="text-muted-foreground">
            {expanded ? "▾" : "▸"}
          </span>
          <span className="truncate">Message from {senderName}</span>
        </button>
        {origin.urgent && <span className="text-xs font-medium text-warning">Urgent</span>}
        {sender.kind === "session" && (
          <Link
            href={`/session/${encodeURIComponent(sender.sessionId)}`}
            className="text-xs text-accent hover:underline"
          >
            Open sender
          </Link>
        )}
      </div>
      {expanded && (
        <pre
          id={bodyId}
          tabIndex={0}
          className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap border-t border-border pt-2 font-sans text-sm leading-6 text-foreground wrap-anywhere focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {content}
        </pre>
      )}
    </div>
  );
}
