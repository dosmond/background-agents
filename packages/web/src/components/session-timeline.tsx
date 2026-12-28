"use client";

import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { SafeMarkdown } from "@/components/safe-markdown";
import { FileArtifactCard } from "@/components/file-artifact-card";
import { ScreenshotArtifactCard } from "@/components/screenshot-artifact-card";
import { SessionWorkGroup } from "@/components/session-work-group";
import { TaskActivityItem } from "@/components/task-activity-item";
import { TimelineRowContent } from "@/components/timeline-row-content";
import { ToolCallGroup } from "@/components/tool-call-group";
import { copyToClipboard } from "@/lib/format";
import {
  buildSessionTimelineItems,
  isRenderableTimelineEvent,
  eventKey,
  taskGroupId,
  toolCallKey,
  type DirectTimelineEventType,
  type FlatTimelineItem,
  type RenderableTimelineEvent,
  type TimelineItem,
  type ToolCallEvent,
} from "@/lib/timeline-items";
import {
  buildTimelineVirtualRows,
  estimateTimelineRowSize,
  TIMELINE_VIRTUALIZER_DEFAULTS,
  type TimelineVirtualRow,
} from "@/lib/timeline-virtual-rows";
import { toUiArtifactMetadata } from "@/lib/session-socket/artifact-metadata";
import type { SandboxEvent } from "@/types/session";
import type { SessionParticipantProfile } from "@open-inspect/shared/types/sessions";
import { CheckIcon, CopyIcon, ErrorIcon } from "@/components/ui/icons";
import { resolveParticipantDisplay } from "@/lib/participant-display";
import { cn } from "@/lib/utils";
import type { PromptQueueItem } from "@open-inspect/shared/types/server-messages";
import { EXECUTION_STOPPED_REASON } from "@open-inspect/shared/types/prompts";
import { GitHubAutofixFeedbackCard } from "@/components/github-autofix-feedback";
import { ChildResultMessage } from "@/components/child-result-message";
import { SessionMessageCard } from "@/components/session-message";
import {
  formatGitHubAutofixFeedbackMarkdown,
  parseGitHubAutofixFeedback,
} from "@/lib/github-autofix-feedback";
import { getSafeExternalUrl } from "@/lib/urls";
import { Shimmer } from "@/components/ui/shimmer";
import { TimelineFindBar } from "@/components/timeline-find-bar";
import { useTimelineFind } from "@/hooks/use-timeline-find";
import { FIND_CONTENT_ATTRIBUTE } from "@/lib/timeline-find-highlight";
import type { TimelineFindMatch } from "@/lib/timeline-find";

const FIND_CONTENT = { [FIND_CONTENT_ATTRIBUTE]: "" };

const EMPTY_PROMPT_QUEUE: PromptQueueItem[] = [];
const EMPTY_EXPANDED_SECTIONS: ReadonlySet<string> = new Set();
const NOOP_TOGGLE_SECTION = () => {};
const MAX_AUTOFIX_RAW_FALLBACK_CHARS = 4_000;

/** A request to expand and scroll to one `task` call's group. */
export interface TaskRevealRequest {
  messageId: string;
  taskCallId: string;
}

export function SessionTimeline({
  events,
  sessionId,
  currentParticipantId,
  participantProfiles,
  isProcessing,
  promptQueue = EMPTY_PROMPT_QUEUE,
  showSkeleton,
  onLoadOlder,
  onOpenMedia,
  revealTask = null,
}: {
  events: SandboxEvent[];
  sessionId: string;
  currentParticipantId: string | null;
  participantProfiles: Record<string, SessionParticipantProfile>;
  isProcessing: boolean;
  promptQueue?: PromptQueueItem[];
  showSkeleton: boolean;
  onLoadOlder: () => void;
  onOpenMedia: (artifactId: string) => void;
  /** Expand a task group and scroll to it; each new request object reveals once. */
  revealTask?: TaskRevealRequest | null;
}) {
  const pendingMessageIds = useMemo(
    () =>
      new Set(
        promptQueue.filter((item) => item.status === "pending").map((item) => item.messageId)
      ),
    [promptQueue]
  );
  const timelineItems = useMemo(
    () => buildSessionTimelineItems(events, pendingMessageIds),
    [events, pendingMessageIds]
  );
  // What the session already had when it opened. Only text that arrives after that fades in, so
  // opening a session, a reconnect or scrolling back through history never flashes.
  const [history] = useState(() => ({
    keys: new Set(events.map(eventKey)),
    oldest: events.length > 0 ? Math.min(...events.map((event) => event.timestamp)) : Infinity,
  }));
  const isFresh = (event: SandboxEvent, key: string) =>
    !history.keys.has(key) && event.timestamp >= history.oldest;
  const [expandedToolGroups, setExpandedToolGroups] = useState<Set<string>>(new Set());
  const [expandedToolCalls, setExpandedToolCalls] = useState<Set<string>>(new Set());
  const [expandedWorkGroups, setExpandedWorkGroups] = useState<Set<string>>(new Set());
  const [expandedTaskSections, setExpandedTaskSections] = useState<Set<string>>(new Set());
  const [expandedAutofixSections, setExpandedAutofixSections] = useState<
    Map<string, ReadonlySet<string>>
  >(new Map());
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const virtualRows = useMemo(
    () =>
      buildTimelineVirtualRows({
        items: timelineItems,
        isProcessing,
      }),
    [isProcessing, timelineItems]
  );
  const getVirtualRowKey = useCallback(
    (index: number) => virtualRows[index]?.id ?? index,
    [virtualRows]
  );
  const estimateVirtualRowSize = useCallback(
    (index: number) => estimateTimelineRowSize(virtualRows[index]),
    [virtualRows]
  );
  const rowVirtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    ...TIMELINE_VIRTUALIZER_DEFAULTS,
    count: showSkeleton ? 0 : virtualRows.length,
    getScrollElement: () => scrollContainerRef.current,
    getItemKey: getVirtualRowKey,
    estimateSize: estimateVirtualRowSize,
  });
  const totalSize = rowVirtualizer.getTotalSize();

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (el) {
      isNearBottomRef.current =
        el.scrollHeight - el.scrollTop - el.clientHeight <
        TIMELINE_VIRTUALIZER_DEFAULTS.scrollEndThreshold;
      if (el.scrollTop <= el.clientHeight && el.scrollHeight > el.clientHeight) {
        onLoadOlder();
      }
    }
  }, [onLoadOlder]);

  useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(() => {
      if (isNearBottomRef.current) container.scrollTop = container.scrollHeight;
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (isNearBottomRef.current) {
      const container = scrollContainerRef.current;
      if (container) container.scrollTop = container.scrollHeight;
    }
  }, [totalSize]);

  const revealedTaskRef = useRef<TaskRevealRequest | null>(null);
  useEffect(() => {
    // Each request reveals once: rows changing afterwards must not scroll back.
    if (!revealTask || revealedTaskRef.current === revealTask) return;
    const taskId = taskGroupId(revealTask.messageId, revealTask.taskCallId);
    const index = virtualRows.findIndex(
      (row) =>
        row.type === "item" &&
        (row.item.id === taskId ||
          (row.item.type === "work_group" && row.item.activity.some((item) => item.id === taskId)))
    );
    if (index < 0) return;
    revealedTaskRef.current = revealTask;
    const row = virtualRows[index];
    if (row.type === "item" && row.item.type === "work_group") {
      const messageId = row.item.messageId;
      setExpandedWorkGroups((expanded) => new Set(expanded).add(messageId));
    }
    setExpandedTaskSections((expanded) => new Set(expanded).add(`${taskId}:task`));
    // Stop following new output so the revealed task stays in view.
    isNearBottomRef.current = false;
    rowVirtualizer.scrollToIndex(index, { align: "start" });
    // A task inside a work group sits below the row's start; align it once rendered.
    requestAnimationFrame(() => {
      const element = scrollContainerRef.current?.querySelector(
        `[data-task-group="${CSS.escape(taskId)}"]`
      );
      element?.scrollIntoView?.({ block: "start" });
    });
  }, [revealTask, rowVirtualizer, virtualRows]);

  const showFindMatch = useCallback(
    (match: TimelineFindMatch) => {
      const { workGroupMessageId, taskSectionKey } = match;
      if (workGroupMessageId) {
        setExpandedWorkGroups((expanded) => new Set(expanded).add(workGroupMessageId));
      }
      if (taskSectionKey) {
        setExpandedTaskSections((expanded) => new Set(expanded).add(taskSectionKey));
      }
      // Stop following new output so the match stays in view.
      isNearBottomRef.current = false;
      rowVirtualizer.scrollToIndex(match.rowIndex, { align: "center" });
    },
    [rowVirtualizer]
  );
  const find = useTimelineFind({
    rows: virtualRows,
    containerRef: scrollContainerRef,
    showMatch: showFindMatch,
  });

  const toggleToolCall = useCallback((event: ToolCallEvent) => {
    const key = toolCallKey(event);
    setExpandedToolCalls((expanded) => {
      const next = new Set(expanded);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const toggleToolGroup = useCallback((events: ToolCallEvent[]) => {
    const keys = events.map(toolCallKey);
    setExpandedToolGroups((expanded) => {
      const next = new Set(expanded);
      if (keys.some((key) => next.has(key))) {
        for (const key of keys) next.delete(key);
      } else {
        for (const key of keys) next.add(key);
      }
      return next;
    });
  }, []);

  const toggleWorkGroup = useCallback((messageId: string) => {
    setExpandedWorkGroups((expanded) => {
      const next = new Set(expanded);
      if (next.has(messageId)) next.delete(messageId);
      else next.add(messageId);
      return next;
    });
  }, []);

  const toggleTaskSection = useCallback((key: string) => {
    setExpandedTaskSections((expanded) => {
      const next = new Set(expanded);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const toggleAutofixSection = useCallback((messageId: string, key: string) => {
    setExpandedAutofixSections((expanded) => {
      const next = new Map(expanded);
      const messageSections = new Set(expanded.get(messageId));
      if (messageSections.has(key)) messageSections.delete(key);
      else messageSections.add(key);
      next.set(messageId, messageSections);
      return next;
    });
  }, []);

  const renderFlatItem = (item: FlatTimelineItem): ReactNode => {
    if (item.type === "tool_group") {
      return (
        <ToolCallGroup
          key={item.id}
          events={item.events}
          isExpanded={item.events.some((event) => expandedToolGroups.has(toolCallKey(event)))}
          expandedToolCallIds={expandedToolCalls}
          onToggleGroup={() => toggleToolGroup(item.events)}
          onToggleTool={toggleToolCall}
        />
      );
    }
    return (
      <EventItem
        key={item.id}
        event={item.event}
        animateIn={isFresh(item.event, item.id)}
        sessionId={sessionId}
        currentParticipantId={currentParticipantId}
        participantProfiles={participantProfiles}
        expandedAutofixSections={
          item.event.type === "user_message"
            ? (expandedAutofixSections.get(item.event.messageId) ?? EMPTY_EXPANDED_SECTIONS)
            : EMPTY_EXPANDED_SECTIONS
        }
        onToggleAutofixSection={toggleAutofixSection}
        onOpenMedia={onOpenMedia}
      />
    );
  };

  const renderBaseTimelineItem = (item: TimelineItem): ReactNode =>
    item.type === "task_group" ? (
      <TaskActivityItem
        key={item.id}
        event={item.event}
        hasActivity={item.activity.length > 0}
        expansionKey={item.id}
        expandedSections={expandedTaskSections}
        onToggleSection={toggleTaskSection}
      >
        {item.activity.map(renderFlatItem)}
      </TaskActivityItem>
    ) : (
      renderFlatItem(item)
    );

  const renderTimelineItem = (item: (typeof timelineItems)[number]): ReactNode =>
    item.type === "work_group" ? (
      <SessionWorkGroup
        key={item.id}
        durationMs={item.durationMs}
        isExpanded={expandedWorkGroups.has(item.messageId)}
        onToggle={() => toggleWorkGroup(item.messageId)}
      >
        {item.activity.map(renderBaseTimelineItem)}
      </SessionWorkGroup>
    ) : (
      renderBaseTimelineItem(item)
    );

  const renderVirtualRow = (row: TimelineVirtualRow): ReactNode => {
    switch (row.type) {
      case "thinking":
        return <ThinkingIndicator />;
      case "item":
        return renderTimelineItem(row.item);
    }
  };

  return (
    <div
      ref={scrollContainerRef}
      onScroll={handleScroll}
      // `relative` makes this scroller the containing block for
      // absolutely-positioned descendants (e.g. sr-only live-status spans in
      // task rows). Without it they anchor to the document, escape every
      // ancestor overflow clip, and grow the page itself.
      className={cn(
        "relative h-full overflow-y-auto overflow-x-hidden px-3 pb-8 [overflow-anchor:none] sm:px-6",
        // Room for the find bar, so it never covers the first line.
        find.isOpen ? "pt-14" : "pt-4"
      )}
    >
      {find.isOpen && (
        // Pinned to the top of the viewport without taking any room from the rows: the bar rests
        // on the strip's lower edge, in the padding above the first row.
        <div className="sticky top-0 z-20 h-0">
          <div className="absolute bottom-2 right-0 max-w-full">
            <TimelineFindBar
              inputRef={find.inputRef}
              query={find.query}
              onQueryChange={find.changeQuery}
              matchCount={find.matchCount}
              activeIndex={find.activeIndex}
              onNext={find.next}
              onPrevious={find.previous}
              onClose={find.close}
            />
          </div>
        </div>
      )}
      <div className="relative w-full min-w-0 max-w-3xl mx-auto">
        {showSkeleton ? (
          <TimelineSkeleton />
        ) : (
          <div className="relative w-full" style={{ height: `${totalSize}px` }}>
            {rowVirtualizer.getVirtualItems().map((virtualRow) => {
              const row = virtualRows[virtualRow.index];
              return (
                <div
                  key={virtualRow.key}
                  ref={rowVirtualizer.measureElement}
                  data-index={virtualRow.index}
                  className="absolute left-0 top-0 w-full"
                  style={{ transform: `translateY(${virtualRow.start}px)` }}
                >
                  {renderVirtualRow(row)}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function ThinkingIndicator() {
  return (
    <div className="py-1 text-sm" role="status">
      <Shimmer>Thinking...</Shimmer>
    </div>
  );
}

function TimelineSkeleton() {
  return (
    <div className="space-y-3 py-2 animate-pulse">
      <div className="rounded-lg bg-card p-3 space-y-2 sm:p-4">
        <div className="h-3 w-24 bg-muted rounded" />
        <div className="h-3 w-full bg-muted rounded" />
        <div className="h-3 w-5/6 bg-muted rounded" />
      </div>
      <div className="rounded-lg bg-accent-muted p-3 space-y-2 sm:ml-8 sm:p-4">
        <div className="h-3 w-20 bg-muted rounded" />
        <div className="h-3 w-4/5 bg-muted rounded" />
      </div>
      <div className="rounded-lg bg-card p-3 space-y-2 sm:p-4">
        <div className="h-3 w-32 bg-muted rounded" />
        <div className="h-3 w-3/4 bg-muted rounded" />
      </div>
    </div>
  );
}

type EventRendererProps = {
  event: RenderableTimelineEvent;
  animateIn: boolean;
  sessionId: string;
  currentParticipantId: string | null;
  participantProfiles: Record<string, SessionParticipantProfile>;
  copied: boolean;
  onCopyContent: (content: string) => void;
  expandedAutofixSections: ReadonlySet<string>;
  onToggleAutofixSection: (messageId: string, key: string) => void;
  onOpenMedia: (artifactId: string) => void;
};

type MessageFrameProps = {
  label: ReactNode;
  time: string;
  copied: boolean;
  content: string;
  className: string;
  copyButtonClassName: string;
  onCopyContent: (content: string) => void;
  children: ReactNode;
};

const MESSAGE_ACTION_CLASS_NAME =
  "rounded p-1 transition-colors hover:bg-foreground/10 hover:text-foreground";

function CopyButton({
  copied,
  className,
  onClick,
}: {
  copied: boolean;
  className: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={className}
      title={copied ? "Copied" : "Copy markdown"}
      aria-label={copied ? "Copied" : "Copy markdown"}
    >
      {copied ? <CheckIcon className="w-3.5 h-3.5" /> : <CopyIcon className="w-3.5 h-3.5" />}
    </button>
  );
}

function MessageFrame({
  label,
  time,
  copied,
  content,
  className,
  copyButtonClassName,
  onCopyContent,
  children,
}: MessageFrameProps) {
  return (
    <div className={`group/message flex min-w-0 flex-col gap-1 ${className}`}>
      {children}
      <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground/60 opacity-0 transition-opacity group-hover/message:opacity-100 focus-within:opacity-100">
        {label}
        <span>{time}</span>
        <CopyButton
          copied={copied}
          className={copyButtonClassName}
          onClick={() => onCopyContent(content)}
        />
      </div>
    </div>
  );
}

function StatusRow({
  tone,
  time,
  children,
}: {
  tone: "muted" | "success" | "destructive" | "warning";
  time: string;
  children: ReactNode;
}) {
  const dotClassName =
    tone === "success"
      ? "bg-success"
      : tone === "destructive"
        ? "bg-destructive"
        : tone === "warning"
          ? "bg-warning"
          : "bg-accent";
  const textClassName =
    tone === "success"
      ? "text-foreground/50"
      : tone === "destructive"
        ? "text-destructive"
        : tone === "warning"
          ? "text-warning"
          : "text-muted-foreground";

  return (
    <div className={`flex min-w-0 items-start gap-2 py-1 text-sm ${textClassName}`}>
      <span className={`mt-2 h-1.5 w-1.5 shrink-0 rounded-full ${dotClassName}`} />
      <TimelineRowContent time={time}>{children}</TimelineRowContent>
    </div>
  );
}

type UserMessageEventData = Extract<SandboxEvent, { type: "user_message" }>;
type UserMessageAttachment = NonNullable<UserMessageEventData["attachments"]>[number];

function UserMessageAttachments({
  attachments,
  sessionId,
}: {
  attachments: UserMessageAttachment[];
  sessionId: string;
}) {
  return (
    <div className="min-w-0 max-w-full flex flex-wrap gap-2 mt-3">
      {attachments.map((attachment) => {
        return (
          <img
            key={attachment.attachmentId}
            src={`/api/sessions/${sessionId}/attachments/${attachment.attachmentId}`}
            alt={attachment.name}
            title={attachment.name}
            loading="lazy"
            decoding="async"
            className="block h-auto max-h-48 max-w-full border border-border object-contain"
          />
        );
      })}
    </div>
  );
}

function UserMessageEvent({
  event,
  sessionId,
  currentParticipantId,
  participantProfiles,
  copied,
  onCopyContent,
  expandedAutofixSections,
  onToggleAutofixSection,
}: EventRendererProps) {
  if (event.type !== "user_message") return null;
  if (event.childResult) {
    return (
      <MessageFrame
        label={<span className="truncate">Child session</span>}
        time={formatEventTime(event)}
        copied={copied}
        content={event.content}
        className="items-start pt-1.5"
        copyButtonClassName={MESSAGE_ACTION_CLASS_NAME}
        onCopyContent={onCopyContent}
      >
        <ChildResultMessage origin={event.childResult} content={event.content} />
      </MessageFrame>
    );
  }
  if (event.sessionMessage) {
    const fromViewer =
      !!event.author?.participantId && event.author.participantId === currentParticipantId;
    return (
      <MessageFrame
        label={<span className="truncate">Session message</span>}
        time={formatEventTime(event)}
        copied={copied}
        content={event.content}
        className="items-start pt-1.5"
        copyButtonClassName={MESSAGE_ACTION_CLASS_NAME}
        onCopyContent={onCopyContent}
      >
        <SessionMessageCard
          origin={event.sessionMessage}
          content={event.content}
          personName={fromViewer ? "you" : (event.author?.name ?? "")}
        />
      </MessageFrame>
    );
  }
  const attachments = event.attachments ?? [];

  const isCurrentUser =
    event.author?.participantId && currentParticipantId
      ? event.author.participantId === currentParticipantId
      : !event.author;
  const profile = event.author?.userId ? participantProfiles[event.author.userId] : undefined;
  const display = resolveParticipantDisplay(
    {
      name: event.author?.name || "Unknown User",
      avatar: event.author?.avatar,
    },
    profile
  );
  const authorName = isCurrentUser ? "You" : display.name;
  const avatar = display.avatar;
  const autofixFeedback =
    event.origin?.feedback ??
    (event.origin ? parseGitHubAutofixFeedback(event.content, event.origin.kind) : null);
  const feedbackUrl = getSafeExternalUrl(event.origin?.feedbackUrl);
  const boundedRawAutofix = Boolean(event.origin && !autofixFeedback);
  const rawContentTruncated = Boolean(
    boundedRawAutofix && event.content.length > MAX_AUTOFIX_RAW_FALLBACK_CHARS
  );
  const rawContent = rawContentTruncated
    ? `${event.content.slice(0, MAX_AUTOFIX_RAW_FALLBACK_CHARS)}\n\n[Raw Autofix prompt truncated]`
    : event.content;

  return (
    <MessageFrame
      label={
        <span className="flex min-w-0 items-center gap-1.5">
          {!isCurrentUser && avatar && (
            <img src={avatar} alt={authorName} className="h-4 w-4 rounded-full" />
          )}
          <span className="truncate">{authorName}</span>
        </span>
      }
      time={formatEventTime(event)}
      copied={copied}
      content={autofixFeedback ? formatGitHubAutofixFeedbackMarkdown(autofixFeedback) : rawContent}
      className="items-end pl-10 pt-1.5"
      copyButtonClassName={MESSAGE_ACTION_CLASS_NAME}
      onCopyContent={onCopyContent}
    >
      <div className="flex w-fit min-w-0 max-w-[min(100%,36rem)] flex-col rounded-xl bg-foreground/10 px-3 py-2">
        {event.origin && (
          <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-border pb-2 text-xs">
            <span className="font-medium text-accent">Resumed by PR feedback</span>
            <span className="text-muted-foreground">
              {event.origin.kind === "pr_comment" ? "PR comment" : "Review"} ·{" "}
              {event.origin.authorType === "bot" ? "Bot" : "Human"}
            </span>
            {feedbackUrl && (
              <a
                href={feedbackUrl}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="text-accent hover:underline"
              >
                Open feedback
              </a>
            )}
          </div>
        )}
        {autofixFeedback ? (
          <GitHubAutofixFeedbackCard
            feedback={autofixFeedback}
            messageId={event.messageId}
            expandedSections={expandedAutofixSections}
            onToggleSection={(key) => onToggleAutofixSection(event.messageId, key)}
          />
        ) : event.content ? (
          <div>
            {rawContentTruncated && (
              <p className="mb-2 text-xs font-medium text-warning">
                This feedback could not be formatted. Showing a truncated raw prompt.
              </p>
            )}
            <pre
              {...FIND_CONTENT}
              tabIndex={boundedRawAutofix ? 0 : undefined}
              className={cn(
                "whitespace-pre-wrap font-sans text-sm leading-6 text-foreground wrap-anywhere",
                boundedRawAutofix &&
                  "max-h-96 overflow-auto focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              )}
            >
              {rawContent}
            </pre>
          </div>
        ) : null}
        {attachments.length > 0 && (
          <UserMessageAttachments attachments={attachments} sessionId={sessionId} />
        )}
      </div>
    </MessageFrame>
  );
}

function AssistantMessageEvent({ event, animateIn, copied, onCopyContent }: EventRendererProps) {
  if (event.type !== "token") return null;

  return (
    <MessageFrame
      label={<span className="sr-only">Assistant</span>}
      time={formatEventTime(event)}
      copied={copied}
      content={event.content}
      className="pt-1"
      copyButtonClassName={MESSAGE_ACTION_CLASS_NAME}
      onCopyContent={onCopyContent}
    >
      <div {...FIND_CONTENT}>
        <SafeMarkdown
          content={event.content}
          className={`text-sm leading-6${animateIn ? " [&>*]:animate-block-fade" : ""}`}
          linkMode="repositoryFiles"
          renderMermaid
        />
      </div>
    </MessageFrame>
  );
}

/** What the agent was thinking, set back from what it says. */
function ReasoningEvent({ event }: EventRendererProps) {
  if (event.type !== "reasoning") return null;

  return (
    <div {...FIND_CONTENT} className="py-1">
      <SafeMarkdown
        content={event.content}
        className="text-sm leading-6 text-muted-foreground"
        linkMode="repositoryFiles"
      />
    </div>
  );
}

function ToolResultEvent({ event }: EventRendererProps) {
  if (event.type !== "tool_result") return null;

  return (
    <div className="flex min-w-0 items-start gap-2 py-1 text-sm text-destructive">
      <ErrorIcon className="h-4 w-4 shrink-0" />
      <TimelineRowContent time={formatEventTime(event)}>
        <span {...FIND_CONTENT}>{event.error}</span>
      </TimelineRowContent>
    </div>
  );
}

function GitSyncEvent({ event }: EventRendererProps) {
  if (event.type !== "git_sync") return null;

  return (
    <StatusRow tone="muted" time={formatEventTime(event)}>
      Git sync: {event.status}
    </StatusRow>
  );
}

function ArtifactEvent({ event, sessionId, onOpenMedia }: EventRendererProps) {
  if (event.type !== "artifact") return null;
  if (event.artifactType === "file") {
    return (
      <FileArtifactCard
        sessionId={sessionId}
        artifactId={event.artifactId}
        metadata={toUiArtifactMetadata(event.metadata)}
      />
    );
  }

  return (
    <div className="space-y-2 rounded-lg border border-border-muted bg-card p-3 sm:p-4">
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted-foreground">
          {event.artifactType === "video" ? "Video" : "Screenshot"}
        </span>
        <span className="text-xs text-secondary-foreground">{formatEventTime(event)}</span>
      </div>
      <ScreenshotArtifactCard
        sessionId={sessionId}
        artifactId={event.artifactId}
        artifactType={event.artifactType}
        metadata={toUiArtifactMetadata(event.metadata)}
        onOpen={onOpenMedia}
      />
    </div>
  );
}

function ErrorEvent({ event }: EventRendererProps) {
  if (event.type !== "error") return null;

  return (
    <StatusRow tone="destructive" time={formatEventTime(event)}>
      Error
      {event.error ? (
        <>
          : <span {...FIND_CONTENT}>{event.error}</span>
        </>
      ) : (
        ""
      )}
    </StatusRow>
  );
}

function WarningEvent({ event }: EventRendererProps) {
  if (event.type !== "warning") return null;

  return (
    <StatusRow tone="warning" time={formatEventTime(event)}>
      <span {...FIND_CONTENT}>{event.message}</span>
    </StatusRow>
  );
}

function ExecutionCompleteEvent({ event }: EventRendererProps) {
  if (event.type !== "execution_complete") return null;

  // Someone chose to stop it, often to send another prompt now: not a failure.
  if (event.success === false && event.error === EXECUTION_STOPPED_REASON) {
    return (
      <StatusRow tone="muted" time={formatEventTime(event)}>
        Stopped
      </StatusRow>
    );
  }

  if (event.success === false) {
    return (
      <StatusRow tone="destructive" time={formatEventTime(event)}>
        Execution failed
        {event.error ? (
          <>
            : <span {...FIND_CONTENT}>{event.error}</span>
          </>
        ) : (
          ""
        )}
      </StatusRow>
    );
  }

  return (
    <StatusRow tone="success" time={formatEventTime(event)}>
      Execution complete
    </StatusRow>
  );
}

function ContextCompactedEvent({ event }: EventRendererProps) {
  if (event.type !== "context_compacted") return null;

  return (
    <div className="flex items-center gap-3 py-1 text-xs text-muted-foreground">
      <span aria-hidden="true" className="flex-1 border-t border-border-muted" />
      <span className="shrink-0">Context compacted</span>
      <span aria-hidden="true" className="flex-1 border-t border-border-muted" />
    </div>
  );
}

function formatEventTime(event: SandboxEvent): string {
  return new Date(event.timestamp * 1000).toLocaleTimeString();
}

const eventRenderers = {
  user_message: UserMessageEvent,
  token: AssistantMessageEvent,
  reasoning: ReasoningEvent,
  tool_result: ToolResultEvent,
  git_sync: GitSyncEvent,
  artifact: ArtifactEvent,
  error: ErrorEvent,
  warning: WarningEvent,
  execution_complete: ExecutionCompleteEvent,
  context_compacted: ContextCompactedEvent,
} satisfies Record<DirectTimelineEventType, (props: EventRendererProps) => ReactNode>;

export const EventItem = memo(function EventItem({
  event,
  animateIn = false,
  sessionId,
  currentParticipantId,
  participantProfiles,
  expandedAutofixSections = EMPTY_EXPANDED_SECTIONS,
  onToggleAutofixSection = NOOP_TOGGLE_SECTION,
  onOpenMedia,
}: {
  event: SandboxEvent;
  /** Fade the text in: it just arrived, rather than being shown from history. */
  animateIn?: boolean;
  sessionId: string;
  currentParticipantId: string | null;
  participantProfiles: Record<string, SessionParticipantProfile>;
  expandedAutofixSections?: ReadonlySet<string>;
  onToggleAutofixSection?: (messageId: string, key: string) => void;
  onOpenMedia: (artifactId: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current) {
        clearTimeout(copyTimeoutRef.current);
      }
    };
  }, []);

  const handleCopyContent = useCallback(async (content: string) => {
    const success = await copyToClipboard(content);
    if (!success) return;

    setCopied(true);
    if (copyTimeoutRef.current) {
      clearTimeout(copyTimeoutRef.current);
    }
    copyTimeoutRef.current = setTimeout(() => {
      setCopied(false);
      copyTimeoutRef.current = null;
    }, 1500);
  }, []);

  if (!isRenderableTimelineEvent(event) || event.type === "tool_call") return null;
  const render = eventRenderers[event.type];

  return render({
    event,
    animateIn,
    sessionId,
    currentParticipantId,
    participantProfiles,
    copied,
    onCopyContent: handleCopyContent,
    expandedAutofixSections,
    onToggleAutofixSection,
    onOpenMedia,
  });
});
