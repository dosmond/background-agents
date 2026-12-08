import { useEffect, useRef, type ReactNode } from "react";
import {
  ActivityIndicator,
  Animated,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";

import { colors, fonts, radius, spacing } from "@/lib/theme";

const TONE_COLORS = {
  running: colors.running,
  success: colors.success,
  danger: colors.danger,
  muted: colors.textFaint,
  info: colors.info,
} as const;

export type Tone = keyof typeof TONE_COLORS;

/** A status dot; a running dot pulses. */
export function StatusDot({ tone, size = 8 }: { tone: Tone; size?: number }) {
  const opacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (tone !== "running") {
      opacity.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.3, duration: 700, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 1, duration: 700, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [tone, opacity]);
  return (
    <Animated.View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: TONE_COLORS[tone],
        opacity,
      }}
    />
  );
}

export function Pill({ children, tone = "muted" }: { children: ReactNode; tone?: Tone }) {
  return (
    <View
      style={[styles.pill, { borderColor: tone === "muted" ? colors.border : TONE_COLORS[tone] }]}
    >
      <Text
        style={[
          styles.pillText,
          { color: tone === "muted" ? colors.textMuted : TONE_COLORS[tone] },
        ]}
      >
        {children}
      </Text>
    </View>
  );
}

export function Button({
  title,
  onPress,
  variant = "primary",
  disabled,
  loading,
  style,
}: {
  title: string;
  onPress(): void;
  variant?: "primary" | "secondary" | "danger";
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const background =
    variant === "primary"
      ? colors.accent
      : variant === "danger"
        ? "transparent"
        : colors.surfaceRaised;
  const textColor =
    variant === "primary" ? colors.accentText : variant === "danger" ? colors.danger : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: background, opacity: disabled ? 0.45 : pressed ? 0.8 : 1 },
        variant === "danger" && { borderWidth: 1, borderColor: colors.danger },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={textColor} />
      ) : (
        <Text style={[styles.buttonText, { color: textColor }]}>{title}</Text>
      )}
    </Pressable>
  );
}

export function Mono({
  children,
  style,
  numberOfLines,
}: {
  children: ReactNode;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
}) {
  return (
    <Text style={[styles.mono, style]} numberOfLines={numberOfLines}>
      {children}
    </Text>
  );
}

export function EmptyState({
  title,
  detail,
  action,
}: {
  title: string;
  detail?: string;
  action?: ReactNode;
}) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyTitle}>{title}</Text>
      {detail ? <Text style={styles.emptyDetail}>{detail}</Text> : null}
      {action}
    </View>
  );
}

export function ErrorBanner({ message }: { message: string }) {
  return (
    <View style={styles.errorBanner}>
      <Text style={styles.errorText}>{message}</Text>
    </View>
  );
}

export function SectionHeader({ title, count }: { title: string; count?: number }) {
  return (
    <View style={styles.sectionHeader}>
      <Text style={styles.sectionTitle}>{title.toUpperCase()}</Text>
      {count !== undefined ? <Text style={styles.sectionCount}>{count}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  pillText: { fontSize: 11, fontWeight: "600" },
  button: {
    minHeight: 46,
    borderRadius: radius.md,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
  },
  buttonText: { fontSize: 16, fontWeight: "600" },
  mono: { fontFamily: fonts.mono, fontSize: 12, color: colors.textMuted },
  empty: { alignItems: "center", padding: spacing.xl, gap: spacing.sm, marginTop: 64 },
  emptyTitle: { color: colors.text, fontSize: 17, fontWeight: "600", textAlign: "center" },
  emptyDetail: { color: colors.textMuted, fontSize: 14, textAlign: "center", lineHeight: 20 },
  errorBanner: {
    backgroundColor: "rgba(242, 85, 90, 0.12)",
    borderColor: "rgba(242, 85, 90, 0.4)",
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
    margin: spacing.lg,
  },
  errorText: { color: colors.diffRemoveText, fontSize: 14, lineHeight: 20 },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.sm,
    backgroundColor: colors.background,
  },
  sectionTitle: { color: colors.textFaint, fontSize: 12, fontWeight: "700", letterSpacing: 0.8 },
  sectionCount: { color: colors.textFaint, fontSize: 12 },
});
