import { useEffect, useRef, type ReactNode } from "react";
import {
  ActivityIndicator,
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type DimensionValue,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";

import { Icon, type IconName } from "@/components/icons";
import { haptics } from "@/lib/haptics";
import { fonts, MIN_TAP_TARGET, radius, spacing, type, type Palette } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

export type Tone = "running" | "success" | "danger" | "muted" | "info";

export function toneColor(tone: Tone, colors: Palette): string {
  return {
    running: colors.running,
    success: colors.success,
    danger: colors.danger,
    muted: colors.textFaint,
    info: colors.info,
  }[tone];
}

/** A status dot; a running dot pulses. */
export function StatusDot({ tone, size = 8 }: { tone: Tone; size?: number }) {
  const colors = useColors();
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
        backgroundColor: toneColor(tone, colors),
        opacity,
      }}
    />
  );
}

/** A small spinner sized to sit in a line of text, in the running color. */
export function InlineSpinner({ color: colorProp }: { color?: string }) {
  const styles = useStyles();
  const colors = useColors();
  const color = colorProp ?? colors.running;
  return <ActivityIndicator size="small" color={color} style={styles.inlineSpinner} />;
}

export function Pill({ children, tone = "muted" }: { children: ReactNode; tone?: Tone }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View
      style={[
        styles.pill,
        { borderColor: tone === "muted" ? colors.border : toneColor(tone, colors) },
      ]}
    >
      <Text
        style={[
          styles.pillText,
          { color: tone === "muted" ? colors.textMuted : toneColor(tone, colors) },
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
  icon,
  disabled,
  loading,
  style,
}: {
  title: string;
  onPress(): void;
  variant?: "primary" | "secondary" | "danger";
  icon?: IconName;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = useColors();
  const styles = useStyles();
  const background =
    variant === "primary"
      ? colors.accent
      : variant === "danger"
        ? colors.dangerTint
        : colors.surfaceRaised;
  const textColor =
    variant === "primary" ? colors.accentText : variant === "danger" ? colors.danger : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || loading, busy: loading }}
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: background, opacity: disabled ? 0.4 : pressed ? 0.85 : 1 },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={textColor} />
      ) : (
        <>
          {icon ? <Icon name={icon} size={18} color={textColor} strokeWidth={2.2} /> : null}
          <Text style={[styles.buttonText, { color: textColor }]}>{title}</Text>
        </>
      )}
    </Pressable>
  );
}

/** A round, icon-only button with a full-size tap target, for headers and toolbars. */
export function IconButton({
  icon,
  label,
  onPress,
  color: colorProp,
  size = 20,
  filled,
  disabled,
}: {
  icon: IconName;
  /** Read by screen readers; the icon has no text. */
  label: string;
  onPress(): void;
  color?: string;
  size?: number;
  /** A raised round background, for buttons that float over content. */
  filled?: boolean;
  disabled?: boolean;
}) {
  const colors = useColors();
  const styles = useStyles();
  const color = colorProp ?? colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      disabled={disabled}
      hitSlop={4}
      style={({ pressed }) => [
        styles.iconButton,
        filled && styles.iconButtonFilled,
        pressed && { backgroundColor: colors.surfacePressed },
        disabled && { opacity: 0.4 },
      ]}
    >
      <Icon name={icon} size={size} color={color} />
    </Pressable>
  );
}

/** A rounded chip: a quick action, or one choice of several. */
export function Chip({
  label,
  icon,
  selected,
  disabled,
  onPress,
  trailing,
  accessibilityLabel,
}: {
  label: string;
  icon?: IconName;
  selected?: boolean;
  disabled?: boolean;
  onPress(): void;
  /** Extra content after the label, such as diff counts. */
  trailing?: ReactNode;
  /** What a screen reader says instead of the label, when the label alone is too terse. */
  accessibilityLabel?: string;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected, disabled }}
      onPress={() => {
        haptics.select();
        onPress();
      }}
      disabled={disabled}
      style={({ pressed }) => [
        styles.chip,
        selected && styles.chipSelected,
        pressed && !selected && { backgroundColor: colors.surfacePressed },
        disabled && { opacity: 0.4 },
      ]}
    >
      {icon ? (
        <Icon name={icon} size={15} color={selected ? colors.accent : colors.textMuted} />
      ) : null}
      <Text style={[styles.chipText, selected && { color: colors.accent }]} numberOfLines={1}>
        {label}
      </Text>
      {trailing}
    </Pressable>
  );
}

/** Two to four mutually exclusive choices, as a compact segmented control. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  style,
  fitLabels,
}: {
  options: readonly { value: T; label: string; detail?: ReactNode }[];
  value: T;
  onChange(value: T): void;
  style?: StyleProp<ViewStyle>;
  /** Sizes each segment to its label and shares out the room left, for long or uneven labels. */
  fitLabels?: boolean;
}) {
  const styles = useStyles();
  return (
    <View style={[styles.segment, style]} accessibilityRole="tablist">
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => {
              if (active) return;
              haptics.select();
              onChange(option.value);
            }}
            style={[
              styles.segmentItem,
              fitLabels ? styles.segmentItemFitted : styles.segmentItemEqual,
              active && styles.segmentItemActive,
            ]}
          >
            <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
              {option.label}
            </Text>
            {option.detail}
          </Pressable>
        );
      })}
    </View>
  );
}

/** "+12 −3" in diff colors. Zero counts are left out. */
export function DiffCounts({
  additions,
  deletions,
  style,
}: {
  additions: number;
  deletions: number;
  style?: StyleProp<TextStyle>;
}) {
  const colors = useColors();
  const styles = useStyles();
  if (!additions && !deletions) return null;
  return (
    <Text style={[styles.diffCounts, style]}>
      {additions ? <Text style={{ color: colors.diffAddText }}>+{additions}</Text> : null}
      {additions && deletions ? " " : null}
      {deletions ? <Text style={{ color: colors.diffRemoveText }}>−{deletions}</Text> : null}
    </Text>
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
  const styles = useStyles();
  return (
    <Text style={[styles.mono, style]} numberOfLines={numberOfLines}>
      {children}
    </Text>
  );
}

/** A placeholder block that gently pulses while content loads. */
export function Skeleton({
  width,
  height = 12,
  style,
}: {
  width: DimensionValue;
  height?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = useColors();
  const opacity = useRef(new Animated.Value(0.5)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 650, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.5, duration: 650, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);
  return (
    <Animated.View
      style={[
        { width, height, borderRadius: height / 2, backgroundColor: colors.surfaceRaised, opacity },
        style,
      ]}
    />
  );
}

/** Skeleton rows shaped like a list of two-line rows, for a list's first load. */
export function SkeletonRows({ count = 6, inset = 44 }: { count?: number; inset?: number }) {
  const styles = useStyles();
  return (
    <View accessibilityLabel="Loading" accessible>
      {Array.from({ length: count }, (_, index) => (
        <View key={index} style={[styles.skeletonRow, { paddingLeft: inset }]}>
          <Skeleton width={`${70 - ((index * 13) % 30)}%`} height={13} />
          <Skeleton width={`${38 - ((index * 7) % 15)}%`} height={10} />
        </View>
      ))}
    </View>
  );
}

export function EmptyState({
  title,
  detail,
  icon,
  action,
}: {
  title: string;
  detail?: string;
  icon?: IconName;
  action?: ReactNode;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.empty}>
      {icon ? (
        <View style={styles.emptyIcon}>
          <Icon name={icon} size={22} color={colors.textMuted} />
        </View>
      ) : null}
      <Text style={styles.emptyTitle}>{title}</Text>
      {detail ? <Text style={styles.emptyDetail}>{detail}</Text> : null}
      {action}
    </View>
  );
}

export function ErrorBanner({
  message,
  onRetry,
  onDismiss,
  style,
}: {
  message: string;
  onRetry?(): void;
  onDismiss?(): void;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={[styles.errorBanner, style]} accessibilityRole="alert">
      <Icon name="error" size={18} color={colors.diffRemoveText} />
      <Text style={styles.errorText}>{message}</Text>
      {onRetry ? (
        <Pressable onPress={onRetry} hitSlop={10} accessibilityRole="button">
          <Text style={styles.errorAction}>Retry</Text>
        </Pressable>
      ) : null}
      {onDismiss ? (
        <Pressable
          onPress={onDismiss}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Dismiss"
        >
          <Icon name="close" size={16} color={colors.diffRemoveText} />
        </Pressable>
      ) : null}
    </View>
  );
}

export function SectionHeader({ title, count }: { title: string; count?: number }) {
  const styles = useStyles();
  return (
    <View style={styles.sectionHeader} accessibilityRole="header">
      <Text style={styles.sectionTitle}>{title}</Text>
      {count !== undefined ? <Text style={styles.sectionCount}>{count}</Text> : null}
    </View>
  );
}

/** A horizontal row of chips that scrolls when it overflows. */
export function ChipRow({
  children,
  style,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={[{ flexGrow: 0 }, style]}
      contentContainerStyle={styles.chipRow}
    >
      {children}
    </ScrollView>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    inlineSpinner: { width: 14, height: 14, transform: [{ scale: 0.75 }] },
    pill: { borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 2 },
    pillText: { fontSize: 11, fontWeight: "600" },
    button: {
      minHeight: 48,
      borderRadius: radius.lg,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: spacing.sm,
      paddingHorizontal: spacing.lg,
    },
    buttonText: { ...type.headline },
    iconButton: {
      width: MIN_TAP_TARGET - 4,
      height: MIN_TAP_TARGET - 4,
      borderRadius: radius.pill,
      alignItems: "center",
      justifyContent: "center",
    },
    iconButtonFilled: {
      backgroundColor: colors.surfaceRaised,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderStrong,
    },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      minHeight: 36,
      paddingHorizontal: 14,
      borderRadius: radius.pill,
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderStrong,
    },
    chipSelected: { backgroundColor: colors.accentTint, borderColor: colors.accent },
    chipText: { ...type.label, color: colors.text },
    chipRow: { gap: spacing.sm, paddingHorizontal: spacing.lg, alignItems: "center" },
    segment: {
      flexDirection: "row",
      backgroundColor: colors.surface,
      borderRadius: radius.md,
      padding: 3,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    segmentItem: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      minHeight: 34,
      borderRadius: radius.sm + 1,
    },
    segmentItemEqual: { flex: 1 },
    segmentItemFitted: { flexGrow: 1, flexShrink: 1, flexBasis: "auto", paddingHorizontal: 6 },
    segmentItemActive: { backgroundColor: colors.surfacePressed },
    segmentText: { ...type.label, color: colors.textMuted },
    segmentTextActive: { color: colors.text },
    diffCounts: { fontFamily: fonts.mono, fontSize: 12, fontVariant: ["tabular-nums"] },
    mono: { fontFamily: fonts.mono, fontSize: 12, color: colors.textMuted },
    skeletonRow: { gap: 8, paddingVertical: 14, paddingRight: spacing.lg },
    empty: { alignItems: "center", padding: spacing.xl, gap: spacing.sm, marginTop: 56 },
    emptyIcon: {
      width: 48,
      height: 48,
      borderRadius: 24,
      backgroundColor: colors.surface,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: spacing.xs,
    },
    emptyTitle: { ...type.headline, color: colors.text, textAlign: "center" },
    emptyDetail: { ...type.subhead, color: colors.textMuted, textAlign: "center", maxWidth: 300 },
    errorBanner: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.sm,
      backgroundColor: colors.dangerTint,
      borderRadius: radius.md,
      paddingHorizontal: spacing.md,
      paddingVertical: 10,
      margin: spacing.lg,
    },
    errorText: { ...type.subhead, flex: 1, color: colors.diffRemoveText },
    errorAction: { ...type.label, color: colors.diffRemoveText, textDecorationLine: "underline" },
    sectionHeader: {
      flexDirection: "row",
      alignItems: "baseline",
      gap: spacing.sm,
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.xl,
      paddingBottom: spacing.xs,
      backgroundColor: colors.background,
    },
    sectionTitle: { ...type.label, color: colors.textMuted },
    sectionCount: { ...type.caption, color: colors.textFaint },
  })
);
