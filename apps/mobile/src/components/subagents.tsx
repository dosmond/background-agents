import { router } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text } from "react-native";

import { StatusDot, type Tone } from "@/components/ui";
import type { ChildSessionSummary, SubagentStatus } from "@/lib/api-types";
import { sessionTitle, STATUS_LABELS } from "@/lib/format";
import { statusTone, useNow } from "@/lib/hooks";
import {
  formatSubagentElapsed,
  subagentElapsedMs,
  subagentSummary,
  SUBAGENT_STATUS_LABELS,
  type SubagentEntry,
} from "@/lib/subagents";
import { radius, spacing } from "@/lib/theme";
import { makeStyles } from "@/lib/theme-context";

/** How wide a chip's title grows before it is cut with an ellipsis. */
const CHIP_MAX_WIDTH = 180;

export function subagentTone(status: SubagentStatus): Tone {
  if (status === "running") return "running";
  if (status === "completed") return "success";
  if (status === "failed") return "danger";
  return "muted";
}

export function subagentTitle(entry: Pick<SubagentEntry, "description" | "subagentType">) {
  return entry.description ?? entry.subagentType ?? "Subagent";
}

function SubagentChip({
  sessionId,
  entry,
  now,
}: {
  sessionId: string;
  entry: SubagentEntry;
  now: number;
}) {
  const styles = useStyles();
  const running = entry.status === "running";
  const elapsed = subagentElapsedMs(entry, now);
  const detail = [
    running ? null : SUBAGENT_STATUS_LABELS[entry.status],
    elapsed === null ? null : formatSubagentElapsed(elapsed),
    running && entry.toolUses
      ? `${entry.toolUses} ${entry.toolUses === 1 ? "tool" : "tools"}`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Subagent: ${subagentTitle(entry)}, ${SUBAGENT_STATUS_LABELS[entry.status]}`}
      onPress={() =>
        router.push({
          pathname: "/sessions/[id]/agents/[taskId]",
          params: { id: sessionId, taskId: entry.taskCallId, messageId: entry.messageId },
        })
      }
      style={({ pressed }) => [styles.chip, pressed && styles.chipPressed]}
    >
      <StatusDot tone={subagentTone(entry.status)} size={6} />
      <Text style={[styles.chipTitle, !running && styles.chipTitleDone]} numberOfLines={1}>
        {subagentTitle(entry)}
      </Text>
      {detail ? <Text style={styles.chipDetail}>{detail}</Text> : null}
    </Pressable>
  );
}

function ChildChip({ child }: { child: ChildSessionSummary }) {
  const styles = useStyles();
  const running = child.status === "active";
  // A child without a kind predates kinds and is owned by the agent.
  const owner = child.childKind === "handoff" ? "yours" : "owned by the agent";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Child session: ${sessionTitle(child)}, ${STATUS_LABELS[child.status]}, ${owner}`}
      onPress={() => router.push({ pathname: "/sessions/[id]", params: { id: child.id } })}
      style={({ pressed }) => [styles.chip, styles.childChip, pressed && styles.chipPressed]}
    >
      <Text style={styles.childMarker}>↳</Text>
      <StatusDot tone={statusTone(child.status)} size={6} />
      <Text style={[styles.chipTitle, !running && styles.chipTitleDone]} numberOfLines={1}>
        {sessionTitle(child)}
      </Text>
      {running ? null : <Text style={styles.chipDetail}>{STATUS_LABELS[child.status]}</Text>}
      <Text style={styles.chipDetail}>{child.childKind === "handoff" ? "You" : "Agent"}</Text>
    </Pressable>
  );
}

/**
 * One scrolling row under the session header: a summary ("3 subagents · 2 running"), then a chip
 * per subagent (running first, with a live elapsed time) and per child session (marked ↳). Tap a
 * subagent for its feed, or a child session to open it. Renders nothing when there are none.
 */
export function SubagentStrip({
  sessionId,
  subagents,
  childSessions,
}: {
  sessionId: string;
  subagents: readonly SubagentEntry[];
  childSessions: readonly ChildSessionSummary[];
}) {
  const styles = useStyles();
  const anyRunning = subagents.some((entry) => entry.status === "running");
  const now = useNow(anyRunning);
  if (subagents.length === 0 && childSessions.length === 0) return null;
  const runningChildren = childSessions.filter((child) => child.status === "active");
  const otherChildren = childSessions.filter((child) => child.status !== "active");
  const running = subagents.filter((entry) => entry.status === "running");
  const finished = subagents.filter((entry) => entry.status !== "running");
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.strip}
      style={styles.stripContainer}
    >
      <Text style={styles.summary}>{subagentSummary(subagents, childSessions)}</Text>
      {running.map((entry) => (
        <SubagentChip key={entry.key} sessionId={sessionId} entry={entry} now={now} />
      ))}
      {runningChildren.map((child) => (
        <ChildChip key={child.id} child={child} />
      ))}
      {finished.map((entry) => (
        <SubagentChip key={entry.key} sessionId={sessionId} entry={entry} now={now} />
      ))}
      {otherChildren.map((child) => (
        <ChildChip key={child.id} child={child} />
      ))}
    </ScrollView>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    stripContainer: { marginHorizontal: -spacing.lg, flexGrow: 0 },
    strip: { paddingHorizontal: spacing.lg, gap: spacing.sm, alignItems: "center" },
    summary: { color: colors.textFaint, fontSize: 12, fontWeight: "600" },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      borderRadius: radius.lg,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    chipPressed: { backgroundColor: colors.surfaceRaised },
    childChip: { borderStyle: "dashed" },
    childMarker: { color: colors.textFaint, fontSize: 12 },
    chipTitle: { color: colors.text, fontSize: 12, fontWeight: "600", maxWidth: CHIP_MAX_WIDTH },
    chipTitleDone: { color: colors.textMuted },
    chipDetail: { color: colors.textFaint, fontSize: 11, fontVariant: ["tabular-nums"] },
  })
);
