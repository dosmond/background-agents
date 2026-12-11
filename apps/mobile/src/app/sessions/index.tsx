import { router, useNavigation } from "expo-router";
import { useLayoutEffect, useMemo, useState } from "react";
import {
  Pressable,
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { EmptyState, ErrorBanner, SectionHeader, StatusDot } from "@/components/ui";
import { ClaudeUsageIndicator, useClaudeUsage } from "@/components/usage-rings";
import type { SessionListItem } from "@/lib/api-types";
import { useApi } from "@/lib/auth";
import { relativeTime, repoLabel, sessionTitle, STATUS_LABELS } from "@/lib/format";
import { groupSessions, statusTone, useSessionList, type SessionFilter } from "@/lib/hooks";
import { colors, radius, spacing } from "@/lib/theme";

function SessionRow({ session }: { session: SessionListItem }) {
  const repo = repoLabel(session);
  const unread = session.readState?.unread;
  return (
    <Pressable
      onPress={() => router.push({ pathname: "/sessions/[id]", params: { id: session.id } })}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surface }]}
    >
      <View style={styles.rowDot}>
        <StatusDot tone={statusTone(session.status)} />
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <View style={styles.rowTop}>
          <Text style={[styles.rowTitle, unread && { fontWeight: "700" }]} numberOfLines={1}>
            {sessionTitle(session)}
          </Text>
          <Text style={styles.rowTime}>{relativeTime(session.updatedAt)}</Text>
        </View>
        <View style={styles.rowMeta}>
          <Text style={styles.rowMetaText} numberOfLines={1}>
            {[repo, STATUS_LABELS[session.status]].filter(Boolean).join("  ·  ")}
          </Text>
          {session.prCount ? <Text style={styles.prBadge}>PR</Text> : null}
          {unread ? <View style={styles.unreadDot} /> : null}
        </View>
      </View>
    </Pressable>
  );
}

function HeaderButton({ label, onPress }: { label: string; onPress(): void }) {
  return (
    <Pressable onPress={onPress} hitSlop={10} style={styles.headerButton}>
      <Text style={styles.headerButtonText}>{label}</Text>
    </Pressable>
  );
}

export default function SessionsScreen() {
  const navigation = useNavigation();
  const { connection } = useApi();
  const [filter, setFilter] = useState<SessionFilter>("recent");
  const [query, setQuery] = useState("");
  const { data, error, loading, refreshing, refresh } = useSessionList(filter);
  const usage = useClaudeUsage();

  useLayoutEffect(() => {
    navigation.setOptions({
      title: connection.appName,
      headerLeft: () => <HeaderButton label="Settings" onPress={() => router.push("/settings")} />,
      headerRight: () => (
        <View style={styles.headerRight}>
          <ClaudeUsageIndicator usage={usage} />
          <HeaderButton label="New" onPress={() => router.push("/new")} />
        </View>
      ),
    });
  }, [navigation, connection.appName, usage]);

  const sections = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const visible = (data ?? []).filter(
      (session) =>
        !needle ||
        sessionTitle(session).toLowerCase().includes(needle) ||
        (repoLabel(session) ?? "").toLowerCase().includes(needle)
    );
    if (filter === "archived") return visible.length ? [{ title: "Archived", data: visible }] : [];
    const { working, recent } = groupSessions(visible);
    return [
      ...(working.length ? [{ title: "Working", data: working }] : []),
      ...(recent.length ? [{ title: "Recent", data: recent }] : []),
    ];
  }, [data, query, filter]);

  return (
    <SectionList
      style={{ backgroundColor: colors.background }}
      contentInsetAdjustmentBehavior="automatic"
      sections={sections}
      keyExtractor={(item) => item.id}
      renderItem={({ item }) => <SessionRow session={item} />}
      renderSectionHeader={({ section }) => (
        <SectionHeader title={section.title} count={section.data.length} />
      )}
      stickySectionHeadersEnabled={false}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.textMuted} />
      }
      ListHeaderComponent={
        <View style={styles.controls}>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search sessions"
            placeholderTextColor={colors.textFaint}
            style={styles.search}
            clearButtonMode="while-editing"
            autoCorrect={false}
          />
          <View style={styles.segment}>
            {(["recent", "archived"] as const).map((value) => (
              <Pressable
                key={value}
                onPress={() => setFilter(value)}
                style={[styles.segmentItem, filter === value && styles.segmentItemActive]}
              >
                <Text style={[styles.segmentText, filter === value && styles.segmentTextActive]}>
                  {value === "recent" ? "Sessions" : "Archived"}
                </Text>
              </Pressable>
            ))}
          </View>
          {error ? <ErrorBanner message={error} /> : null}
        </View>
      }
      ListEmptyComponent={
        loading ? undefined : (
          <EmptyState
            title={
              query
                ? "No matching sessions"
                : filter === "archived"
                  ? "Nothing archived"
                  : "No sessions yet"
            }
            detail={
              filter === "recent" && !query
                ? "Start one with New to put an agent to work."
                : undefined
            }
          />
        )
      }
      ItemSeparatorComponent={() => <View style={styles.separator} />}
    />
  );
}

const styles = StyleSheet.create({
  controls: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.md },
  search: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    color: colors.text,
    fontSize: 16,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
  },
  segment: {
    flexDirection: "row",
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: 3,
  },
  segmentItem: { flex: 1, alignItems: "center", paddingVertical: 7, borderRadius: radius.sm },
  segmentItemActive: { backgroundColor: colors.surfaceRaised },
  segmentText: { color: colors.textMuted, fontWeight: "600", fontSize: 13 },
  segmentTextActive: { color: colors.text },
  row: {
    flexDirection: "row",
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.md,
  },
  rowDot: { paddingTop: 7 },
  rowTop: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  rowTitle: { flex: 1, color: colors.text, fontSize: 16, fontWeight: "500" },
  rowTime: { color: colors.textFaint, fontSize: 13 },
  rowMeta: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  rowMetaText: { flex: 1, color: colors.textMuted, fontSize: 13 },
  prBadge: {
    color: colors.success,
    fontSize: 10,
    fontWeight: "700",
    borderWidth: 1,
    borderColor: colors.success,
    borderRadius: 4,
    paddingHorizontal: 4,
    overflow: "hidden",
  },
  unreadDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.info },
  separator: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginLeft: 44 },
  headerButton: { paddingHorizontal: 4 },
  headerRight: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  headerButtonText: { color: colors.accent, fontSize: 16, fontWeight: "600" },
});
