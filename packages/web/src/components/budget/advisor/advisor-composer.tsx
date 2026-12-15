"use client";

import { useState, type FormEvent, type KeyboardEvent } from "react";
import { SendIcon } from "@/components/ui/icons";
import { buttonVariants } from "@/components/ui/button-variants";
import { ADVISOR_QUESTION_MAX_LENGTH } from "@/lib/budget-advisor";
import { cn } from "@/lib/utils";

/** The question box. Enter sends; Shift+Enter starts a new line. */
export function AdvisorComposer({
  placeholder,
  disabled,
  disabledReason,
  onAsk,
}: {
  placeholder: string;
  disabled?: boolean;
  /** Shown under the box instead of the usual note while it is disabled. */
  disabledReason?: string | null;
  /** Resolves once the question is sent; rejects to keep the text for another try. */
  onAsk: (question: string) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const question = text.trim();
  const blocked = disabled || sending;

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (blocked || question === "") return;
    setSending(true);
    try {
      await onAsk(question);
      setText("");
    } catch {
      // The caller reports the failure; the question stays in the box.
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  };

  return (
    <div>
      <form
        onSubmit={(event) => void submit(event)}
        className="rounded-lg border border-border bg-input p-2 shadow-xs transition focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/40"
      >
        <textarea
          name="question"
          rows={1}
          aria-label="Ask the advisor"
          placeholder={placeholder}
          value={text}
          maxLength={ADVISOR_QUESTION_MAX_LENGTH}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          className="block field-sizing-content max-h-60 min-h-10 w-full resize-none bg-transparent px-2 py-1.5 text-sm/6 text-foreground placeholder:text-muted-foreground focus:outline-hidden sm:min-h-16"
        />
        <div className="flex items-center justify-end gap-3">
          <button
            type="submit"
            aria-label="Send"
            disabled={blocked || question === ""}
            className={cn(buttonVariants({ variant: "primary", size: "icon" }), "p-2")}
          >
            <SendIcon className="size-4" />
          </button>
        </div>
      </form>
      <p className="pt-2 text-center text-xs/5 text-pretty text-muted-foreground">
        {disabled && disabledReason
          ? disabledReason
          : "The advisor cannot move money or pick investments."}
      </p>
    </div>
  );
}
