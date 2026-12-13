import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { Icon } from "@/components/icons";
import { haptics } from "@/lib/haptics";
import { ARCHIVE_UNDO_WINDOW_MS, isSwipeArmed, swipeOutcome } from "@/lib/swipe-archive";
import { spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

/** How far a finger moves sideways before the row follows it, in points. */
const SWIPE_ACTIVATION_DISTANCE = 12;
/** How far a finger may drift up or down first; past it the list scrolls instead. */
const SWIPE_MAX_VERTICAL_DRIFT = 10;
/** How far the row travels before the "Archive" label is fully shown, in points. */
const LABEL_REVEAL_DISTANCE = 70;
const FLY_OFF_DURATION_MS = 180;
const ARM_DURATION_MS = 120;
const UNDO_FADE_DURATION_MS = 200;
const COLLAPSE_DURATION_MS = 240;
/** Covers the whole row, for the strip behind it and the Undo row over it. */
const FILL = { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 } as const;
const SPRING = { damping: 22, stiffness: 260, mass: 0.8 } as const;

function selectHaptic() {
  haptics.select();
}

/**
 * A list row that archives when swiped off either side. Past a third of the width the strip
 * behind it turns the accent color; letting go there (or flicking) sends the row off and calls
 * `onArchive`, which resolves `false` to put the row back. While `undoing`, the row is replaced
 * by an "Archived · Undo" row that closes after `ARCHIVE_UNDO_WINDOW_MS` and calls `onUndoExpired`.
 * When `undoing` turns false again (Undo was pressed), the row slides back into place.
 */
export function SwipeToArchive({
  title,
  inset,
  enabled,
  undoing,
  onArchive,
  onUndo,
  onUndoExpired,
  children,
}: {
  /** The session's title, repeated on the Undo row. */
  title: string;
  /** Where the row's title starts, so the Undo row's text lines up with it. */
  inset: number;
  enabled: boolean;
  undoing: boolean;
  onArchive(): Promise<boolean>;
  onUndo(): void;
  onUndoExpired(): void;
  children: ReactNode;
}) {
  const colors = useColors();
  const styles = useStyles();

  const width = useSharedValue(0);
  const height = useSharedValue(0);
  const translateX = useSharedValue(0);
  const armed = useSharedValue(false);
  const undoOpacity = useSharedValue(0);
  const countdown = useSharedValue(1);
  /** 1 while the row has its full height; runs to 0 as the Undo row closes. */
  const open = useSharedValue(1);
  const armedProgress = useDerivedValue(() =>
    withTiming(armed.get() ? 1 : 0, { duration: ARM_DURATION_MS })
  );

  // The gesture's worklets call back through refs, so they always reach the latest props.
  const onArchiveRef = useRef(onArchive);
  const onUndoExpiredRef = useRef(onUndoExpired);
  useLayoutEffect(() => {
    onArchiveRef.current = onArchive;
    onUndoExpiredRef.current = onUndoExpired;
  });

  const springBack = () => {
    armed.set(false);
    translateX.set(withSpring(0, SPRING));
  };
  const commit = () => {
    onArchiveRef.current().then(
      (archived) => {
        if (!archived) springBack();
      },
      () => springBack()
    );
  };
  const expire = () => onUndoExpiredRef.current();

  const pan = usePanGesture({
    enabled: enabled && !undoing,
    maxPointers: 1,
    activeOffsetX: [-SWIPE_ACTIVATION_DISTANCE, SWIPE_ACTIVATION_DISTANCE],
    failOffsetY: [-SWIPE_MAX_VERTICAL_DRIFT, SWIPE_MAX_VERTICAL_DRIFT],
    onUpdate: (event) => {
      "worklet";
      translateX.set(event.translationX);
      const nowArmed = isSwipeArmed(event.translationX, width.get());
      if (nowArmed !== armed.get()) {
        armed.set(nowArmed);
        if (nowArmed) scheduleOnRN(selectHaptic);
      }
    },
    onDeactivate: (event) => {
      "worklet";
      const direction = event.canceled
        ? 0
        : swipeOutcome(event.translationX, event.velocityX, width.get());
      if (direction === 0) {
        armed.set(false);
        translateX.set(withSpring(0, SPRING));
        return;
      }
      translateX.set(
        withTiming(direction * width.get(), { duration: FLY_OFF_DURATION_MS }, (finished) => {
          if (finished) scheduleOnRN(commit);
        })
      );
    },
  });

  // Shows the Undo row and starts its countdown; or, when Undo was pressed, brings the row back.
  const wasUndoing = useRef(false);
  useEffect(() => {
    if (undoing) {
      undoOpacity.set(withTiming(1, { duration: UNDO_FADE_DURATION_MS }));
      countdown.set(1);
      countdown.set(
        withTiming(0, { duration: ARCHIVE_UNDO_WINDOW_MS, easing: Easing.linear }, (finished) => {
          if (!finished) return;
          open.set(
            withTiming(0, { duration: COLLAPSE_DURATION_MS }, (closed) => {
              if (closed) scheduleOnRN(expire);
            })
          );
        })
      );
    } else if (wasUndoing.current) {
      cancelAnimation(countdown);
      cancelAnimation(open);
      open.set(1);
      undoOpacity.set(withTiming(0, { duration: UNDO_FADE_DURATION_MS }));
      springBack();
    }
    wasUndoing.current = undoing;
    // Shared values and the callbacks above are stable for what this effect needs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [undoing]);

  const containerStyle = useAnimatedStyle(() => {
    const progress = open.get();
    return progress < 1
      ? { height: height.get() * progress, opacity: progress }
      : { height: "auto", opacity: 1 };
  });
  const rowStyle = useAnimatedStyle(() => ({ transform: [{ translateX: translateX.get() }] }));
  const stripStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(armedProgress.get(), [0, 1], [colors.surface, colors.accent]),
  }));
  const labelColor = useAnimatedStyle(() => ({
    color: interpolateColor(armedProgress.get(), [0, 1], [colors.textMuted, colors.accentText]),
  }));
  const leadingStyle = useAnimatedStyle(() => ({
    opacity: interpolate(translateX.get(), [8, LABEL_REVEAL_DISTANCE], [0, 1], "clamp"),
  }));
  const trailingStyle = useAnimatedStyle(() => ({
    opacity: interpolate(translateX.get(), [-LABEL_REVEAL_DISTANCE, -8], [1, 0], "clamp"),
  }));
  const iconStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + armedProgress.get() * 0.18 }],
  }));
  const mutedIconStyle = useAnimatedStyle(() => ({ opacity: 1 - armedProgress.get() }));
  const armedIconStyle = useAnimatedStyle(() => ({ opacity: armedProgress.get() }));
  const undoStyle = useAnimatedStyle(() => ({ opacity: undoOpacity.get() }));
  const countdownStyle = useAnimatedStyle(() => ({ width: `${countdown.get() * 100}%` }));

  const icon = (
    <Animated.View style={[styles.icon, iconStyle]}>
      <Animated.View style={mutedIconStyle}>
        <Icon name="archive" size={20} color={colors.textMuted} />
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, armedIconStyle]}>
        <Icon name="archive" size={20} color={colors.accentText} />
      </Animated.View>
    </Animated.View>
  );

  return (
    <Animated.View
      style={[styles.container, containerStyle]}
      onLayout={({ nativeEvent: { layout } }) => {
        width.set(layout.width);
        if (open.get() === 1) height.set(layout.height);
      }}
    >
      <Animated.View
        style={[styles.strip, stripStyle]}
        importantForAccessibility="no-hide-descendants"
      >
        <Animated.View style={[styles.side, leadingStyle]}>
          {icon}
          <Animated.Text style={[styles.label, labelColor]}>Archive</Animated.Text>
        </Animated.View>
        <Animated.View style={[styles.side, trailingStyle]}>
          <Animated.Text style={[styles.label, labelColor]}>Archive</Animated.Text>
          {icon}
        </Animated.View>
      </Animated.View>
      <GestureDetector gesture={pan}>
        <Animated.View style={[styles.row, rowStyle]}>{children}</Animated.View>
      </GestureDetector>
      <Animated.View
        style={[styles.undo, { paddingLeft: inset }, undoStyle]}
        pointerEvents={undoing ? "auto" : "none"}
        accessibilityElementsHidden={!undoing}
        importantForAccessibility={undoing ? "auto" : "no-hide-descendants"}
      >
        <Text style={styles.undoArchived}>Archived</Text>
        <Text style={styles.undoTitle} numberOfLines={1}>
          {title}
        </Text>
        <Pressable
          onPress={() => {
            haptics.select();
            onUndo();
          }}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={`Undo archiving ${title}`}
          style={({ pressed }) => [styles.undoButton, pressed && { opacity: 0.6 }]}
        >
          <Text style={styles.undoLabel}>Undo</Text>
        </Pressable>
        <View style={[styles.countdownTrack, { left: inset }]}>
          <Animated.View style={[styles.countdownBar, countdownStyle]} />
        </View>
      </Animated.View>
    </Animated.View>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    container: { overflow: "hidden" },
    strip: {
      ...FILL,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: spacing.xl,
    },
    side: { flexDirection: "row", alignItems: "center", gap: 7 },
    icon: { width: 20, height: 20 },
    label: { ...type.label },
    row: { backgroundColor: colors.background },
    undo: {
      ...FILL,
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.sm,
      paddingRight: spacing.lg,
      backgroundColor: colors.background,
    },
    undoArchived: { ...type.subhead, color: colors.textMuted },
    undoTitle: { ...type.subhead, flex: 1, color: colors.textFaint },
    undoButton: { paddingVertical: spacing.sm, paddingLeft: spacing.lg },
    undoLabel: { ...type.label, fontSize: 14, color: colors.accent },
    countdownTrack: {
      position: "absolute",
      right: spacing.lg,
      bottom: 0,
      height: 2,
      backgroundColor: colors.border,
      overflow: "hidden",
    },
    countdownBar: { height: 2, backgroundColor: colors.textFaint },
  })
);
