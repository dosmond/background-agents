import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Animated,
  Easing,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon, type IconName } from "@/components/icons";
import { haptics } from "@/lib/haptics";
import { useKeyboardHeight } from "@/lib/keyboard";
import { MIN_TAP_TARGET, radius, spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

const OPEN_DURATION_MS = 240;
const CLOSE_DURATION_MS = 180;
/** How far below its resting place the sheet starts, in points. */
const SLIDE_DISTANCE = 480;
/** The most of the window a sheet takes, so the screen behind still shows above it. */
const MAX_HEIGHT_FRACTION = 0.82;

/**
 * A sheet that slides up over the screen for one of a composer's choices: a title, a Done button
 * and whatever the choice needs. `open` drives it; it slides away before it unmounts, and calls
 * `onClosed` once it has, so whatever comes next (the keyboard, say) doesn't fight the animation.
 */
export function PickerSheet({
  open,
  title,
  onClose,
  onClosed,
  children,
  footer,
}: {
  open: boolean;
  title: string;
  /** The backdrop, Back or Done asked to close. */
  onClose(): void;
  onClosed?(): void;
  children: ReactNode;
  /** A note under the list, always in view. */
  footer?: ReactNode;
}) {
  const colors = useColors();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const keyboardHeight = useKeyboardHeight();
  const [progress] = useState(() => new Animated.Value(0));
  const [mounted, setMounted] = useState(open);
  // Mount as soon as it opens; it unmounts once it has slid away.
  if (open && !mounted) setMounted(true);
  const closedCallback = useRef(onClosed);
  useEffect(() => {
    closedCallback.current = onClosed;
  }, [onClosed]);
  const shown = useRef(false);

  useEffect(() => {
    if (open) {
      shown.current = true;
      Animated.timing(progress, {
        toValue: 1,
        duration: OPEN_DURATION_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
      return;
    }
    if (!shown.current) return;
    Animated.timing(progress, {
      toValue: 0,
      duration: CLOSE_DURATION_MS,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (!finished) return;
      shown.current = false;
      setMounted(false);
      closedCallback.current?.();
    });
  }, [open, progress]);

  if (!mounted) return null;

  const translateY = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [SLIDE_DISTANCE, 0],
  });
  const available = windowHeight - insets.top - keyboardHeight;

  return (
    <Modal
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        <Animated.View style={[styles.backdrop, { opacity: progress }]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Dismiss"
          />
        </Animated.View>
        <Animated.View
          style={[
            styles.sheet,
            {
              maxHeight: Math.max(240, available * MAX_HEIGHT_FRACTION),
              marginBottom: keyboardHeight,
              paddingBottom: keyboardHeight ? spacing.sm : Math.max(insets.bottom, spacing.lg),
              transform: [{ translateY }],
            },
          ]}
        >
          <View style={styles.grabber} />
          <View style={styles.header}>
            <Text style={styles.title} accessibilityRole="header">
              {title}
            </Text>
            <Pressable
              onPress={() => {
                haptics.select();
                onClose();
              }}
              hitSlop={8}
              style={({ pressed }) => [styles.done, pressed && { opacity: 0.6 }]}
              accessibilityRole="button"
            >
              <Text style={[styles.doneLabel, { color: colors.accent }]}>Done</Text>
            </Pressable>
          </View>
          <View style={styles.body}>{children}</View>
          {footer}
        </Animated.View>
      </View>
    </Modal>
  );
}

/** One choice in a sheet: an icon, a name, a note under it, and a check when it's the one. */
export function PickerRow({
  label,
  detail,
  icon,
  selected,
  disabled,
  onPress,
  trailing,
}: {
  label: string;
  detail?: string | null;
  icon?: IconName;
  selected?: boolean;
  disabled?: boolean;
  onPress(): void;
  /** Something after the check, such as a star that adds the row to suggestions. */
  trailing?: ReactNode;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Pressable
      onPress={() => {
        haptics.select();
        onPress();
      }}
      disabled={disabled}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surfacePressed }]}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
    >
      {icon ? (
        <Icon name={icon} size={18} color={disabled ? colors.textFaint : colors.textMuted} />
      ) : null}
      <View style={styles.rowText}>
        <Text style={[styles.rowLabel, disabled && { color: colors.textFaint }]} numberOfLines={1}>
          {label}
        </Text>
        {detail ? (
          <Text style={styles.rowDetail} numberOfLines={2}>
            {detail}
          </Text>
        ) : null}
      </View>
      <View style={styles.check}>
        {selected ? <Icon name="check" size={18} color={colors.accent} strokeWidth={2.2} /> : null}
      </View>
      {trailing}
    </Pressable>
  );
}

/** Small print under a sheet's list. */
export function SheetNote({ children }: { children: ReactNode }) {
  const styles = useStyles();
  return <Text style={styles.note}>{children}</Text>;
}

/** A label above a group of rows in a sheet. */
export function SheetSection({ title }: { title: string }) {
  const styles = useStyles();
  return <Text style={styles.section}>{title}</Text>;
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    root: { flex: 1, justifyContent: "flex-end" },
    backdrop: { ...StyleSheet.absoluteFill, backgroundColor: colors.overlay },
    sheet: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: radius.xl,
      borderTopRightRadius: radius.xl,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderStrong,
      paddingTop: spacing.sm,
    },
    grabber: {
      alignSelf: "center",
      width: 36,
      height: 4,
      borderRadius: radius.pill,
      backgroundColor: colors.borderStrong,
      marginBottom: spacing.xs,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      paddingLeft: spacing.xl,
      paddingRight: spacing.md,
      minHeight: MIN_TAP_TARGET,
    },
    title: { ...type.headline, color: colors.text, flex: 1 },
    done: { paddingHorizontal: spacing.sm, minHeight: MIN_TAP_TARGET, justifyContent: "center" },
    doneLabel: { ...type.headline },
    body: { flexShrink: 1 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.md,
      paddingLeft: spacing.xl,
      paddingRight: spacing.md,
      minHeight: MIN_TAP_TARGET + 6,
      paddingVertical: spacing.sm,
    },
    rowText: { flex: 1, gap: 2 },
    rowLabel: { ...type.callout, color: colors.text },
    rowDetail: { ...type.footnote, color: colors.textMuted },
    check: { width: 20, alignItems: "center" },
    note: {
      ...type.footnote,
      color: colors.textMuted,
      paddingHorizontal: spacing.xl,
      paddingTop: spacing.sm,
    },
    section: {
      ...type.label,
      color: colors.textMuted,
      paddingHorizontal: spacing.xl,
      paddingTop: spacing.md,
      paddingBottom: spacing.xs,
    },
  })
);
