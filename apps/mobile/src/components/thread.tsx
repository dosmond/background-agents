import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { Mono, StatusDot } from "@/components/ui";
import { colors, radius, spacing } from "@/lib/theme";
import { workSummary, type ToolItem, type WorkRow } from "@/lib/timeline";
import { outputPreview } from "@/lib/tool-labels";

/** One call in an expanded work row: name and short label; tap to see the head of its output. */
export function ToolCallRow({ tool }: { tool: ToolItem }) {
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
export function WorkRowView({ row }: { row: WorkRow }) {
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

const styles = StyleSheet.create({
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
});
