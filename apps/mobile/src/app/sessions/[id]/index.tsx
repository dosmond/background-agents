import * as Haptics from "expo-haptics";
import { router, useLocalSearchParams, useNavigation } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { MediaCard, MediaViewer, type MediaItem } from "@/components/media";
import { EmptyState, ErrorBanner, Mono, Pill, StatusDot } from "@/components/ui";
import type { SessionDiffFile } from "@/lib/api-types";
import { useApi } from "@/lib/auth";
import {
  HARNESS_LABELS,
  modelDisplayName,
  repoLabel,
  sessionTitle,
  STATUS_LABELS,
} from "@/lib/format";
import { isWorking, statusTone, useSessionSnapshot } from "@/lib/hooks";
import { colors, fonts, radius, spacing } from "@/lib/theme";
import {
  buildThread,
  buildTimeline,
  workSummary,
  type ThreadRow,
  type ToolItem,
  type WorkRow,
} from "@/lib/timeline";
import { outputPreview } from "@/lib/tool-labels";

type Tab = "chat" | "changes";

/** One call in an expanded work row: name and short label; tap to see the head of its output. */
function ToolCallRow({ tool }: { tool: ToolItem }) {
  const [open, setOpen] = useState(false);
  const tone = tool.status === "running" ? "running" : tool.status === "error" ? "danger" : "muted";
  const preview = open && tool.output ? outputPreview(tool.output) : null;
  return (
    <Pressable
      onPress={() => tool.output && setOpen((value) => !value)}
      style={styles.toolCall}
      accessibilityRole={tool.output ? "button" : undefined}
    >
      <View style={styles.toolHeader}>
        <StatusDot tone={tone} size={5} />
        <Text style={styles.toolName}>{tool.name}</Text>
        <Mono style={styles.toolLabel} numberOfLines={1}>
          {tool.label}
        </Mono>
        {tool.output ? <Text style={styles.chevron}>{open ? "▾" : "▸"}</Text> : null}
      </View>
      {preview ? (
        <View style={styles.toolOutput}>
          <Mono style={styles.toolOutputText}>{preview.text}</Mono>
          {preview.hiddenLines > 0 ? (
            <Text style={styles.toolOutputMore}>
              {preview.hiddenLines} more {preview.hiddenLines === 1 ? "line" : "lines"}
            </Text>
          ) : null}
        </View>
      ) : null}
    </Pressable>
  );
}

/**
 * A turn's tool calls as one line: "Ran 14 tools · 2m 10s" once finished, or the call in progress
 * and a count of finished ones while it runs. Tap to list every call.
 */
function WorkRowView({ row }: { row: WorkRow }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.work}>
      <Pressable
        onPress={() => setOpen((value) => !value)}
        style={styles.workHeader}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        hitSlop={6}
      >
        {row.running ? (
          <>
            <ActivityIndicator size="small" color={colors.running} style={styles.workSpinner} />
            {row.current ? (
              <>
                <Text style={styles.workCurrentName}>{row.current.name}</Text>
                <Mono style={styles.toolLabel} numberOfLines={1}>
                  {row.current.label}
                </Mono>
              </>
            ) : (
              <Text style={[styles.workText, { flex: 1 }]}>Working…</Text>
            )}
            {row.finished > 0 ? <Text style={styles.workCount}>{row.finished} done</Text> : null}
          </>
        ) : (
          <>
            <Text style={styles.workText} numberOfLines={1}>
              {workSummary(row)}
            </Text>
            {row.failed > 0 ? <Text style={styles.workFailed}>· {row.failed} failed</Text> : null}
            <View style={{ flex: 1 }} />
          </>
        )}
        <Text style={styles.chevron}>{open ? "▾" : "▸"}</Text>
      </Pressable>
      {open ? (
        <View style={styles.workList}>
          {row.tools.map((tool) => (
            <ToolCallRow key={tool.key} tool={tool} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function TimelineRow({
  item,
  sessionId,
  onOpenMedia,
}: {
  item: ThreadRow;
  sessionId: string;
  onOpenMedia(item: MediaItem): void;
}) {
  switch (item.kind) {
    case "media":
      return <MediaCard sessionId={sessionId} item={item} onPress={() => onOpenMedia(item)} />;
    case "user":
      return (
        <View style={styles.userBubble}>
          {item.author ? <Text style={styles.author}>{item.author}</Text> : null}
          <Text style={styles.userText} selectable>
            {item.content}
          </Text>
        </View>
      );
    case "assistant":
      return (
        <Text style={styles.assistantText} selectable>
          {item.text.trim()}
        </Text>
      );
    case "work":
      return <WorkRowView row={item} />;
    case "error":
      return (
        <View style={styles.errorRow}>
          <Text style={styles.errorRowText} selectable>
            {item.message}
          </Text>
        </View>
      );
    case "notice":
      return (
        <View style={styles.notice}>
          <StatusDot
            tone={
              item.tone === "success" ? "success" : item.tone === "warning" ? "running" : "info"
            }
            size={6}
          />
          <Text style={styles.noticeText}>{item.message}</Text>
        </View>
      );
  }
}

function fileStatusLabel(status: string): { label: string; color: string } {
  if (status === "added") return { label: "A", color: colors.success };
  if (status === "deleted") return { label: "D", color: colors.danger };
  if (status === "renamed") return { label: "R", color: colors.info };
  return { label: "M", color: colors.running };
}

function ChangesTab({ sessionId }: { sessionId: string }) {
  const { api } = useApi();
  const [state, setState] = useState<Awaited<ReturnType<typeof api.getDiff>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setState(await api.getDiff(sessionId));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load changes");
    }
  }, [api, sessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo(() => {
    const current = state?.current;
    if (!current) return [];
    return current.repositories.flatMap((repository) =>
      (repository.files ?? []).map((file) => ({ repository, file, revisionId: current.revisionId }))
    );
  }, [state]);

  const totals = rows.reduce(
    (sum, { file }) => ({
      add: sum.add + (file.additions ?? 0),
      del: sum.del + (file.deletions ?? 0),
    }),
    { add: 0, del: 0 }
  );
  const multiRepo = (state?.current?.repositories.length ?? 0) > 1;

  return (
    <FlatList
      data={rows}
      keyExtractor={({ repository, file }) => `${repository.position}:${file.id}`}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={colors.textMuted}
          onRefresh={async () => {
            setRefreshing(true);
            await load();
            setRefreshing(false);
          }}
        />
      }
      ListHeaderComponent={
        <>
          {error ? <ErrorBanner message={error} /> : null}
          {rows.length ? (
            <View style={styles.changesSummary}>
              <Text style={styles.changesSummaryText}>
                {rows.length} {rows.length === 1 ? "file" : "files"} changed
              </Text>
              <Mono style={{ color: colors.diffAddText }}>+{totals.add}</Mono>
              <Mono style={{ color: colors.diffRemoveText }}>−{totals.del}</Mono>
            </View>
          ) : null}
        </>
      }
      ListEmptyComponent={
        state ? (
          <EmptyState
            title="No changes yet"
            detail={state.unavailableReason ?? "Files the agent changes show up here."}
          />
        ) : undefined
      }
      renderItem={({ item: { repository, file, revisionId } }) => (
        <FileRow
          file={file}
          repo={multiRepo ? `${repository.repoOwner}/${repository.repoName}` : null}
          onPress={() =>
            router.push({
              pathname: "/sessions/[id]/diff",
              params: { id: sessionId, revisionId, fileId: file.id, path: file.path },
            })
          }
        />
      )}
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
  const status = fileStatusLabel(file.status);
  const slash = file.path.lastIndexOf("/");
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.fileRow, pressed && { backgroundColor: colors.surface }]}
    >
      <Text style={[styles.fileStatus, { color: status.color }]}>{status.label}</Text>
      <View style={{ flex: 1 }}>
        <Text style={styles.fileName} numberOfLines={1}>
          {file.path.slice(slash + 1)}
        </Text>
        <Mono numberOfLines={1}>
          {(repo ? `${repo} · ` : "") + (slash > 0 ? file.path.slice(0, slash) : "/")}
        </Mono>
      </View>
      <Mono style={{ color: colors.diffAddText }}>+{file.additions ?? 0}</Mono>
      <Mono style={{ color: colors.diffRemoveText }}>−{file.deletions ?? 0}</Mono>
    </Pressable>
  );
}

export default function SessionScreen() {
  // `?tab=changes` opens straight onto the changes, for links that point at them.
  const { id, tab: initialTab } = useLocalSearchParams<{ id: string; tab?: string }>();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { api, connection } = useApi();
  const { data, error, loading, refreshing, refresh } = useSessionSnapshot(id);
  const [tab, setTab] = useState<Tab>(initialTab === "changes" ? "changes" : "chat");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<MediaItem | null>(null);
  const listRef = useRef<FlatList<ThreadRow>>(null);

  const session = data?.session;
  const working = isWorking(data);
  const timeline = useMemo(
    () => buildThread(buildTimeline(data?.timeline.events ?? []), { working }),
    [data, working]
  );
  // The running work row already shows what the agent is doing; the footer covers the gaps.
  const showsLiveWork = timeline.some((row) => row.kind === "work" && row.running);
  const canPrompt = session?.capabilities?.canCollaborate ?? true;
  const archived = session?.status === "archived";

  const openActions = useCallback(() => {
    if (!session) return;
    const webUrl = `${connection.webOrigin}/session/${encodeURIComponent(session.id)}`;
    const actions: { label: string; run(): void; destructive?: boolean }[] = [
      { label: "Open in browser", run: () => void WebBrowser.openBrowserAsync(webUrl) },
      archived
        ? { label: "Unarchive", run: () => void api.unarchive(session.id).then(refresh) }
        : {
            label: "Archive",
            destructive: true,
            run: () => void api.archive(session.id).then(() => router.back()),
          },
    ];
    if (Platform.OS === "ios") {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options: [...actions.map((action) => action.label), "Cancel"],
          cancelButtonIndex: actions.length,
          destructiveButtonIndex: actions.findIndex((action) => action.destructive),
        },
        (index) => actions[index]?.run()
      );
    } else {
      Alert.alert(sessionTitle(session), undefined, [
        ...actions.map((action) => ({ text: action.label, onPress: action.run })),
        { text: "Cancel", style: "cancel" as const },
      ]);
    }
  }, [session, connection.webOrigin, archived, api, refresh]);

  useLayoutEffect(() => {
    navigation.setOptions({
      title: session ? sessionTitle(session) : "",
      headerRight: () => (
        <Pressable onPress={openActions} hitSlop={10}>
          <Text style={{ color: colors.accent, fontSize: 22, fontWeight: "700" }}>⋯</Text>
        </Pressable>
      ),
    });
  }, [navigation, session, openActions]);

  const send = async () => {
    const content = draft.trim();
    if (!content || !session) return;
    setSending(true);
    setSendError(null);
    try {
      await api.sendPrompt(session.id, content);
      setDraft("");
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      await refresh();
    } catch (cause) {
      setSendError(cause instanceof Error ? cause.message : "Could not send");
    } finally {
      setSending(false);
    }
  };

  const stop = async () => {
    if (!session) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      await api.stop(session.id);
      await refresh();
    } catch (cause) {
      setSendError(cause instanceof Error ? cause.message : "Could not stop");
    }
  };

  if (!session) {
    return (
      <View style={styles.screen}>
        {error ? (
          <ErrorBanner message={error} />
        ) : loading ? null : (
          <EmptyState title="Session not found" />
        )}
      </View>
    );
  }

  // The app has no video player yet, so a recording opens in the web app.
  const openMedia = (item: MediaItem) => {
    if (item.mediaType === "screenshot") setViewing(item);
    else
      void WebBrowser.openBrowserAsync(
        `${connection.webOrigin}/session/${encodeURIComponent(session.id)}`
      );
  };

  const repo = repoLabel(session);
  const queued = data?.promptQueue.filter((item) => item.status === "pending") ?? [];

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? 100 : 0}
    >
      <View style={styles.meta}>
        <View style={styles.metaRow}>
          <StatusDot tone={working ? "running" : statusTone(session.status)} />
          <Text style={styles.metaStatus}>
            {working ? "Working" : STATUS_LABELS[session.status]}
          </Text>
          {repo ? (
            <Mono numberOfLines={1} style={{ flex: 1 }}>
              {repo}
              {session.branchName ? ` → ${session.branchName}` : ""}
            </Mono>
          ) : (
            <View style={{ flex: 1 }} />
          )}
        </View>
        <View style={styles.metaRow}>
          <Pill>{HARNESS_LABELS[session.harness] ?? session.harness}</Pill>
          <Pill>{modelDisplayName(session.model)}</Pill>
          {session.totalCost ? <Pill>${session.totalCost.toFixed(2)}</Pill> : null}
        </View>
        <View style={styles.tabs}>
          {(["chat", "changes"] as const).map((value) => (
            <Pressable
              key={value}
              onPress={() => setTab(value)}
              style={[styles.tab, tab === value && styles.tabActive]}
            >
              <Text style={[styles.tabText, tab === value && styles.tabTextActive]}>
                {value === "chat" ? "Chat" : "Changes"}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {tab === "chat" ? (
        <FlatList
          ref={listRef}
          data={timeline}
          keyExtractor={(item) => item.key}
          renderItem={({ item }) => (
            <TimelineRow item={item} sessionId={session.id} onOpenMedia={openMedia} />
          )}
          contentContainerStyle={styles.timeline}
          onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={refresh}
              tintColor={colors.textMuted}
            />
          }
          ListHeaderComponent={
            <>
              {data?.timeline.hasMore ? (
                <Text style={styles.olderHint}>Earlier activity is available in the browser.</Text>
              ) : null}
              {data?.spawnError ? <ErrorBanner message={data.spawnError} /> : null}
            </>
          }
          ListEmptyComponent={
            <EmptyState title="No activity yet" detail="Send a prompt to get the agent started." />
          }
          ListFooterComponent={
            <>
              {queued.map((item) => (
                <View key={item.messageId} style={[styles.userBubble, { opacity: 0.55 }]}>
                  <Text style={styles.author}>Queued</Text>
                  <Text style={styles.userText}>{item.content}</Text>
                </View>
              ))}
              {working && !showsLiveWork ? (
                <View style={styles.notice}>
                  <StatusDot tone="running" size={6} />
                  <Text style={styles.noticeText}>
                    {["pending", "spawning", "connecting", "warming"].includes(
                      session.sandboxStatus
                    )
                      ? "Starting the sandbox…"
                      : "Agent is working…"}
                  </Text>
                </View>
              ) : null}
            </>
          }
        />
      ) : (
        <ChangesTab sessionId={session.id} />
      )}

      {error ? <Text style={styles.inlineError}>{error}</Text> : null}
      {sendError ? <Text style={styles.inlineError}>{sendError}</Text> : null}

      {!archived && canPrompt ? (
        <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom, spacing.md) }]}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={working ? "Queue a follow-up…" : "Ask the agent…"}
            placeholderTextColor={colors.textFaint}
            style={styles.composerInput}
            multiline
          />
          {working && !draft.trim() ? (
            <Pressable
              onPress={stop}
              style={[styles.sendButton, { backgroundColor: colors.danger }]}
              accessibilityLabel="Stop"
            >
              <View style={styles.stopGlyph} />
            </Pressable>
          ) : (
            <Pressable
              onPress={send}
              disabled={!draft.trim() || sending}
              style={[styles.sendButton, { opacity: !draft.trim() || sending ? 0.4 : 1 }]}
              accessibilityLabel="Send"
            >
              <Text style={styles.sendGlyph}>↑</Text>
            </Pressable>
          )}
        </View>
      ) : null}

      {viewing ? (
        <MediaViewer sessionId={session.id} item={viewing} onClose={() => setViewing(null)} />
      ) : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  meta: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  metaRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  metaStatus: { color: colors.text, fontSize: 13, fontWeight: "600" },
  tabs: { flexDirection: "row", gap: spacing.lg, marginTop: spacing.xs },
  tab: { paddingVertical: spacing.sm, borderBottomWidth: 2, borderBottomColor: "transparent" },
  tabActive: { borderBottomColor: colors.accent },
  tabText: { color: colors.textMuted, fontSize: 14, fontWeight: "600" },
  tabTextActive: { color: colors.text },
  timeline: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xl },
  olderHint: { color: colors.textFaint, fontSize: 12, textAlign: "center" },
  userBubble: {
    alignSelf: "flex-end",
    maxWidth: "88%",
    backgroundColor: colors.surfaceRaised,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: 2,
  },
  author: { color: colors.textFaint, fontSize: 11, fontWeight: "600" },
  userText: { color: colors.text, fontSize: 15, lineHeight: 21 },
  assistantText: { color: colors.text, fontSize: 15, lineHeight: 22 },
  work: { gap: spacing.xs },
  workHeader: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 24 },
  workSpinner: { transform: [{ scale: 0.7 }], width: 14, height: 14 },
  workText: { color: colors.textMuted, fontSize: 13 },
  workCurrentName: { color: colors.textMuted, fontSize: 13, fontWeight: "600" },
  workCount: { color: colors.textFaint, fontSize: 12 },
  workFailed: { color: colors.diffRemoveText, fontSize: 13 },
  workList: {
    borderLeftWidth: 1,
    borderLeftColor: colors.border,
    marginLeft: 3,
    paddingLeft: spacing.md,
    gap: 2,
  },
  toolCall: { paddingVertical: 3, gap: spacing.xs },
  toolHeader: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  toolName: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  toolLabel: { flex: 1, fontSize: 12 },
  chevron: { color: colors.textFaint, fontSize: 12 },
  toolOutput: {
    backgroundColor: colors.codeBackground,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: spacing.sm,
    gap: spacing.xs,
  },
  toolOutputText: { fontSize: 11, lineHeight: 15 },
  toolOutputMore: { color: colors.textFaint, fontSize: 11 },
  errorRow: {
    borderLeftWidth: 2,
    borderLeftColor: colors.danger,
    paddingLeft: spacing.md,
  },
  errorRowText: { color: colors.diffRemoveText, fontSize: 14, lineHeight: 20 },
  notice: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  noticeText: { color: colors.textMuted, fontSize: 13 },
  inlineError: {
    color: colors.diffRemoveText,
    fontSize: 13,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
  },
  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: colors.background,
  },
  composerInput: {
    flex: 1,
    minHeight: 40,
    maxHeight: 140,
    backgroundColor: colors.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.text,
    fontSize: 16,
    paddingHorizontal: spacing.md,
    paddingTop: 10,
    paddingBottom: 10,
  },
  sendButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  sendGlyph: { color: colors.accentText, fontSize: 20, fontWeight: "800" },
  stopGlyph: { width: 12, height: 12, borderRadius: 2, backgroundColor: colors.text },
  changesSummary: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    padding: spacing.lg,
  },
  changesSummaryText: { flex: 1, color: colors.textMuted, fontSize: 13, fontWeight: "600" },
  fileRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  fileStatus: { fontFamily: fonts.mono, fontSize: 13, fontWeight: "700", width: 14 },
  fileName: { color: colors.text, fontSize: 15 },
  separator: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginLeft: 44 },
});
