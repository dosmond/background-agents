import { router } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { Icon } from "@/components/icons";
import { haptics } from "@/lib/haptics";
import { radius, spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

/** How tall the bar and its fade are above the safe area; lists pad their end by this much. */
export const NEW_TASK_BAR_HEIGHT = 92;

/**
 * The floating "start something" bar at the bottom of the sessions list: it looks like a text
 * field and opens the new-session sheet, so starting work is always one tap away. The list scrolls
 * under a fade so rows never end abruptly at the bar's edge.
 */
export function NewTaskBar() {
  const colors = useColors();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const open = () => {
    haptics.tap();
    router.push("/new");
  };
  return (
    <View
      pointerEvents="box-none"
      style={[styles.container, { paddingBottom: Math.max(insets.bottom, spacing.md) }]}
    >
      <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
        <Defs>
          <LinearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={colors.background} stopOpacity="0" />
            <Stop offset="0.45" stopColor={colors.background} stopOpacity="0.92" />
            <Stop offset="1" stopColor={colors.background} stopOpacity="1" />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#fade)" />
      </Svg>
      <Pressable
        onPress={open}
        accessibilityRole="button"
        accessibilityLabel="New session"
        accessibilityHint="Describe a task to start an agent on"
        style={({ pressed }) => [styles.bar, pressed && { backgroundColor: colors.surfacePressed }]}
      >
        <View style={styles.plus}>
          <Icon name="plus" size={18} color={colors.accentText} strokeWidth={2.4} />
        </View>
        <Text style={styles.placeholder} numberOfLines={1}>
          Describe a task…
        </Text>
      </Pressable>
    </View>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    container: {
      position: "absolute",
      left: 0,
      right: 0,
      bottom: 0,
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.xl,
    },
    bar: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.md,
      minHeight: 52,
      paddingLeft: 7,
      paddingRight: spacing.lg,
      borderRadius: radius.pill,
      backgroundColor: colors.surfaceRaised,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderStrong,
      shadowColor: "#000",
      shadowOpacity: 0.4,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 6 },
      elevation: 8,
    },
    plus: {
      width: 38,
      height: 38,
      borderRadius: 19,
      backgroundColor: colors.accent,
      alignItems: "center",
      justifyContent: "center",
    },
    placeholder: { ...type.body, flex: 1, color: colors.textFaint },
  })
);
