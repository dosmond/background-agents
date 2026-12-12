import { useLocalSearchParams } from "expo-router";
import { FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";

import { subagentTitle, subagentTone } from "@/components/subagents";
import { ToolCallRow } from "@/components/thread";
import { EmptyState, ErrorBanner, Mono, Pill, StatusDot } from "@/components/ui";
import { useNow, useSessionSnapshot, useSubagentFeed, useSubagents } from "@/lib/hooks";
import {
  formatSubagentElapsed,
  subagentElapsedMs,
  subagentKey,
  subagentResult,
  SUBAGENT_STATUS_LABELS,
} from "@/lib/subagents";
import { radius, spacing } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

/**
 * One subagent of a session: what it is, how long it ran, the tool calls it made (the same rows
 * the chat thread lists) and, once it finished, its result. Refreshes while it runs.
 *
 * The route's `taskId` is the `task` call that ran the subagent; `messageId` is the prompt it ran
 * under. Together they identify it.
 */
export default function SubagentScreen() {
  const colors = useColors();
  const styles = useStyles();
  const { id, taskId, messageId } = useLocalSearchParams<{
    id: string;
    taskId: string;
    messageId: string;
  }>();
  const snapshot = useSessionSnapshot(id);
  const { subagents } = useSubagents(id, snapshot.data);
  const entry = subagents.find((candidate) => candidate.key === subagentKey(messageId, taskId));
  const running = entry?.status === "running";
  const feed = useSubagentFeed(id, messageId, taskId, running);
  const now = useNow(running);

  const tools = feed.data?.tools ?? [];
  const result = feed.data ? subagentResult(feed.data) : null;
  const taskArgs = feed.data?.taskCall?.args as Record<string, unknown> | undefined;
  const title = entry
    ? subagentTitle(entry)
    : typeof taskArgs?.description === "string"
      ? taskArgs.description
      : "Subagent";
  const elapsed = entry ? subagentElapsedMs(entry, now) : null;
  const toolCount = entry?.toolUses ?? tools.length;

  return (
    <FlatList
      style={styles.screen}
      data={tools}
      keyExtractor={(tool) => tool.key}
      renderItem={({ item }) => <ToolCallRow tool={item} />}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={feed.refreshing}
          onRefresh={feed.refresh}
          tintColor={colors.textMuted}
        />
      }
      ListHeaderComponent={
        <View style={styles.header}>
          <Text style={styles.title} selectable>
            {title}
          </Text>
          <View style={styles.metaRow}>
            {entry ? (
              <>
                <StatusDot tone={subagentTone(entry.status)} />
                <Text style={styles.status}>{SUBAGENT_STATUS_LABELS[entry.status]}</Text>
              </>
            ) : null}
            {entry?.subagentType ? <Pill>{entry.subagentType}</Pill> : null}
            {entry?.background ? <Pill>Background</Pill> : null}
            {elapsed !== null ? (
              <Mono style={styles.metaText}>{formatSubagentElapsed(elapsed)}</Mono>
            ) : null}
            {toolCount > 0 ? (
              <Text style={styles.metaText}>
                {toolCount} {toolCount === 1 ? "tool" : "tools"}
              </Text>
            ) : null}
          </View>
          {feed.error ? <ErrorBanner message={feed.error} /> : null}
          <Text style={styles.sectionLabel}>TOOL CALLS</Text>
        </View>
      }
      ListEmptyComponent={
        feed.loading ? undefined : (
          <EmptyState
            title={running ? "Getting started…" : "No tool calls"}
            detail="This subagent's tool calls show up here. Its messages are not recorded."
          />
        )
      }
      ListFooterComponent={
        result ? (
          <View style={styles.result}>
            <Text style={styles.sectionLabel}>RESULT</Text>
            <Text style={styles.resultText} selectable>
              {result}
            </Text>
          </View>
        ) : running && tools.length > 0 ? (
          <View style={styles.working}>
            <StatusDot tone="running" size={6} />
            <Text style={styles.metaText}>Working…</Text>
          </View>
        ) : undefined
      }
    />
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    content: { padding: spacing.lg, gap: 2, paddingBottom: spacing.xl * 2 },
    header: { gap: spacing.sm, marginBottom: spacing.sm },
    title: { color: colors.text, fontSize: 17, fontWeight: "600", lineHeight: 23 },
    metaRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: spacing.sm },
    status: { color: colors.text, fontSize: 13, fontWeight: "600" },
    metaText: { color: colors.textMuted, fontSize: 12 },
    sectionLabel: {
      color: colors.textFaint,
      fontSize: 12,
      fontWeight: "700",
      letterSpacing: 0.8,
      marginTop: spacing.md,
    },
    working: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: spacing.md },
    result: { gap: spacing.sm, marginTop: spacing.md },
    resultText: {
      color: colors.text,
      fontSize: 14,
      lineHeight: 21,
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: radius.md,
      padding: spacing.md,
    },
  })
);
