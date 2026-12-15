"use client";

import { ClockIcon, SendIcon, XIcon } from "@/components/ui/icons";
import type { PromptQueueItem } from "@open-inspect/shared/types/server-messages";
import type { SessionCapabilities } from "@/lib/session-capabilities";

const NO_PROMPT_IDS: ReadonlySet<string> = new Set();
const ACTION_CLASS_NAME =
  "flex size-[22px] shrink-0 items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:bg-foreground/[0.07] hover:text-foreground disabled:cursor-wait disabled:opacity-50";

export function QueuedPromptStack({
  promptQueue,
  cancellingPromptIds,
  onRemove,
  sendingNowPromptIds = NO_PROMPT_IDS,
  onSendNow,
  capabilities,
}: {
  promptQueue: PromptQueueItem[];
  cancellingPromptIds: ReadonlySet<string>;
  onRemove: (messageId: string) => void;
  sendingNowPromptIds?: ReadonlySet<string>;
  /** Runs the prompt next, stopping the turn in progress. */
  onSendNow?: (messageId: string) => void;
  capabilities: SessionCapabilities;
}) {
  const pendingPrompts = promptQueue.filter((item) => item.status === "pending");
  if (pendingPrompts.length === 0) return null;

  // Sits at the top of the composer card, so it shares the composer's width and surface.
  return (
    <section aria-label="Queued prompts" className="border-b border-border-muted">
      <div className="flex items-center justify-between px-4 pt-2.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground/70">
        <span>Queued · {pendingPrompts.length}</span>
        <span className="normal-case tracking-normal">Runs after the current turn</span>
      </div>
      <div className="max-h-40 overflow-y-auto px-2 pb-1.5 pt-1">
        <ol>
          {pendingPrompts.map((prompt) => (
            <li
              key={prompt.messageId}
              className="group flex min-w-0 items-start gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-foreground/[0.04]"
            >
              <ClockIcon className="mt-[3px] h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
              <p className="line-clamp-2 min-w-0 flex-1 whitespace-pre-wrap wrap-break-word text-sm leading-[1.5] text-muted-foreground">
                {prompt.content}
              </p>
              {capabilities.lifecycle && onSendNow && (
                <button
                  type="button"
                  onClick={() => onSendNow(prompt.messageId)}
                  disabled={
                    sendingNowPromptIds.has(prompt.messageId) ||
                    cancellingPromptIds.has(prompt.messageId)
                  }
                  className={ACTION_CLASS_NAME}
                  aria-label={`Send queued prompt now: ${prompt.content}`}
                  title="Send now: stop the current turn and run this next"
                >
                  <SendIcon className="h-3.5 w-3.5" />
                </button>
              )}
              {capabilities.lifecycle && (
                <button
                  type="button"
                  onClick={() => onRemove(prompt.messageId)}
                  disabled={
                    cancellingPromptIds.has(prompt.messageId) ||
                    sendingNowPromptIds.has(prompt.messageId)
                  }
                  className={ACTION_CLASS_NAME}
                  aria-label={`Remove queued prompt: ${prompt.content}`}
                  title="Remove queued prompt"
                >
                  <XIcon className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
