import { Pressable, StyleSheet, Text, View } from "react-native";

import { Icon } from "@/components/icons";
import { haptics } from "@/lib/haptics";
import { radius, spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";
import type { TimelineItem } from "@/lib/timeline";

export type CanvasItem = Extract<TimelineItem, { kind: "canvas" }>;

/**
 * A board the agent drew, as it appears in the conversation: "Drew Settings · Empty state v2".
 * Tapping it opens the board as it is now, which may be a later version than the card names.
 */
export function CanvasCard({
  item,
  removed,
  onPress,
}: {
  item: CanvasItem;
  /** The board is no longer on the canvas. */
  removed: boolean;
  /** Opens the board; absent while the canvas has not loaded, or once the board is gone. */
  onPress?: () => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Pressable
      disabled={!onPress}
      onPress={() => {
        haptics.tap();
        onPress?.();
      }}
      style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
      accessibilityRole="button"
      accessibilityState={{ disabled: !onPress }}
      accessibilityLabel={`Drew ${item.name}, version ${item.version}${removed ? ", removed" : ""}`}
      accessibilityHint={onPress ? "Opens the board" : undefined}
    >
      <Icon name="canvas" size={18} color={removed ? colors.textFaint : colors.accent} />
      <Text style={[styles.text, removed && styles.textRemoved]} numberOfLines={2}>
        Drew <Text style={styles.name}>{item.name}</Text>
      </Text>
      <View style={styles.trailing}>
        <Text style={styles.detail}>{removed ? "Removed" : `v${item.version}`}</Text>
        {onPress ? <Icon name="chevronRight" size={16} color={colors.textFaint} /> : null}
      </View>
    </Pressable>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    card: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.md,
      minHeight: 48,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderRadius: radius.lg,
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderStrong,
    },
    cardPressed: { opacity: 0.7 },
    text: { ...type.subhead, flex: 1, color: colors.textMuted },
    textRemoved: { color: colors.textFaint },
    name: { color: colors.text, fontWeight: "600" },
    trailing: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
    detail: { ...type.caption, color: colors.textMuted, fontVariant: ["tabular-nums"] },
  })
);
