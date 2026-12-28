import { router, useLocalSearchParams, useNavigation } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from "react";
import {
  FlatList,
  Keyboard,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useActionSheet, type SheetAction } from "@/components/action-sheet";
import { BoardViewer } from "@/components/board-viewer";
import { CanvasCard } from "@/components/canvas-card";
import { EffortPicker } from "@/components/effort-picker";
import { Icon } from "@/components/icons";
import { AttachmentStrip, SentImage, useImageAttachments } from "@/components/image-attachments";
import { Markdown } from "@/components/markdown";
import { FileCard } from "@/components/file-card";
import { ImageViewer, MediaCard, MediaViewer, type MediaItem } from "@/components/media";
import { PickerRow, PickerSheet, SheetNote, SheetSection } from "@/components/picker-sheet";
import { SubagentStrip } from "@/components/subagents";
import { QuestionCard } from "@/components/question-card";
import { WorkRowView } from "@/components/thread";
import {
  Chip,
  ChipRow,
  DiffCounts,
  EmptyState,
  ErrorBanner,
  IconButton,
  InlineSpinner,
  Mono,
  Segmented,
  SkeletonRows,
  StatusDot,
} from "@/components/ui";
import type { ModelReasoning, SessionDiffFile, SessionSnapshot } from "@/lib/api-types";
import { ApiError } from "@/lib/api";
import { ATTACHMENT_ONLY_MESSAGE } from "@/lib/attachments";
import { useApi } from "@/lib/auth";
import {
  effortLabel,
  HARNESS_LABELS,
  modelDisplayName,
  sessionTitle,
  STATUS_LABELS,
} from "@/lib/format";
import { haptics } from "@/lib/haptics";
import { useKeyboardHeight } from "@/lib/keyboard";
import { latestPromptSelection, resolveEffort, sessionModelChoices } from "@/lib/models";
import {
  diffSummary,
  isWorking,
  statusTone,
  useAgentOwnedChild,
  useCanvas,
  useSessionDiff,
  useSessionSnapshot,
  useSubagents,
} from "@/lib/hooks";
import { fonts, radius, spacing, type, type Palette } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";
import { buildThread, buildTimeline, latestUserMessageId, type ThreadRow } from "@/lib/timeline";

type Tab = "chat" | "changes";

/** An image sent with a prompt. */
type SentAttachment = { attachmentId: string; name: string };

/** How close to the end of the thread counts as "at the bottom", where new activity follows. */
const STICK_TO_BOTTOM_THRESHOLD = 120;

const SANDBOX_STARTING = ["pending", "spawning", "connecting", "warming"];

const CHILD_RESULT_OUTCOMES = { completed: "Finished", failed: "Failed", stopped: "Stopped" };

/**
 * The model and effort picked here for each session's next prompts. The control plane records them on a
 * prompt only once it runs, so a pick is kept for the life of the app: a prompt queued behind a
 * running one still goes to it, and so does the next.
 */
const choices = new Map<string, ModelChoice>();

interface ModelChoice {
  model: string;
  /** Undefined for a model without reasoning efforts. */
  effort: string | undefined;
}

/** A child session's result in its parent: one compact line that opens to the full message. */
function ChildResultBubble({
  childName,
  outcome,
  content,
}: {
  childName: string;
  outcome: keyof typeof CHILD_RESULT_OUTCOMES;
  content: string;
}) {
  const colors = useColors();
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={`Result from ${childName}, ${CHILD_RESULT_OUTCOMES[outcome]}`}
      onPress={() => setOpen((value) => !value)}
      style={styles.childResult}
    >
      <View style={styles.childResultHeader}>
        <Icon name={open ? "chevronDown" : "chevronRight"} size={14} color={colors.textFaint} />
        <Text style={styles.childResultTitle} numberOfLines={1}>
          Result from {childName}
        </Text>
        <Text style={styles.childResultOutcome}>{CHILD_RESULT_OUTCOMES[outcome]}</Text>
      </View>
      {open ? <Markdown text={content} /> : null}
    </Pressable>
  );
}

/** A message from another session (or a person) in its recipient: one line that opens to the text. */
function SessionMessageBubble({
  senderName,
  senderSessionId,
  urgent,
  content,
}: {
  senderName: string;
  senderSessionId?: string;
  urgent: boolean;
  content: string;
}) {
  const colors = useColors();
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={`Message from ${senderName}${urgent ? ", urgent" : ""}`}
      onPress={() => setOpen((value) => !value)}
      style={styles.childResult}
    >
      <View style={styles.childResultHeader}>
        <Icon name={open ? "chevronDown" : "chevronRight"} size={14} color={colors.textFaint} />
        <Text style={styles.childResultTitle} numberOfLines={1}>
          Message from {senderName}
        </Text>
        {urgent ? <Text style={styles.childResultOutcome}>Urgent</Text> : null}
        {senderSessionId ? (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={`Open ${senderName}`}
            hitSlop={8}
            onPress={() =>
              router.push({ pathname: "/sessions/[id]", params: { id: senderSessionId } })
            }
          >
            <Text style={styles.sessionMessageLink}>Open</Text>
          </Pressable>
        ) : null}
      </View>
      {open ? <Markdown text={content} /> : null}
    </Pressable>
  );
}

function TimelineRow({
  item,
  sessionId,
  onOpenMedia,
  onOpenAttachment,
  latestMessageId,
  onAnswer,
  boardIds,
  onOpenBoard,
}: {
  item: ThreadRow;
  sessionId: string;
  onOpenMedia(item: MediaItem): void;
  onOpenAttachment(attachment: SentAttachment): void;
  /** The boards on the canvas now, or `null` until the canvas has loaded. */
  boardIds: ReadonlySet<string> | null;
  onOpenBoard(boardId: string): void;
  /** The turn of the newest message; a question from an earlier turn has been answered. */
  latestMessageId: string | null;
  onAnswer: ((text: string) => Promise<string | null>) | null;
}) {
  const colors = useColors();
  const styles = useStyles();
  switch (item.kind) {
    case "question":
      return (
        <QuestionCard
          questions={item.questions}
          answeredLater={latestMessageId !== null && latestMessageId !== item.messageId}
          onAnswer={onAnswer}
        />
      );
    case "canvas": {
      const onCanvas = boardIds?.has(item.boardId) ?? false;
      return (
        <CanvasCard
          item={item}
          removed={boardIds !== null && !onCanvas}
          onPress={onCanvas ? () => onOpenBoard(item.boardId) : undefined}
        />
      );
    }
    case "media":
      return <MediaCard sessionId={sessionId} item={item} onPress={() => onOpenMedia(item)} />;
    case "file":
      return <FileCard sessionId={sessionId} item={item} />;
    case "user":
      if (item.childResult) {
        return (
          <ChildResultBubble
            childName={item.childResult.childName}
            outcome={item.childResult.outcome}
            content={item.content}
          />
        );
      }
      if (item.sessionMessage) {
        return (
          <SessionMessageBubble
            senderName={item.sessionMessage.senderName}
            senderSessionId={item.sessionMessage.senderSessionId}
            urgent={item.sessionMessage.urgent}
            content={item.content}
          />
        );
      }
      return (
        <View style={styles.userTurn}>
          {item.author ? <Text style={styles.author}>{item.author}</Text> : null}
          {item.attachments?.length ? (
            <View style={styles.sentImages}>
              {item.attachments.map((attachment) => (
                <SentImage
                  key={attachment.attachmentId}
                  sessionId={sessionId}
                  attachment={attachment}
                  onPress={() => onOpenAttachment(attachment)}
                />
              ))}
            </View>
          ) : null}
          <View style={styles.userBubble}>
            <Text style={styles.userText} selectable>
              {item.content}
            </Text>
          </View>
        </View>
      );
    case "assistant":
      return <Markdown text={item.text} />;
    case "thought":
      return <Markdown text={item.text} muted />;
    case "work":
      return <WorkRowView row={item} />;
    case "error":
      return (
        <View style={styles.errorRow}>
          <Icon name="error" size={16} color={colors.diffRemoveText} />
          <Text style={styles.errorRowText} selectable>
            {item.message}
          </Text>
        </View>
      );
    case "notice": {
      const url = item.url;
      const tone =
        item.tone === "success" ? "success" : item.tone === "warning" ? "running" : "info";
      if (url) {
        return (
          <Pressable
            onPress={() => void WebBrowser.openBrowserAsync(url)}
            style={({ pressed }) => [styles.linkCard, pressed && { opacity: 0.7 }]}
            accessibilityRole="link"
          >
            <Icon name="pullRequest" size={18} color={colors.success} />
            <Text style={styles.linkCardText}>{item.message}</Text>
            <Icon name="external" size={16} color={colors.textFaint} />
          </Pressable>
        );
      }
      return (
        <View style={styles.notice}>
          <StatusDot tone={tone} size={6} />
          <Text style={styles.noticeText}>{item.message}</Text>
        </View>
      );
    }
  }
}

function fileStatusBadge(
  status: string,
  colors: Palette
): { label: string; color: string; background: string } {
  if (status === "added")
    return { label: "A", color: colors.success, background: colors.successTint };
  if (status === "deleted")
    return { label: "D", color: colors.danger, background: colors.dangerTint };
  if (status === "renamed") return { label: "R", color: colors.info, background: colors.infoTint };
  return { label: "M", color: colors.running, background: colors.runningTint };
}

/** A proportional add/remove bar, five cells wide, like a code host's diffstat. */
function DiffBar({ additions, deletions }: { additions: number; deletions: number }) {
  const colors = useColors();
  const styles = useStyles();
  const total = additions + deletions;
  const cells = 5;
  const added = total ? Math.round((additions / total) * cells) : 0;
  const removed = total ? Math.min(cells - added, Math.round((deletions / total) * cells)) : 0;
  return (
    <View style={styles.diffBar}>
      {Array.from({ length: cells }, (_, index) => (
        <View
          key={index}
          style={[
            styles.diffBarCell,
            {
              backgroundColor:
                index < added
                  ? colors.success
                  : index < added + removed
                    ? colors.danger
                    : colors.borderStrong,
            },
          ]}
        />
      ))}
    </View>
  );
}

function ChangesTab({
  sessionId,
  diff,
}: {
  sessionId: string;
  diff: ReturnType<typeof useSessionDiff>;
}) {
  const colors = useColors();
  const styles = useStyles();
  const { rows, additions, deletions, multiRepo } = useMemo(
    () => diffSummary(diff.data),
    [diff.data]
  );

  return (
    <FlatList
      data={rows}
      keyExtractor={({ repository, file }) => `${repository.position}:${file.id}`}
      refreshControl={
        <RefreshControl
          refreshing={diff.refreshing}
          tintColor={colors.textMuted}
          colors={[colors.accent]}
          progressBackgroundColor={colors.surfaceRaised}
          onRefresh={diff.refresh}
        />
      }
      ListHeaderComponent={
        <>
          {diff.error ? (
            <ErrorBanner message={diff.error} onRetry={() => void diff.refresh()} />
          ) : null}
          {diff.loading ? <SkeletonRows count={4} inset={spacing.lg + 30} /> : null}
          {rows.length ? (
            <View style={styles.changesSummary}>
              <Text style={styles.changesSummaryText}>
                {rows.length} {rows.length === 1 ? "file" : "files"} changed
              </Text>
              <DiffCounts additions={additions} deletions={deletions} />
              <DiffBar additions={additions} deletions={deletions} />
            </View>
          ) : null}
        </>
      }
      ListEmptyComponent={
        diff.data ? (
          <EmptyState
            icon="diff"
            title="No changes yet"
            detail={diff.data.unavailableReason ?? "Files the agent changes show up here."}
          />
        ) : undefined
      }
      renderItem={({ item: { repository, file, revisionId } }) => (
        <FileRow
          file={file}
          repo={multiRepo ? `${repository.repoOwner}/${repository.repoName}` : null}
          onPress={() => {
            haptics.tap();
            router.push({
              pathname: "/sessions/[id]/diff",
              params: {
                id: sessionId,
                revisionId,
                fileId: file.id,
                path: file.path,
              },
            });
          }}
        />
      )}
      contentContainerStyle={{ paddingBottom: spacing.xl }}
      ItemSeparatorComponent={() => <View style={styles.separator} />}
    />
  );
}

function FileRow({
  file,
  repo,
  onPress,
}: {
  file: SessionDiffFile;
  repo: string | null;
  onPress(): void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const status = fileStatusBadge(file.status, colors);
  const slash = file.path.lastIndexOf("/");
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.fileRow, pressed && { backgroundColor: colors.surface }]}
      accessibilityRole="button"
      accessibilityLabel={`${file.path}, ${file.status}`}
    >
      <View style={[styles.fileStatus, { backgroundColor: status.background }]}>
        <Text style={[styles.fileStatusText, { color: status.color }]}>{status.label}</Text>
      </View>
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={styles.fileName} numberOfLines={1}>
          {file.path.slice(slash + 1)}
        </Text>
        <Mono numberOfLines={1} style={{ color: colors.textFaint }}>
          {(repo ? `${repo} · ` : "") + (slash > 0 ? file.path.slice(0, slash) : "/")}
        </Mono>
      </View>
      <DiffCounts additions={file.additions ?? 0} deletions={file.deletions ?? 0} />
      <Icon name="chevronRight" size={16} color={colors.textFaint} />
    </Pressable>
  );
}

/** Where the session runs and with what, in two quiet lines under the title. */
function SessionMeta({
  snapshot,
  working,
  model,
  effort,
}: {
  snapshot: SessionSnapshot;
  working: boolean;
  /** The model the next prompt goes to. */
  model: string | undefined;
  /** The reasoning effort it runs at. */
  effort: string | undefined;
}) {
  const colors = useColors();
  const styles = useStyles();
  const { session } = snapshot;
  const starting = working && SANDBOX_STARTING.includes(session.sandboxStatus);
  const statusText = starting ? "Starting" : working ? "Working" : STATUS_LABELS[session.status];
  const statusColor = working
    ? colors.running
    : session.status === "failed"
      ? colors.danger
      : colors.textMuted;
  const details = [
    HARNESS_LABELS[session.harness] ?? session.harness,
    modelDisplayName(model),
    effort ? effortLabel(effort) : null,
    session.totalCost ? `$${session.totalCost.toFixed(2)}` : null,
  ].filter(Boolean);
  return (
    <View style={styles.metaBlock}>
      <View style={styles.metaRow}>
        {working ? <InlineSpinner /> : <StatusDot tone={statusTone(session.status)} size={7} />}
        <Text style={[styles.metaStatus, { color: statusColor }]}>{statusText}</Text>
        {session.repoName ? (
          <>
            <Text style={styles.metaSeparator}>·</Text>
            <Text style={styles.metaText} numberOfLines={1}>
              {session.repoName}
            </Text>
          </>
        ) : null}
        {session.branchName ? (
          <>
            <Icon name="branch" size={13} color={colors.textFaint} />
            <Mono numberOfLines={1} style={styles.metaBranch}>
              {session.branchName}
            </Mono>
          </>
        ) : null}
      </View>
      <Text style={styles.metaDetails} numberOfLines={1}>
        {details.join("  ·  ")}
      </Text>
    </View>
  );
}

export default function SessionScreen() {
  const colors = useColors();
  const styles = useStyles();
  // `?tab=changes` opens straight onto the changes, for links that point at them.
  const { id, tab: initialTab } = useLocalSearchParams<{ id: string; tab?: string }>();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight();
  const keyboardVisible = keyboardHeight > 0;
  const { api, connection } = useApi();
  const sheet = useActionSheet();
  const { data, error, loading, refreshing, refresh } = useSessionSnapshot(id);
  const [tab, setTab] = useState<Tab>(initialTab === "changes" ? "changes" : "chat");
  const [draft, setDraft] = useState("");
  const attachments = useImageAttachments();
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  // The queued prompt being sent now, while its request is in flight.
  const [sendingNowId, setSendingNowId] = useState<string | null>(null);
  const [viewing, setViewing] = useState<MediaItem | null>(null);
  const [viewingAttachment, setViewingAttachment] = useState<SentAttachment | null>(null);
  const [viewingBoardId, setViewingBoardId] = useState<string | null>(null);
  const [enabledModels, setEnabledModels] = useState<string[] | null>(null);
  const [modelReasoning, setModelReasoning] = useState<ModelReasoning>({});
  const [choice, setChoice] = useState<ModelChoice | null>(() => choices.get(id) ?? null);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  // Whether the keyboard was up when the model picker opened, so it comes back after.
  const refocus = useRef(false);
  const threadRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const atBottom = useRef(true);
  const scrolledOnce = useRef(false);
  // How the reader is moving the thread, if they are: with a finger down, or by a fling.
  const readerScroll = useRef<"drag" | "fling" | null>(null);

  const session = data?.session;
  const working = isWorking(data);
  const { subagents, children } = useSubagents(id, data);
  const diff = useSessionDiff(id, working);
  const canvas = useCanvas(id, working);
  const boardIds = useMemo(
    () => (canvas.data ? new Set(canvas.boards.map((board) => board.id)) : null),
    [canvas.data, canvas.boards]
  );
  const hasBoards = canvas.boards.length > 0;
  const diffTotals = useMemo(() => diffSummary(diff.data), [diff.data]);
  const timelineItems = useMemo(() => buildTimeline(data?.timeline.events ?? []), [data]);
  const timeline = useMemo(() => buildThread(timelineItems, { working }), [timelineItems, working]);
  const latestMessageId = useMemo(() => latestUserMessageId(timelineItems), [timelineItems]);
  // The running work row already shows what the agent is doing; the footer covers the gaps.
  const showsLiveWork = timeline.some((row) => row.kind === "work" && row.running);
  const canPrompt = session?.capabilities?.canCollaborate ?? true;
  // Sending a queued prompt now stops the turn in progress, so it takes Stop's permission.
  const canSendNow = session?.capabilities?.canManageLifecycle ?? true;
  const archived = session?.status === "archived";
  const pullRequestUrl = useMemo(
    () =>
      [...(data?.artifacts ?? [])]
        .reverse()
        .find((artifact) => artifact.type === "pr" && artifact.url)?.url ?? null,
    [data?.artifacts]
  );
  const pullRequestNumber = useMemo(() => {
    const artifact = [...(data?.artifacts ?? [])].reverse().find((item) => item.type === "pr");
    const value = artifact?.metadata?.number;
    return typeof value === "number" ? value : null;
  }, [data?.artifacts]);
  const { agentOwned, refresh: refreshOwnership } = useAgentOwnedChild(
    id,
    session?.parentSessionId
  );
  const [takingOver, setTakingOver] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.getModelPreferences().then(
      (preferences) => {
        if (cancelled) return;
        setEnabledModels(preferences.enabledModels);
        setModelReasoning(preferences.modelReasoning ?? {});
      },
      // Without the list, the session's own model is still offered.
      () => {
        if (!cancelled) setEnabledModels([]);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [api]);

  // What the session runs on now: its latest prompt's model and effort, or its own until one says.
  const latestPrompt = useMemo(
    () => latestPromptSelection(data?.timeline.events ?? []),
    [data?.timeline.events]
  );
  const currentModel = latestPrompt.model ?? session?.model;
  const reasoningOf = (value: string | undefined) =>
    session && value ? modelReasoning[session.harness]?.[value] : undefined;
  const currentEffort = resolveEffort(
    reasoningOf(currentModel),
    latestPrompt.effort,
    session?.reasoningEffort
  );
  // What the next prompt goes to: the choice made here, or what the session runs on.
  const model = choice?.model ?? currentModel;
  const reasoning = reasoningOf(model);
  const effort = choice ? choice.effort : currentEffort;
  const modelChoices = useMemo(
    () =>
      session
        ? sessionModelChoices(session.harness, enabledModels ?? [], [session.model, currentModel])
        : [],
    [session, enabledModels, currentModel]
  );

  const choose = (next: ModelChoice) => {
    // Picking what the session runs on clears the pick, so prompts follow the session again.
    const override = next.model === currentModel && next.effort === currentEffort ? null : next;
    if (override) choices.set(id, override);
    else choices.delete(id);
    setChoice(override);
  };

  /** The sheet stays open for a model with efforts, to set one; otherwise the choice is made. */
  const chooseModel = (next: string) => {
    const config = reasoningOf(next);
    if (next !== model) {
      choose({ model: next, effort: next === currentModel ? currentEffort : config?.default });
    }
    if (!config || config.efforts.length < 2) setModelPickerOpen(false);
  };

  const openModelPicker = () => {
    refocus.current = Boolean(inputRef.current?.isFocused());
    Keyboard.dismiss();
    setModelPickerOpen(true);
  };

  const takeOver = useCallback(async () => {
    setTakingOver(true);
    try {
      await api.takeOver(id);
      haptics.success();
      await refreshOwnership();
    } catch (cause) {
      setSendError(cause instanceof Error ? cause.message : "Could not take over");
    } finally {
      setTakingOver(false);
    }
  }, [api, id, refreshOwnership]);

  // Archiving a session whose own child sessions still run asks first: they are cancelled.
  const archive = useCallback(
    async (sessionId: string) => {
      try {
        await api.archive(sessionId);
        haptics.success();
        router.back();
      } catch (cause) {
        if (!(cause instanceof ApiError) || cause.code !== "owned_children_running") {
          setSendError(cause instanceof Error ? cause.message : "Could not archive");
          return;
        }
        sheet.confirm({
          title: "Child sessions are running",
          message: cause.message,
          confirmLabel: "Archive anyway",
          icon: "archive",
          onConfirm: () =>
            void api.archive(sessionId, { force: true }).then(
              () => router.back(),
              (error: unknown) =>
                setSendError(error instanceof Error ? error.message : "Could not archive")
            ),
        });
      }
    },
    [api, sheet]
  );

  const openActions = useCallback(() => {
    if (!session) return;
    haptics.tap();
    const webUrl = `${connection.webOrigin}/session/${encodeURIComponent(session.id)}`;
    const actions: SheetAction[] = [
      {
        label: "Open in browser",
        icon: "external",
        onPress: () => void WebBrowser.openBrowserAsync(webUrl),
      },
      archived
        ? {
            label: "Unarchive",
            icon: "unarchive",
            onPress: () => void api.unarchive(session.id).then(refresh),
          }
        : {
            label: "Archive",
            icon: "archive",
            destructive: true,
            onPress: () => void archive(session.id),
          },
    ];
    if (pullRequestUrl)
      actions.unshift({
        label: "Open pull request",
        icon: "pullRequest",
        onPress: () => void WebBrowser.openBrowserAsync(pullRequestUrl),
      });
    if (hasBoards)
      actions.unshift({
        label: "Canvas",
        icon: "canvas",
        onPress: () =>
          router.push({ pathname: "/sessions/[id]/canvas", params: { id: session.id } }),
      });
    if (agentOwned && !archived)
      actions.unshift({ label: "Take over", icon: "hand", onPress: () => void takeOver() });
    sheet.show({ title: sessionTitle(session), actions });
  }, [
    sheet,
    session,
    connection.webOrigin,
    archived,
    api,
    refresh,
    archive,
    agentOwned,
    takeOver,
    pullRequestUrl,
    hasBoards,
  ]);

  useLayoutEffect(() => {
    navigation.setOptions({
      title: session ? sessionTitle(session) : "",
      headerRight: () => <IconButton icon="more" label="Session actions" onPress={openActions} />,
    });
  }, [navigation, session, openActions]);

  const selectTab = (next: Tab) => {
    setTab(next);
    // While the agent works the changes move under it; read them fresh when they are opened.
    if (next === "changes" && working) void diff.refresh();
  };

  const send = async () => {
    const text = draft.trim();
    const images = attachments.images;
    if ((!text && !images.length) || !session) return;
    setSending(true);
    setSendError(null);
    try {
      const uploaded = await api.uploadAttachments(session.id, images);
      await api.sendPrompt(session.id, text || ATTACHMENT_ONLY_MESSAGE, {
        attachments: uploaded,
        model,
        reasoningEffort: effort,
      });
      setDraft("");
      attachments.clear();
      haptics.success();
      atBottom.current = true;
      await refresh();
    } catch (cause) {
      haptics.error();
      setSendError(cause instanceof Error ? cause.message : "Could not send");
    } finally {
      setSending(false);
    }
  };

  // The agent's question cards answer through the same prompt as the composer.
  const answerQuestion = async (text: string): Promise<string | null> => {
    if (!session) return "The session isn't loaded yet.";
    try {
      await api.sendPrompt(session.id, text, { model, reasoningEffort: effort });
      haptics.success();
      atBottom.current = true;
      await refresh();
      return null;
    } catch (cause) {
      haptics.error();
      return cause instanceof Error ? cause.message : "Could not send";
    }
  };

  const stop = async () => {
    if (!session) return;
    haptics.firm();
    try {
      await api.stop(session.id);
      await refresh();
    } catch (cause) {
      setSendError(cause instanceof Error ? cause.message : "Could not stop");
    }
  };

  /** Run a queued prompt next, stopping the turn in progress. */
  const sendNow = async (messageId: string) => {
    if (!session || sendingNowId) return;
    haptics.firm();
    setSendingNowId(messageId);
    try {
      await api.sendPromptNow(session.id, messageId);
      atBottom.current = true;
      await refresh();
    } catch (cause) {
      haptics.error();
      setSendError(cause instanceof Error ? cause.message : "Could not send it now");
    } finally {
      setSendingNowId(null);
    }
  };

  /** Scroll to the newest activity if the reader is at the end, once layout has settled. */
  const followEnd = (animated: boolean) => {
    if (!atBottom.current) return;
    requestAnimationFrame(() => {
      // The reader may have started scrolling since.
      if (atBottom.current) threadRef.current?.scrollToEnd({ animated });
    });
    scrolledOnce.current = true;
  };

  /** Following stops while the reader is scrolling, so new activity never fights their finger. */
  const onReaderScrollStart = (kind: "drag" | "fling") => {
    readerScroll.current = kind;
    atBottom.current = false;
  };

  const onReaderScrollEnd = (
    kind: "drag" | "fling",
    event: NativeSyntheticEvent<NativeScrollEvent>
  ) => {
    // iOS also reports our own animated scrolls ending as a fling's end, even with a finger down.
    if (readerScroll.current !== kind) return;
    readerScroll.current = null;
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    atBottom.current =
      contentOffset.y + layoutMeasurement.height >= contentSize.height - STICK_TO_BOTTOM_THRESHOLD;
  };

  if (!session) {
    return (
      <View style={styles.screen}>
        {error ? (
          <ErrorBanner message={error} onRetry={() => void refresh()} />
        ) : loading ? (
          <View style={{ paddingTop: spacing.lg }}>
            <SkeletonRows count={5} inset={spacing.lg} />
          </View>
        ) : (
          <EmptyState icon="search" title="Session not found" />
        )}
      </View>
    );
  }

  const openMedia = (item: MediaItem) => {
    if (item.mediaType === "screenshot") setViewing(item);
    else
      router.push({
        pathname: "/sessions/[id]/video",
        params: { id: session.id, artifactId: item.artifactId, caption: item.caption },
      });
  };

  const queued = data?.promptQueue.filter((item) => item.status === "pending") ?? [];
  const showComposer = !archived && canPrompt;
  const fileCount = diffTotals.rows.length;
  const showQuickActions = tab === "chat";
  const hasDraft = draft.trim().length > 0 || attachments.images.length > 0;
  const canSend = hasDraft && !sending;

  return (
    <View style={[styles.screen, { paddingBottom: keyboardHeight }]}>
      <View style={styles.header}>
        <SessionMeta snapshot={data} working={working} model={model} effort={effort} />
        <SubagentStrip sessionId={session.id} subagents={subagents} childSessions={children} />
        <Segmented<Tab>
          value={tab}
          onChange={selectTab}
          options={[
            { value: "chat", label: "Chat" },
            {
              value: "changes",
              label: "Changes",
              detail: fileCount ? (
                <DiffCounts additions={diffTotals.additions} deletions={diffTotals.deletions} />
              ) : null,
            },
          ]}
        />
      </View>

      {tab === "chat" ? (
        // Not a FlatList: that estimates the height of rows it hasn't rendered, so its end moves as
        // rows render and following it makes the thread jump. A snapshot's timeline is capped by
        // the control plane, so rendering every row is affordable.
        <ScrollView
          ref={threadRef}
          contentContainerStyle={styles.timeline}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          onScrollBeginDrag={() => onReaderScrollStart("drag")}
          onScrollEndDrag={(event) => onReaderScrollEnd("drag", event)}
          onMomentumScrollBegin={() => onReaderScrollStart("fling")}
          onMomentumScrollEnd={(event) => onReaderScrollEnd("fling", event)}
          // Follow new activity only while the reader is at the end, so polling never yanks
          // someone who scrolled up to read.
          onContentSizeChange={() => followEnd(scrolledOnce.current)}
          // The thread also shrinks (the keyboard, quick actions appearing): stay at the end.
          onLayout={() => followEnd(false)}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={refresh}
              tintColor={colors.textMuted}
              colors={[colors.accent]}
              progressBackgroundColor={colors.surfaceRaised}
            />
          }
        >
          {data?.timeline.hasMore ? (
            <Text style={styles.olderHint}>Earlier activity is in the web app.</Text>
          ) : null}
          {data?.spawnError ? (
            <ErrorBanner message={data.spawnError} style={{ margin: 0 }} />
          ) : null}
          {timeline.map((item) => (
            <TimelineRow
              key={item.key}
              item={item}
              sessionId={session.id}
              onOpenMedia={openMedia}
              onOpenAttachment={setViewingAttachment}
              latestMessageId={latestMessageId}
              onAnswer={showComposer ? answerQuestion : null}
              boardIds={boardIds}
              onOpenBoard={setViewingBoardId}
            />
          ))}
          {timeline.length === 0 && !working ? (
            <EmptyState
              icon="arrowUp"
              title="No activity yet"
              detail="Send a prompt to get the agent started."
            />
          ) : null}
          {queued.map((item) => (
            <View key={item.messageId} style={styles.userTurn}>
              <View style={styles.queuedHeader}>
                <Text style={[styles.author, styles.queuedFaded]}>Queued</Text>
                {canSendNow ? (
                  <Pressable
                    onPress={() => void sendNow(item.messageId)}
                    disabled={sendingNowId !== null}
                    hitSlop={10}
                    style={({ pressed }) => [
                      styles.sendNow,
                      sendingNowId !== null &&
                        sendingNowId !== item.messageId && {
                          opacity: 0.4,
                        },
                      pressed && { opacity: 0.7 },
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel="Send now"
                    accessibilityHint="Stops the current turn and runs this message next"
                    accessibilityState={{
                      disabled: sendingNowId !== null,
                      busy: sendingNowId === item.messageId,
                    }}
                  >
                    {sendingNowId === item.messageId ? (
                      <InlineSpinner color={colors.accent} />
                    ) : (
                      <Icon name="arrowUp" size={12} color={colors.accent} />
                    )}
                    <Text style={styles.sendNowLabel}>Send now</Text>
                  </Pressable>
                ) : null}
              </View>
              <View style={[styles.userBubble, styles.queuedBubble, styles.queuedFaded]}>
                <Text style={styles.userText}>{item.content}</Text>
              </View>
            </View>
          ))}
          {working && !showsLiveWork ? (
            <View style={styles.working}>
              <InlineSpinner />
              <Text style={styles.workingText}>
                {SANDBOX_STARTING.includes(session.sandboxStatus)
                  ? "Starting the sandbox…"
                  : "Working…"}
              </Text>
            </View>
          ) : null}
        </ScrollView>
      ) : (
        <ChangesTab sessionId={session.id} diff={diff} />
      )}

      {error || sendError ? (
        <ErrorBanner
          message={(sendError ?? error)!}
          onDismiss={sendError ? () => setSendError(null) : undefined}
          style={styles.inlineError}
        />
      ) : null}

      {!archived && canPrompt && agentOwned ? (
        <View style={styles.ownedBar}>
          <Text style={styles.ownedBarText}>
            An agent runs this session; its results go back to that agent.
          </Text>
          <Chip
            label={takingOver ? "Taking over…" : "Take over"}
            disabled={takingOver}
            selected
            onPress={() => void takeOver()}
          />
        </View>
      ) : null}

      {showComposer ? (
        <View
          style={[
            styles.composerArea,
            { paddingBottom: keyboardVisible ? spacing.sm : Math.max(insets.bottom, spacing.md) },
          ]}
        >
          {showQuickActions ? (
            <ChipRow style={styles.quickActions}>
              <Chip
                icon="cpu"
                label={`${modelDisplayName(model).replace(/^Claude /, "")}${effort ? ` · ${effortLabel(effort)}` : ""}`}
                selected={model !== session.model}
                accessibilityLabel={`Model: ${modelDisplayName(model)}${effort ? `, ${effortLabel(effort)} effort` : ""}. Change the model or effort for your next messages`}
                onPress={openModelPicker}
              />
              {fileCount ? (
                <Chip
                  icon="diff"
                  label={`${fileCount} ${fileCount === 1 ? "file" : "files"}`}
                  onPress={() => selectTab("changes")}
                  trailing={
                    <DiffCounts additions={diffTotals.additions} deletions={diffTotals.deletions} />
                  }
                />
              ) : null}
              {pullRequestUrl ? (
                <Chip
                  icon="pullRequest"
                  label={pullRequestNumber ? `PR #${pullRequestNumber}` : "Pull request"}
                  onPress={() => void WebBrowser.openBrowserAsync(pullRequestUrl)}
                />
              ) : null}
            </ChipRow>
          ) : null}
          <AttachmentStrip
            images={attachments.images}
            error={attachments.error}
            onRemove={attachments.remove}
            disabled={sending}
            style={styles.attachments}
          />
          <View style={styles.composer}>
            <Pressable
              onPress={() => void attachments.pick()}
              disabled={sending}
              hitSlop={6}
              style={({ pressed }) => [
                styles.attachButton,
                pressed && { backgroundColor: colors.surfacePressed },
                sending && { opacity: 0.4 },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Attach images"
            >
              <Icon name="image" size={20} color={colors.textMuted} />
            </Pressable>
            <TextInput
              ref={inputRef}
              value={draft}
              onChangeText={setDraft}
              placeholder={working ? "Queue a follow-up…" : "Reply to the agent…"}
              placeholderTextColor={colors.textFaint}
              style={styles.composerInput}
              multiline
              accessibilityLabel="Message"
            />
            {working && !hasDraft ? (
              <Pressable
                onPress={stop}
                style={({ pressed }) => [
                  styles.sendButton,
                  styles.stopButton,
                  pressed && { opacity: 0.8 },
                ]}
                accessibilityRole="button"
                accessibilityLabel="Stop the agent"
              >
                <View style={styles.stopGlyph} />
              </Pressable>
            ) : (
              <Pressable
                onPress={send}
                disabled={!canSend}
                style={({ pressed }) => [
                  styles.sendButton,
                  !canSend && styles.sendButtonDisabled,
                  pressed && { opacity: 0.85 },
                ]}
                accessibilityRole="button"
                accessibilityLabel={working ? "Queue message" : "Send"}
                accessibilityState={{ disabled: !canSend, busy: sending }}
              >
                {sending ? (
                  <InlineSpinner color={colors.accentText} />
                ) : (
                  <Icon
                    name="arrowUp"
                    size={18}
                    strokeWidth={2.6}
                    color={canSend ? colors.accentText : colors.textFaint}
                  />
                )}
              </Pressable>
            )}
          </View>
        </View>
      ) : null}

      <PickerSheet
        open={modelPickerOpen}
        title="Model"
        onClose={() => setModelPickerOpen(false)}
        onClosed={() => {
          if (refocus.current) inputRef.current?.focus();
        }}
        footer={
          <>
            <EffortPicker
              config={reasoning}
              value={effort}
              onChange={(next) => model && choose({ model, effort: next })}
            />
            <SheetNote>
              {`Your next messages in this session go to the model picked here. ${
                HARNESS_LABELS[session.harness] ?? session.harness
              } keeps the conversation so far.`}
            </SheetNote>
          </>
        }
      >
        <ScrollView>
          <SheetSection title={HARNESS_LABELS[session.harness] ?? session.harness} />
          {modelChoices.map((option) => (
            <PickerRow
              key={option}
              label={modelDisplayName(option)}
              detail={option === session.model ? "The session's model" : null}
              icon="cpu"
              selected={option === model}
              onPress={() => chooseModel(option)}
            />
          ))}
        </ScrollView>
      </PickerSheet>

      {viewing ? (
        <MediaViewer sessionId={session.id} item={viewing} onClose={() => setViewing(null)} />
      ) : null}

      {viewingAttachment ? (
        <ImageViewer
          source={api.attachmentSource(session.id, viewingAttachment.attachmentId)}
          caption={viewingAttachment.name}
          onClose={() => setViewingAttachment(null)}
        />
      ) : null}

      {viewingBoardId ? (
        <BoardViewer
          sessionId={session.id}
          boards={canvas.boards}
          initialBoardId={viewingBoardId}
          onClose={() => setViewingBoardId(null)}
        />
      ) : null}
    </View>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    header: {
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.xs,
      paddingBottom: spacing.md,
      gap: spacing.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    metaBlock: { gap: 3 },
    metaRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    metaStatus: { ...type.footnote, fontWeight: "600" },
    metaSeparator: { ...type.footnote, color: colors.textFaint },
    metaText: { ...type.footnote, color: colors.textMuted, flexShrink: 1 },
    metaBranch: { flexShrink: 1, color: colors.textMuted },
    metaDetails: { ...type.caption, color: colors.textFaint },
    timeline: {
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.lg,
      paddingBottom: spacing.xl,
      gap: spacing.lg,
    },
    olderHint: { ...type.caption, color: colors.textFaint, textAlign: "center" },
    sentImages: {
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "flex-end",
      gap: spacing.xs,
      maxWidth: "86%",
    },
    userTurn: { alignItems: "flex-end", gap: 4, marginTop: spacing.sm },
    userBubble: {
      maxWidth: "86%",
      backgroundColor: colors.surfaceRaised,
      borderRadius: radius.xl,
      borderBottomRightRadius: radius.sm,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    queuedBubble: {
      backgroundColor: "transparent",
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: colors.borderStrong,
    },
    author: { ...type.caption, color: colors.textFaint, fontWeight: "600", marginRight: 4 },
    queuedHeader: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
    queuedFaded: { opacity: 0.6 },
    sendNow: { flexDirection: "row", alignItems: "center", gap: 3 },
    sendNowLabel: { ...type.caption, color: colors.accent, fontWeight: "600" },
    userText: { ...type.body, color: colors.text },
    childResult: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderStrong,
      backgroundColor: colors.surface,
      borderRadius: radius.lg,
      paddingHorizontal: spacing.md,
      paddingVertical: 10,
      gap: spacing.sm,
    },
    childResultHeader: { flexDirection: "row", alignItems: "center", gap: 6 },
    childResultTitle: { ...type.footnote, flex: 1, color: colors.text, fontWeight: "600" },
    childResultOutcome: { ...type.caption, color: colors.textMuted },
    sessionMessageLink: { ...type.caption, color: colors.accent, fontWeight: "600" },
    ownedBar: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.sm,
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.sm,
    },
    ownedBarText: { ...type.footnote, flex: 1, color: colors.textMuted },
    errorRow: {
      flexDirection: "row",
      gap: spacing.sm,
      backgroundColor: colors.dangerTint,
      borderRadius: radius.md,
      padding: spacing.md,
    },
    errorRowText: { ...type.subhead, flex: 1, color: colors.diffRemoveText },
    notice: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingLeft: 2 },
    noticeText: { ...type.footnote, color: colors.textMuted },
    linkCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.md,
      minHeight: 48,
      paddingHorizontal: spacing.md,
      borderRadius: radius.lg,
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderStrong,
    },
    linkCardText: { ...type.subhead, flex: 1, color: colors.text, fontWeight: "500" },
    working: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: spacing.md },
    workingText: { ...type.footnote, color: colors.textMuted },
    inlineError: { marginHorizontal: spacing.lg, marginTop: spacing.sm, marginBottom: 0 },
    composerArea: { paddingTop: spacing.sm, gap: spacing.sm, backgroundColor: colors.background },
    quickActions: { marginBottom: 2 },
    composer: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: spacing.sm,
      marginHorizontal: spacing.md,
      paddingLeft: 6,
      paddingRight: 6,
      paddingVertical: 6,
      borderRadius: 24,
      backgroundColor: colors.surfaceRaised,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderStrong,
    },
    attachments: { marginHorizontal: spacing.lg },
    attachButton: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
    },
    composerInput: {
      ...type.body,
      flex: 1,
      minHeight: 36,
      maxHeight: 160,
      color: colors.text,
      paddingTop: Platform.OS === "ios" ? 8 : 6,
      paddingBottom: Platform.OS === "ios" ? 8 : 6,
      textAlignVertical: "center",
    },
    sendButton: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: colors.accent,
      alignItems: "center",
      justifyContent: "center",
    },
    sendButtonDisabled: { backgroundColor: colors.surfacePressed },
    stopButton: { backgroundColor: colors.text },
    stopGlyph: { width: 12, height: 12, borderRadius: 3, backgroundColor: colors.background },
    changesSummary: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.md,
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.lg,
      paddingBottom: spacing.sm,
    },
    changesSummaryText: { ...type.label, flex: 1, color: colors.textMuted },
    diffBar: { flexDirection: "row", gap: 2 },
    diffBarCell: { width: 7, height: 7, borderRadius: 1.5 },
    fileRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.md,
      paddingHorizontal: spacing.lg,
      paddingVertical: 10,
      minHeight: 56,
    },
    fileStatus: {
      width: 22,
      height: 22,
      borderRadius: radius.sm,
      alignItems: "center",
      justifyContent: "center",
    },
    fileStatusText: { fontFamily: fonts.mono, fontSize: 12, fontWeight: "700" },
    fileName: { ...type.callout, color: colors.text },
    separator: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: colors.border,
      marginLeft: spacing.lg + 22 + spacing.md,
    },
  })
);
