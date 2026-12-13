import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Animated, Easing, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon, type IconName } from "@/components/icons";
import { haptics } from "@/lib/haptics";
import { MIN_TAP_TARGET, radius, spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

export interface SheetAction {
  label: string;
  icon?: IconName;
  /** Drawn in the danger color: archiving, signing out, anything that discards work. */
  destructive?: boolean;
  onPress(): void;
}

export interface SheetOptions {
  title?: string;
  message?: string;
  actions: SheetAction[];
  cancelLabel?: string;
  /** Runs after the sheet closes without an action: Cancel, the backdrop, or Back. */
  onCancel?(): void;
}

interface ActionSheetApi {
  /** Shows a sheet of actions. A chosen action runs after the sheet has closed. */
  show(options: SheetOptions): void;
  /** Asks before something destructive: one danger action and Cancel. */
  confirm(options: {
    title: string;
    message?: string;
    confirmLabel: string;
    icon?: IconName;
    onConfirm(): void;
    onCancel?(): void;
  }): void;
}

const ActionSheetContext = createContext<ActionSheetApi | null>(null);

const OPEN_DURATION_MS = 220;
const CLOSE_DURATION_MS = 160;
/** How far below its resting place the sheet starts, in points. */
const SLIDE_DISTANCE = 320;

export function useActionSheet(): ActionSheetApi {
  const api = useContext(ActionSheetContext);
  if (!api) throw new Error("useActionSheet must be used inside ActionSheetProvider");
  return api;
}

/**
 * The app's own replacement for native alerts and action sheets: a dark sheet that slides up from
 * the bottom, matching the rest of the app on both platforms (Android's native dialog is a gray
 * box with all-caps buttons).
 */
export function ActionSheetProvider({ children }: { children: ReactNode }) {
  const [sheet, setSheet] = useState<SheetOptions | null>(null);
  const [visible, setVisible] = useState(false);
  const progress = useRef(new Animated.Value(0)).current;
  const pending = useRef<(() => void) | null>(null);
  const closing = useRef(false);

  const show = useCallback(
    (options: SheetOptions) => {
      closing.current = false;
      pending.current = null;
      progress.setValue(0);
      setSheet(options);
      setVisible(true);
    },
    [progress]
  );

  useEffect(() => {
    if (!visible) return;
    Animated.timing(progress, {
      toValue: 1,
      duration: OPEN_DURATION_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [visible, progress]);

  const close = useCallback(
    (then?: () => void) => {
      if (closing.current) return;
      closing.current = true;
      pending.current = then ?? null;
      Animated.timing(progress, {
        toValue: 0,
        duration: CLOSE_DURATION_MS,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }).start(() => {
        setVisible(false);
        setSheet(null);
        const run = pending.current;
        pending.current = null;
        run?.();
      });
    },
    [progress]
  );

  const confirm = useCallback<ActionSheetApi["confirm"]>(
    ({ title, message, confirmLabel, icon, onConfirm, onCancel }) =>
      show({
        title,
        message,
        onCancel,
        actions: [{ label: confirmLabel, icon, destructive: true, onPress: onConfirm }],
      }),
    [show]
  );

  const api = useMemo(() => ({ show, confirm }), [show, confirm]);

  return (
    <ActionSheetContext.Provider value={api}>
      {children}
      <Modal
        visible={visible}
        transparent
        animationType="none"
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={() => close(sheet?.onCancel)}
      >
        {sheet ? <Sheet options={sheet} progress={progress} onClose={close} /> : null}
      </Modal>
    </ActionSheetContext.Provider>
  );
}

function Sheet({
  options,
  progress,
  onClose,
}: {
  options: SheetOptions;
  progress: Animated.Value;
  onClose(then?: () => void): void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const translateY = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [SLIDE_DISTANCE, 0],
  });

  return (
    <View style={styles.root}>
      <Animated.View style={[styles.backdrop, { opacity: progress }]}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={() => onClose(options.onCancel)}
          accessibilityRole="button"
          accessibilityLabel="Dismiss"
        />
      </Animated.View>
      <Animated.View
        style={[
          styles.sheet,
          { paddingBottom: Math.max(insets.bottom, spacing.lg), transform: [{ translateY }] },
        ]}
      >
        <View style={styles.grabber} />
        {options.title || options.message ? (
          <View style={styles.header}>
            {options.title ? (
              <Text style={styles.title} numberOfLines={2}>
                {options.title}
              </Text>
            ) : null}
            {options.message ? <Text style={styles.message}>{options.message}</Text> : null}
          </View>
        ) : null}
        <View style={styles.group}>
          {options.actions.map((action, index) => (
            <Pressable
              key={action.label}
              accessibilityRole="button"
              onPress={() => {
                if (action.destructive) haptics.firm();
                else haptics.select();
                onClose(action.onPress);
              }}
              style={({ pressed }) => [
                styles.action,
                index > 0 && styles.actionDivider,
                pressed && styles.actionPressed,
              ]}
            >
              {action.icon ? (
                <Icon
                  name={action.icon}
                  size={20}
                  color={action.destructive ? colors.danger : colors.textMuted}
                />
              ) : null}
              <Text style={[styles.actionLabel, action.destructive && styles.destructive]}>
                {action.label}
              </Text>
            </Pressable>
          ))}
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => onClose(options.onCancel)}
          style={({ pressed }) => [styles.cancel, pressed && styles.actionPressed]}
        >
          <Text style={styles.cancelLabel}>{options.cancelLabel ?? "Cancel"}</Text>
        </Pressable>
      </Animated.View>
    </View>
  );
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
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.sm,
      gap: spacing.md,
    },
    grabber: {
      alignSelf: "center",
      width: 36,
      height: 4,
      borderRadius: radius.pill,
      backgroundColor: colors.borderStrong,
      marginBottom: spacing.xs,
    },
    header: { paddingHorizontal: spacing.xs, gap: spacing.xs },
    title: { ...type.headline, color: colors.text },
    message: { ...type.subhead, color: colors.textMuted },
    group: {
      backgroundColor: colors.surfaceRaised,
      borderRadius: radius.lg,
      overflow: "hidden",
    },
    action: {
      minHeight: MIN_TAP_TARGET + 8,
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.md,
      paddingHorizontal: spacing.lg,
    },
    actionDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.borderStrong,
    },
    actionPressed: { backgroundColor: colors.surfacePressed },
    actionLabel: { ...type.body, color: colors.text, flex: 1 },
    destructive: { color: colors.danger },
    cancel: {
      minHeight: MIN_TAP_TARGET + 8,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radius.lg,
      backgroundColor: colors.surfaceRaised,
    },
    cancelLabel: { ...type.headline, color: colors.text },
  })
);
