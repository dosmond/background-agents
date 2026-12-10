"use client";

import { useLayoutEffect, useRef } from "react";
import { PromptSkillTextarea } from "@/components/prompt-skill-autocomplete";
import { ActionBar } from "@/components/action-bar";
import { AttachmentPreviewStrip } from "@/components/attachment-preview-strip";
import { ModelReasoningSelector } from "@/components/model-reasoning-selector";
import { PaperclipIcon, SendIcon, StopIcon } from "@/components/ui/icons";
import { useKeyboardShortcuts } from "@/hooks/use-keyboard-shortcuts";
import { useAttachmentDropZone } from "@/hooks/use-attachment-drop-zone";
import { ATTACHMENT_ACCEPT, type PendingAttachment } from "@/hooks/use-session-attachments";
import type { Artifact } from "@/types/session";
import { isSessionPromptable } from "@open-inspect/shared/types/session-activity";
import type { SessionStatus } from "@open-inspect/shared/types/sessions";
import { MAX_WEB_PROMPT_CHARS } from "@open-inspect/shared/types/websocket";
import type { PromptSkillSuggestionSource } from "@/lib/prompt-skill-completion";
import type { ModelCategory, ReasoningEffort, ValidModel } from "@open-inspect/shared/models";
import type { SessionCapabilities } from "@/lib/session-capabilities";
import type { HarnessId } from "@open-inspect/shared/harnesses";

type SessionPromptComposerProps = {
  session: {
    id: string;
    status: SessionStatus;
    artifacts: Artifact[];
    primaryRepo?: { repoOwner: string; repoName: string } | null;
    onArchive: () => void | Promise<void>;
    onUnarchive: () => void | Promise<void>;
    capabilities: SessionCapabilities;
    /** Agent harness the session runs on; fixed at create. */
    harness: HarnessId;
  };
  prompt: {
    value: string;
    isProcessing: boolean;
    draftLocked: boolean;
    sendBlocked: boolean;
    blockedReason?: string;
    submitError: string | null;
    inputRef: React.RefObject<HTMLTextAreaElement | null>;
    onSubmit: (e: React.FormEvent) => void;
    onValueChange: (value: string) => void;
    onKeyDown: (e: React.KeyboardEvent) => void;
    onStopExecution: () => void;
  };
  skillSuggestions: PromptSkillSuggestionSource;
  /** Prompts waiting for the current turn, shown at the top of the composer. */
  queue?: React.ReactNode;
  attachments: {
    items: PendingAttachment[];
    error: string | null;
    isUploading: boolean;
    onAdd: (files: Iterable<File>) => void;
    onRemove: (id: string) => void;
  };
  model: {
    selectedModel: ValidModel;
    reasoningEffort: ReasoningEffort | undefined;
    items: ModelCategory[];
    onModelChange: (model: ValidModel) => void;
    onReasoningEffortChange: (value: ReasoningEffort | undefined) => void;
  };
};

export function SessionPromptComposer({
  session,
  prompt,
  skillSuggestions,
  queue,
  attachments,
  model,
}: SessionPromptComposerProps) {
  const { labels } = useKeyboardShortcuts();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const hasContent = prompt.value.trim().length > 0 || attachments.items.length > 0;
  const sessionPromptable = isSessionPromptable(session.status);
  const sendDisabled =
    !hasContent || prompt.draftLocked || prompt.sendBlocked || !sessionPromptable;
  // Keep the complete draft stable while its attachments upload and until
  // the server confirms that the matching prompt was queued.
  const attachmentsLocked = prompt.draftLocked;
  const canStop = prompt.isProcessing && session.capabilities.lifecycle;
  // While the agent works, an empty composer's main button stops it; with a draft it queues.
  const stopIsPrimary = canStop && !hasContent;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // Escape interrupts the agent, as in Claude Code.
    if (e.key === "Escape" && canStop && !e.nativeEvent.isComposing) {
      e.preventDefault();
      prompt.onStopExecution();
      return;
    }
    prompt.onKeyDown(e);
  };
  const {
    isDraggingOver,
    handleFileInputChange,
    handlePaste,
    handleDrop,
    handleDragOver,
    handleDragLeave,
  } = useAttachmentDropZone({ locked: attachmentsLocked, onAdd: attachments.onAdd });

  useLayoutEffect(() => {
    const input = prompt.inputRef.current;
    if (!input) return;

    const resizeInput = () => {
      // oxlint-disable-next-line react/immutability -- auto-sizing writes to the textarea DOM node inside a layout effect.
      input.style.height = "auto";
      input.style.height = `${input.scrollHeight}px`;
    };

    resizeInput();
    window.addEventListener("resize", resizeInput);
    return () => window.removeEventListener("resize", resizeInput);
  }, [prompt.inputRef, prompt.value]);

  return (
    <footer className="min-w-0 shrink-0">
      <form
        onSubmit={prompt.onSubmit}
        className="w-full min-w-0 max-w-3xl mx-auto px-3 pt-1 pb-5 sm:px-6"
      >
        {/* Action bar above input */}
        <div className="mb-1.5 hidden md:block">
          <ActionBar
            sessionId={session.id}
            sessionStatus={session.status}
            artifacts={session.artifacts}
            primaryRepo={session.primaryRepo}
            onArchive={session.onArchive}
            onUnarchive={session.onUnarchive}
            capabilities={session.capabilities}
          />
        </div>

        {/* Input container */}
        <div
          className={`rounded-2xl bg-card ring-1 transition-shadow focus-within:ring-ring/40 ${
            isDraggingOver ? "ring-accent" : "ring-border"
          }`}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          {queue}

          {/* Pending attachment previews */}
          <AttachmentPreviewStrip
            items={attachments.items}
            error={attachments.error}
            onRemove={attachments.onRemove}
            disabled={attachmentsLocked}
          />

          {/* Text input area with floating send button */}
          <div className="relative flex flex-wrap items-end justify-end sm:block">
            <PromptSkillTextarea
              ref={prompt.inputRef}
              value={prompt.value}
              suggestions={skillSuggestions}
              onValueChange={prompt.onValueChange}
              onKeyDown={handleKeyDown}
              maxLength={MAX_WEB_PROMPT_CHARS}
              disabled={prompt.draftLocked}
              onPaste={handlePaste}
              autoComplete="off"
              placeholder={prompt.isProcessing ? "Add a follow-up..." : "Ask or build anything"}
              className="min-h-12 max-h-40 w-0 min-w-48 flex-1 resize-none overflow-y-auto bg-transparent px-4 py-3 text-sm leading-[1.625] text-foreground placeholder:text-muted-foreground/70 focus:outline-hidden sm:block sm:min-h-24 sm:w-full sm:px-4 sm:pt-3.5 sm:pb-12"
              rows={1}
            />
            {/* Floating action buttons */}
            <div
              data-testid="prompt-actions"
              className="flex shrink-0 items-center gap-1 pb-1.5 pr-2 sm:absolute sm:bottom-3 sm:right-3 sm:gap-2 sm:p-0"
            >
              {attachments.isUploading && (
                <span className="whitespace-nowrap text-xs text-muted-foreground">Uploading…</span>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept={ATTACHMENT_ACCEPT}
                multiple
                className="hidden"
                onChange={handleFileInputChange}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={attachmentsLocked}
                className="flex size-[26px] items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/[0.07] hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
                title="Attach images"
                aria-label="Attach images"
              >
                <PaperclipIcon className="h-4 w-4" />
              </button>
              {canStop && !stopIsPrimary && (
                <button
                  type="button"
                  onClick={prompt.onStopExecution}
                  className="flex size-[26px] items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/[0.07] hover:text-foreground"
                  title="Stop the agent (Esc); queued prompts will continue"
                  aria-label="Stop the agent"
                >
                  <StopIcon className="h-3.5 w-3.5" />
                </button>
              )}
              {stopIsPrimary ? (
                <button
                  type="button"
                  onClick={prompt.onStopExecution}
                  className="flex h-[26px] items-center justify-center gap-1.5 rounded-md bg-foreground px-2 text-background transition-colors hover:bg-foreground/85"
                  title="Stop the agent (Esc); queued prompts will continue"
                  aria-label="Stop the agent"
                >
                  <span className="size-2 rounded-[2px] bg-current" aria-hidden />
                  <span className="text-xs font-medium">Stop</span>
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={sendDisabled}
                  className="flex h-[26px] min-w-[26px] items-center justify-center gap-1 rounded-md bg-primary px-1.5 text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:bg-secondary disabled:text-muted-foreground"
                  title={
                    prompt.isProcessing
                      ? "Queue follow-up; runs after the current prompt"
                      : `Send (${labels["send-prompt"]})`
                  }
                  aria-label={
                    prompt.isProcessing
                      ? "Queue follow-up; runs after the current prompt"
                      : `Send (${labels["send-prompt"]})`
                  }
                >
                  {prompt.isProcessing && <span className="text-xs font-medium">Queue</span>}
                  <SendIcon className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          {/* Footer row with the agent/model control */}
          <div className="flex flex-col gap-2 px-3 pb-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-0">
            {/* Left side - Model controls */}
            <div className="flex flex-wrap items-center gap-2 sm:gap-4 min-w-0">
              <ModelReasoningSelector
                selectedModel={model.selectedModel}
                reasoningEffort={model.reasoningEffort}
                items={model.items}
                onModelChange={model.onModelChange}
                onReasoningEffortChange={model.onReasoningEffortChange}
                harness={session.harness}
                disabled={prompt.draftLocked || !sessionPromptable}
              />
            </div>

            {/* Right side - Agent label */}
            <span className="hidden text-xs text-muted-foreground sm:inline">build agent</span>
          </div>
          {prompt.submitError && (
            <p
              role="alert"
              className="border-t border-destructive-border px-4 py-2 text-sm text-destructive"
            >
              {prompt.submitError}
            </p>
          )}
          {prompt.blockedReason && (
            <p className="border-t border-warning/30 bg-warning/5 px-4 py-2 text-sm text-warning">
              {prompt.blockedReason}
            </p>
          )}
        </div>
      </form>
    </footer>
  );
}
