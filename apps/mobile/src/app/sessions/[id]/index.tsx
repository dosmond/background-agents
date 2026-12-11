import * as Haptics from "expo-haptics";
import { router, useLocalSearchParams, useNavigation } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ActionSheetIOS,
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
import { SubagentStrip } from "@/components/subagents";
import { WorkRowView } from "@/components/thread";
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
import { ApiError } from "@/lib/api";
import {
  isWorking,
  statusTone,
  useAgentOwnedChild,
  useSessionSnapshot,
  useSubagents,
} from "@/lib/hooks";
import { colors, fonts, radius, spacing } from "@/lib/theme";
import { buildThread, buildTimeline, type ThreadRow } from "@/lib/timeline";

type Tab = "chat" | "changes";

const CHILD_RESULT_OUTCOMES = { completed: "Finished", failed: "Failed", stopped: "Stopped" };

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
  const [open, setOpen] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={`Result from ${childName}, ${CHILD_RESULT_OUTCOMES[outcome]}`}
      onPress={() => setOpen((value) => !value)}
      style={styles.childResult}
    >
      <Text style={styles.author} numberOfLines={1}>
        {open ? "▾" : "▸"} Result from {childName} · {CHILD_RESULT_OUTCOMES[outcome]}
      </Text>
      {open ? (
        <Text style={styles.userText} selectable>
          {content}
        </Text>
      ) : null}
    </Pressable>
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
      if (item.childResult) {
        return (
          <ChildResultBubble
            childName={item.childResult.childName}
            outcome={item.childResult.outcome}
            content={item.content}
          />
        );
      }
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
  const { subagents, children } = useSubagents(id, data);
  const timeline = useMemo(
    () => buildThread(buildTimeline(data?.timeline.events ?? []), { working }),
    [data, working]
  );
  // The running work row already shows what the agent is doing; the footer covers the gaps.
  const showsLiveWork = timeline.some((row) => row.kind === "work" && row.running);
  const canPrompt = session?.capabilities?.canCollaborate ?? true;
  const archived = session?.status === "archived";
  const { agentOwned, refresh: refreshOwnership } = useAgentOwnedChild(
    id,
    session?.parentSessionId
  );
  const [takingOver, setTakingOver] = useState(false);

  const takeOver = useCallback(async () => {
    setTakingOver(true);
    try {
      await api.takeOver(id);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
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
        router.back();
      } catch (cause) {
        if (!(cause instanceof ApiError) || cause.code !== "owned_children_running") {
          setSendError(cause instanceof Error ? cause.message : "Could not archive");
          return;
        }
        Alert.alert("Child sessions are running", `${cause.message}`, [
          { text: "Cancel", style: "cancel" },
          {
            text: "Archive anyway",
            style: "destructive",
            onPress: () =>
              void api.archive(sessionId, { force: true }).then(
                () => router.back(),
                (error: unknown) =>
                  setSendError(error instanceof Error ? error.message : "Could not archive")
              ),
          },
        ]);
      }
    },
    [api]
  );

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
            run: () => void archive(session.id),
          },
    ];
    if (agentOwned && !archived)
      actions.unshift({ label: "Take over", run: () => void takeOver() });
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
  }, [session, connection.webOrigin, archived, api, refresh, archive, agentOwned, takeOver]);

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
        <SubagentStrip sessionId={session.id} subagents={subagents} childSessions={children} />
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

      {!archived && canPrompt && agentOwned ? (
        <View style={styles.ownedBar}>
          <Text style={styles.ownedBarText}>
            An agent runs this session; its results go back to that agent.
          </Text>
          <Pressable
            onPress={() => void takeOver()}
            disabled={takingOver}
            accessibilityRole="button"
            style={[styles.takeOverButton, { opacity: takingOver ? 0.5 : 1 }]}
          >
            <Text style={styles.takeOverText}>Take over</Text>
          </Pressable>
        </View>
      ) : null}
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
  childResult: {
    alignSelf: "stretch",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: spacing.xs,
  },
  ownedBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
  ownedBarText: { flex: 1, color: colors.textMuted, fontSize: 13 },
  takeOverButton: {
    backgroundColor: colors.accent,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
  },
  takeOverText: { color: colors.background, fontSize: 14, fontWeight: "600" },
  userText: { color: colors.text, fontSize: 15, lineHeight: 21 },
  assistantText: { color: colors.text, fontSize: 15, lineHeight: 22 },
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
