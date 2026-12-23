import { useState } from "react";
import { LayoutAnimation, Pressable, StyleSheet, Text, View } from "react-native";

import { Icon } from "@/components/icons";
import { Markdown } from "@/components/markdown";
import { InlineSpinner, Mono, StatusDot } from "@/components/ui";
import { haptics } from "@/lib/haptics";
import { radius, spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";
import { workSummary, type ToolItem, type WorkRow } from "@/lib/timeline";
import { outputPreview } from "@/lib/tool-labels";

function animateNextLayout() {
  LayoutAnimation.configureNext(LayoutAnimation.create(180, "easeInEaseOut", "opacity"));
}

/** One call in an expanded work row: name and short label; tap to see the head of its output. */
export function ToolCallRow({ tool }: { tool: ToolItem }) {
  const colors = useColors();
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const tone = tool.status === "running" ? "running" : tool.status === "error" ? "danger" : "muted";
  const preview = open && tool.output ? outputPreview(tool.output) : null;
  return (
    <Pressable
      onPress={() => {
        if (!tool.output) return;
        animateNextLayout();
        setOpen((value) => !value);
      }}
      style={styles.toolCall}
      accessibilityRole={tool.output ? "button" : undefined}
      accessibilityState={tool.output ? { expanded: open } : undefined}
    >
      <View style={styles.toolHeader}>
        <StatusDot tone={tone} size={6} />
        <Text style={styles.toolName}>{tool.name}</Text>
        <Mono style={styles.toolLabel} numberOfLines={1}>
          {tool.label}
        </Mono>
        {tool.output ? (
          <Icon name={open ? "chevronDown" : "chevronRight"} size={14} color={colors.textFaint} />
        ) : null}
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
 * A turn's work as one line: "Ran 14 tools · 2m 10s" once finished, or the call in progress and a
 * count of finished ones while it runs. Tap to list every call, with the agent's thoughts between
 * them.
 */
export function WorkRowView({ row }: { row: WorkRow }) {
  const colors = useColors();
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.work}>
      <Pressable
        onPress={() => {
          haptics.select();
          animateNextLayout();
          setOpen((value) => !value);
        }}
        style={({ pressed }) => [styles.workHeader, pressed && styles.workHeaderPressed]}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityHint={open ? "Hides the steps" : "Lists the steps"}
      >
        {row.running ? (
          <>
            <InlineSpinner />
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
            <Icon
              name={row.failed > 0 ? "error" : "check"}
              size={15}
              color={row.failed > 0 ? colors.diffRemoveText : colors.textFaint}
              strokeWidth={2}
            />
            <Text style={styles.workText} numberOfLines={1}>
              {workSummary(row)}
            </Text>
            {row.failed > 0 ? <Text style={styles.workFailed}>· {row.failed} failed</Text> : null}
            <View style={{ flex: 1 }} />
          </>
        )}
        <Icon name={open ? "chevronDown" : "chevronRight"} size={15} color={colors.textFaint} />
      </Pressable>
      {open ? (
        <View style={styles.workList}>
          {row.steps.map((step) =>
            step.kind === "tool" ? (
              <ToolCallRow key={step.key} tool={step} />
            ) : (
              <View key={step.key} style={styles.thought}>
                <Markdown text={step.text} muted />
              </View>
            )
          )}
        </View>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    work: { gap: spacing.xs, marginHorizontal: -spacing.sm },
    workHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.sm,
      minHeight: 36,
      paddingHorizontal: spacing.sm,
      borderRadius: radius.md,
    },
    workHeaderPressed: { backgroundColor: colors.surface },
    workText: { ...type.footnote, color: colors.textMuted },
    workCurrentName: { ...type.footnote, color: colors.text, fontWeight: "600" },
    workCount: { ...type.caption, color: colors.textFaint, fontVariant: ["tabular-nums"] },
    workFailed: { ...type.footnote, color: colors.diffRemoveText },
    workList: {
      borderLeftWidth: 1,
      borderLeftColor: colors.border,
      marginLeft: spacing.sm + 7,
      paddingLeft: spacing.md,
      gap: 2,
      marginBottom: spacing.xs,
    },
    thought: { paddingVertical: 6 },
    toolCall: { paddingVertical: 6, gap: spacing.xs },
    toolHeader: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
    toolName: { ...type.caption, color: colors.textMuted, fontWeight: "600" },
    toolLabel: { flex: 1, fontSize: 12 },
    toolOutput: {
      backgroundColor: colors.codeBackground,
      borderRadius: radius.sm,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      padding: spacing.sm,
      gap: spacing.xs,
    },
    toolOutputText: { fontSize: 11, lineHeight: 15 },
    toolOutputMore: { ...type.caption, color: colors.textFaint },
  })
);
