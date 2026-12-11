import * as Haptics from "expo-haptics";

/**
 * Haptic feedback for the app's key actions. Each call is fire-and-forget: a device without
 * haptics (or a simulator) rejects, and that must never surface as an error.
 */
export const haptics = {
  /** A light tick for selections: a chip, a tab, a toggle. */
  select() {
    Haptics.selectionAsync().catch(() => {});
  },
  /** A soft tap for opening something or starting an action. */
  tap() {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  },
  /** A firmer tap for interrupting work, such as Stop. */
  firm() {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  },
  success() {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  },
  error() {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
  },
};
