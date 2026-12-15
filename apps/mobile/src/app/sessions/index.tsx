import { router, useNavigation } from "expo-router";
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import {
  Pressable,
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useActionSheet } from "@/components/action-sheet";
import { Icon, type IconName } from "@/components/icons";
import { NEW_TASK_BAR_HEIGHT, NewTaskBar } from "@/components/new-task-bar";
import {
  EmptyState,
  ErrorBanner,
  IconButton,
  InlineSpinner,
  SectionHeader,
  SkeletonRows,
} from "@/components/ui";
import { SwipeToArchive } from "@/components/swipe-to-archive";
import { ClaudeUsageIndicator, useClaudeUsage } from "@/components/usage-rings";
import { ApiError } from "@/lib/api";
import type { SessionListItem } from "@/lib/api-types";
import { useApi } from "@/lib/auth";
import { relativeTime, sessionTitle } from "@/lib/format";
import { haptics } from "@/lib/haptics";
import { useBudgetAccess, useSessionList, type SessionFilter } from "@/lib/hooks";
import { groupSessions, pullRequestState, type PullRequestState } from "@/lib/session-groups";
import {
  settleSwipedSessions,
  visibleSessions,
  type ArchivePhase,
  type SwipedSessions,
} from "@/lib/swipe-archive";
import { radius, spacing, type, type Palette } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

/** Width of the leading status column; separators and skeletons line up with the title. */
const INDICATOR_WIDTH = 20;
const ROW_INSET = spacing.lg + INDICATOR_WIDTH + spacing.sm;

function prLabels(
  colors: Palette
): Record<PullRequestState, { label: string; icon: IconName; color: string }> {
  return {
    open: { label: "PR open", icon: "pullRequest", color: colors.success },
    draft: { label: "Draft PR", icon: "pullRequest", color: colors.textMuted },
    merged: { label: "Merged", icon: "merged", color: colors.merged },
    closed: { label: "PR closed", icon: "pullRequest", color: colors.textFaint },
  };
}

/** What a row says about its state, when the indicator alone is not enough. */
function statusWord(
  session: SessionListItem,
  colors: Palette
): { text: string; color: string } | null {
  switch (session.status) {
    case "active":
      return { text: "Working", color: colors.running };
    case "failed":
      return { text: "Failed", color: colors.danger };
    case "cancelled":
      return { text: "Stopped", color: colors.textMuted };
    case "created":
      return { text: "Not started", color: colors.textMuted };
    default:
      return null;
  }
}

/** The leading mark of a row: a spinner while working, an accent dot when unread. */
function RowIndicator({ session }: { session: SessionListItem }) {
  const colors = useColors();
  const styles = useStyles();
  if (session.status === "active") return <InlineSpinner />;
  if (session.readState?.unread)
    return <View style={[styles.dot, { backgroundColor: colors.accent, width: 9, height: 9 }]} />;
  if (session.status === "failed")
    return <View style={[styles.dot, { backgroundColor: colors.danger }]} />;
  if (session.status === "completed")
    return <View style={[styles.dot, { backgroundColor: colors.textFaint }]} />;
  return <View style={[styles.dot, styles.dotHollow]} />;
}

function SessionRow({
  session,
  onArchive,
}: {
  session: SessionListItem;
  /** Offered to screen readers as an action, since they cannot swipe the row away. */
  onArchive?: () => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const unread = Boolean(session.readState?.unread);
  const status = statusWord(session, colors);
  const pr = pullRequestState(session);
  const prLabel = pr ? prLabels(colors)[pr] : null;
  return (
    <Pressable
      onPress={() => router.push({ pathname: "/sessions/[id]", params: { id: session.id } })}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surface }]}
      accessibilityRole="button"
      accessibilityActions={onArchive ? [{ name: "archive", label: "Archive" }] : undefined}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === "archive") onArchive?.();
      }}
    >
      <View style={styles.indicator}>
        <RowIndicator session={session} />
      </View>
      <View style={styles.rowBody}>
        <View style={styles.rowTop}>
          <Text style={[styles.rowTitle, unread && styles.rowTitleUnread]} numberOfLines={1}>
            {sessionTitle(session)}
          </Text>
          <Text style={styles.rowTime}>{relativeTime(session.updatedAt)}</Text>
        </View>
        <View style={styles.rowMeta}>
          {session.repoName ? (
            <Text style={styles.rowMetaText} numberOfLines={1}>
              {session.repoName}
            </Text>
          ) : null}
          {status ? (
            <>
              <Text style={styles.metaSeparator}>·</Text>
              <Text style={[styles.rowMetaText, { color: status.color }]}>{status.text}</Text>
            </>
          ) : null}
          {prLabel ? (
            <>
              <Text style={styles.metaSeparator}>·</Text>
              <Icon name={prLabel.icon} size={13} color={prLabel.color} strokeWidth={2} />
              <Text style={[styles.rowMetaText, { color: prLabel.color }]}>{prLabel.label}</Text>
            </>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

export default function SessionsScreen() {
  const colors = useColors();
  const styles = useStyles();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { api, connection } = useApi();
  const [filter, setFilter] = useState<SessionFilter>("recent");
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const { data, error, loading, refreshing, refresh } = useSessionList(filter);
  const usage = useClaudeUsage();
  const budget = useBudgetAccess();
  const archived = filter === "archived";
  const sheet = useActionSheet();
  const [swiped, setSwiped] = useState<SwipedSessions>(() => new Map());
  const [actionError, setActionError] = useState<string | null>(null);

  // Forget swiped sessions once the server's list agrees with what the screen shows.
  useEffect(() => {
    if (data) setSwiped((current) => settleSwipedSessions(current, data));
  }, [data]);

  const setPhase = useCallback((session: SessionListItem, phase: ArchivePhase | null) => {
    setSwiped((current) => {
      const next = new Map(current);
      if (phase) next.set(session.id, { session, phase });
      else next.delete(session.id);
      return next;
    });
  }, []);

  /**
   * Archives a swiped session and shows its Undo row. A session whose own child sessions still
   * run asks first, since archiving cancels them. Resolves false when it was not archived.
   */
  const archiveSession = useCallback(
    async (session: SessionListItem): Promise<boolean> => {
      const archived = () => {
        haptics.success();
        setActionError(null);
        setPhase(session, "undo");
        return true;
      };
      const failed = (cause: unknown) => {
        haptics.error();
        setActionError(cause instanceof Error ? cause.message : "Could not archive");
        return false;
      };
      try {
        await api.archive(session.id);
        return archived();
      } catch (cause) {
        if (!(cause instanceof ApiError) || cause.code !== "owned_children_running") {
          return failed(cause);
        }
        return new Promise<boolean>((resolve) =>
          sheet.confirm({
            title: "Child sessions are running",
            message: cause.message,
            confirmLabel: "Archive anyway",
            icon: "archive",
            onConfirm: () =>
              void api.archive(session.id, { force: true }).then(
                () => resolve(archived()),
                (error: unknown) => resolve(failed(error))
              ),
            onCancel: () => resolve(false),
          })
        );
      }
    },
    [api, sheet, setPhase]
  );

  const undoArchive = useCallback(
    async (session: SessionListItem) => {
      setPhase(session, "restoring");
      try {
        await api.unarchive(session.id);
        await refresh();
      } catch (cause) {
        setPhase(session, "hidden");
        setActionError(cause instanceof Error ? cause.message : "Could not unarchive");
      }
    },
    [api, refresh, setPhase]
  );

  useLayoutEffect(() => {
    navigation.setOptions({
      title: archived ? "Archived" : connection.appName,
      headerRight: () => (
        <View style={styles.headerRight}>
          <ClaudeUsageIndicator usage={usage} />
          <IconButton
            icon="search"
            label="Search sessions"
            onPress={() => {
              haptics.select();
              setSearching((value) => !value);
              setQuery("");
            }}
          />
          {budget ? (
            <IconButton icon="wallet" label="Budget" onPress={() => router.push("/budget")} />
          ) : null}
          <IconButton icon="settings" label="Settings" onPress={() => router.push("/settings")} />
        </View>
      ),
    });
  }, [navigation, connection.appName, usage, archived, budget]);

  const sections = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const visible = (archived ? (data ?? []) : visibleSessions(data ?? [], swiped)).filter(
      (session) =>
        !needle ||
        sessionTitle(session).toLowerCase().includes(needle) ||
        `${session.repoOwner ?? ""}/${session.repoName ?? ""}`.toLowerCase().includes(needle)
    );
    if (archived)
      return visible.length ? [{ id: "archived", title: "Archived", data: visible }] : [];
    return groupSessions(visible);
  }, [data, query, archived, swiped]);

  const firstLoad = loading && !data;

  return (
    <View style={styles.screen}>
      <SectionList
        style={styles.screen}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        sections={sections}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <SwipeToArchive
            title={sessionTitle(item)}
            inset={ROW_INSET}
            enabled={!archived}
            undoing={swiped.get(item.id)?.phase === "undo"}
            onArchive={() => archiveSession(item)}
            onUndo={() => void undoArchive(item)}
            onUndoExpired={() => setPhase(item, "hidden")}
          >
            <SessionRow
              session={item}
              onArchive={archived ? undefined : () => void archiveSession(item)}
            />
          </SwipeToArchive>
        )}
        renderSectionHeader={({ section }) =>
          archived ? null : (
            <SectionHeader
              title={section.title}
              count={section.data.filter((item) => swiped.get(item.id)?.phase !== "undo").length}
            />
          )
        }
        stickySectionHeadersEnabled={false}
        contentContainerStyle={{
          paddingBottom: archived
            ? insets.bottom + spacing.xl
            : NEW_TASK_BAR_HEIGHT + insets.bottom,
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={refresh}
            tintColor={colors.textMuted}
            colors={[colors.accent]}
            progressBackgroundColor={colors.surfaceRaised}
          />
        }
        ListHeaderComponent={
          <View>
            {searching ? (
              <View style={styles.search}>
                <Icon name="search" size={17} color={colors.textFaint} />
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  placeholder="Search by title or repository"
                  placeholderTextColor={colors.textFaint}
                  style={styles.searchInput}
                  autoFocus
                  autoCorrect={false}
                  autoCapitalize="none"
                  returnKeyType="search"
                />
                {query ? (
                  <Pressable onPress={() => setQuery("")} hitSlop={10} accessibilityLabel="Clear">
                    <Icon name="close" size={16} color={colors.textMuted} />
                  </Pressable>
                ) : null}
              </View>
            ) : null}
            {archived ? (
              <Pressable
                onPress={() => setFilter("recent")}
                style={styles.archivedBanner}
                accessibilityRole="button"
              >
                <Text style={styles.archivedBannerText}>Showing archived sessions</Text>
                <Text style={styles.archivedBannerAction}>Done</Text>
              </Pressable>
            ) : null}
            {error ? <ErrorBanner message={error} onRetry={() => void refresh()} /> : null}
            {actionError ? (
              <ErrorBanner message={actionError} onDismiss={() => setActionError(null)} />
            ) : null}
            {firstLoad ? <SkeletonRows inset={ROW_INSET} /> : null}
          </View>
        }
        ListEmptyComponent={
          firstLoad ? undefined : (
            <EmptyState
              icon={query ? "search" : archived ? "check" : "plus"}
              title={query ? "No matches" : archived ? "Nothing archived" : "No sessions yet"}
              detail={
                query
                  ? `Nothing matches “${query.trim()}”.`
                  : archived
                    ? "Sessions you archive show up here."
                    : "Describe a task below to put an agent to work."
              }
            />
          )
        }
        ListFooterComponent={
          archived || firstLoad ? undefined : (
            <Pressable
              onPress={() => {
                haptics.select();
                setFilter("archived");
              }}
              style={({ pressed }) => [styles.footerLink, pressed && { opacity: 0.6 }]}
              accessibilityRole="button"
            >
              <Text style={styles.footerLinkText}>Archived sessions</Text>
              <Icon name="chevronRight" size={15} color={colors.textFaint} />
            </Pressable>
          )
        }
        ItemSeparatorComponent={() => <View style={styles.separator} />}
      />
      {archived ? null : <NewTaskBar />}
    </View>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    headerRight: { flexDirection: "row", alignItems: "center", gap: 2 },
    search: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.sm,
      marginHorizontal: spacing.lg,
      marginTop: spacing.sm,
      paddingHorizontal: spacing.md,
      minHeight: 44,
      backgroundColor: colors.surface,
      borderRadius: radius.md,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    searchInput: { ...type.body, flex: 1, color: colors.text, paddingVertical: 10 },
    archivedBanner: {
      flexDirection: "row",
      alignItems: "center",
      marginHorizontal: spacing.lg,
      marginTop: spacing.sm,
      marginBottom: spacing.sm,
      paddingHorizontal: spacing.md,
      minHeight: 44,
      borderRadius: radius.md,
      backgroundColor: colors.surface,
    },
    archivedBannerText: { ...type.subhead, flex: 1, color: colors.textMuted },
    archivedBannerAction: { ...type.label, color: colors.accent },
    row: {
      flexDirection: "row",
      paddingLeft: spacing.lg,
      paddingRight: spacing.lg,
      paddingVertical: 12,
      gap: spacing.sm,
      minHeight: 64,
    },
    indicator: {
      width: INDICATOR_WIDTH,
      height: 22,
      alignItems: "center",
      justifyContent: "center",
    },
    dot: { width: 7, height: 7, borderRadius: 5 },
    dotHollow: { borderWidth: 1.5, borderColor: colors.textFaint, width: 8, height: 8 },
    rowBody: { flex: 1, gap: 3 },
    rowTop: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
    rowTitle: { ...type.callout, flex: 1, color: colors.text, fontWeight: "500" },
    rowTitleUnread: { fontWeight: "700" },
    rowTime: { ...type.caption, color: colors.textFaint, fontVariant: ["tabular-nums"] },
    rowMeta: { flexDirection: "row", alignItems: "center", gap: 5 },
    rowMetaText: { ...type.footnote, color: colors.textMuted, flexShrink: 1 },
    metaSeparator: { ...type.footnote, color: colors.textFaint },
    separator: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: colors.border,
      marginLeft: ROW_INSET,
    },
    footerLink: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
      marginTop: spacing.lg,
      minHeight: 44,
    },
    footerLinkText: { ...type.footnote, color: colors.textFaint },
  })
);
