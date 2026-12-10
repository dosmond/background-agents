import { Image } from "expo-image";
import { useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useApi } from "@/lib/auth";
import { colors, radius, spacing } from "@/lib/theme";
import type { TimelineItem } from "@/lib/timeline";

export type MediaItem = Extract<TimelineItem, { kind: "media" }>;

/** How much wider than the screen a zoomed screenshot is drawn. */
const ZOOM_FACTOR = 3;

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
            <Text style={styles.hint}>Opens in the browser</Text>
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

/** A screenshot full screen. Tap it to zoom in and drag around, and tap again to fit it. */
export function MediaViewer({
  sessionId,
  item,
  onClose,
}: {
  sessionId: string;
  item: MediaItem;
  onClose(): void;
}) {
  const { api } = useApi();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [zoomed, setZoomed] = useState(false);
  const [aspectRatio, setAspectRatio] = useState<number | null>(null);

  const image = (
    <Image
      source={api.mediaSource(sessionId, item.artifactId)}
      cachePolicy="memory"
      contentFit="contain"
      style={
        zoomed && aspectRatio
          ? { width: width * ZOOM_FACTOR, height: (width * ZOOM_FACTOR) / aspectRatio }
          : StyleSheet.absoluteFill
      }
      onLoad={({ source }) => {
        if (source.height) setAspectRatio(source.width / source.height);
      }}
    />
  );

  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={[styles.viewer, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <View style={styles.viewerHeader}>
          <Text style={styles.viewerCaption} numberOfLines={2}>
            {item.caption}
          </Text>
          <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Close">
            <Text style={styles.close}>✕</Text>
          </Pressable>
        </View>
        {zoomed && aspectRatio ? (
          <ScrollView contentContainerStyle={styles.zoomContent} nestedScrollEnabled>
            <ScrollView horizontal nestedScrollEnabled>
              <Pressable onPress={() => setZoomed(false)}>{image}</Pressable>
            </ScrollView>
          </ScrollView>
        ) : (
          <Pressable style={{ flex: 1 }} onPress={() => setZoomed(true)}>
            {image}
          </Pressable>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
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
  zoomContent: { flexGrow: 1, justifyContent: "center" },
});
