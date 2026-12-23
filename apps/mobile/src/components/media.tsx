import { Image, type ImageSource } from "expo-image";
import { useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { VideoViewer } from "@/components/video-viewer";
import { ZoomableImage } from "@/components/zoomable-image";
import { useApi } from "@/lib/auth";
import { radius, spacing } from "@/lib/theme";
import { makeStyles } from "@/lib/theme-context";
import type { TimelineItem } from "@/lib/timeline";

export type MediaItem = Extract<TimelineItem, { kind: "media" }>;

/** A screenshot or video the agent captured, as it appears in the conversation. */
export function MediaCard({
  sessionId,
  item,
  onPress,
}: {
  sessionId: string;
  item: MediaItem;
  onPress(): void;
}) {
  const styles = useStyles();
  const { api } = useApi();
  const [failed, setFailed] = useState(false);
  const isVideo = item.mediaType === "video";
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={item.caption}
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.8 }]}
    >
      <View style={styles.preview}>
        {isVideo ? (
          <>
            <Text style={styles.play}>▶</Text>
            <Text style={styles.hint}>Tap to play</Text>
          </>
        ) : failed ? (
          <Text style={styles.hint}>Preview unavailable</Text>
        ) : (
          <Image
            source={api.mediaSource(sessionId, item.artifactId)}
            // Screenshots can show private code, so they are not written to disk.
            cachePolicy="memory"
            contentFit="cover"
            contentPosition="top"
            transition={150}
            style={StyleSheet.absoluteFill}
            onError={() => setFailed(true)}
          />
        )}
      </View>
      <Text style={styles.caption} numberOfLines={2}>
        {item.caption}
      </Text>
    </Pressable>
  );
}

/** A screenshot full screen, to pinch, drag, or double-tap into, or a video, playing. */
export function MediaViewer({
  sessionId,
  item,
  onOpenInBrowser,
  onClose,
}: {
  sessionId: string;
  item: MediaItem;
  /** Offered when a video can't be played in the app. */
  onOpenInBrowser(): void;
  onClose(): void;
}) {
  const { api } = useApi();
  if (item.mediaType === "video") {
    return (
      <VideoViewer
        sessionId={sessionId}
        artifactId={item.artifactId}
        caption={item.caption}
        onOpenInBrowser={onOpenInBrowser}
        onClose={onClose}
      />
    );
  }
  return (
    <ImageViewer
      source={api.mediaSource(sessionId, item.artifactId)}
      caption={item.caption}
      onClose={onClose}
    />
  );
}

/** Any image full screen, to pinch, drag, or double-tap into. */
export function ImageViewer({
  source,
  caption,
  onClose,
}: {
  source: ImageSource;
  caption: string;
  onClose(): void;
}) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();

  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      {/* A modal is its own native window on Android, so gestures need their own root in it. */}
      <GestureHandlerRootView
        style={[styles.viewer, { paddingTop: insets.top, paddingBottom: insets.bottom }]}
      >
        <View style={styles.viewerHeader}>
          <Text style={styles.viewerCaption} numberOfLines={2}>
            {caption}
          </Text>
          <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Close">
            <Text style={styles.close}>✕</Text>
          </Pressable>
        </View>
        <ZoomableImage source={source} />
      </GestureHandlerRootView>
    </Modal>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    card: {
      backgroundColor: colors.surface,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.border,
      overflow: "hidden",
    },
    preview: {
      aspectRatio: 16 / 10,
      backgroundColor: colors.codeBackground,
      alignItems: "center",
      justifyContent: "center",
      gap: spacing.sm,
    },
    play: { color: colors.text, fontSize: 28 },
    hint: { color: colors.textFaint, fontSize: 12 },
    caption: {
      color: colors.textMuted,
      fontSize: 13,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    viewer: { flex: 1, backgroundColor: colors.background },
    viewerHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.md,
      padding: spacing.lg,
    },
    viewerCaption: { flex: 1, color: colors.text, fontSize: 14 },
    close: { color: colors.textMuted, fontSize: 20 },
  })
);
