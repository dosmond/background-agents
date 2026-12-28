import { useState } from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from "react-native";

import { Icon } from "@/components/icons";
import { useApi } from "@/lib/auth";
import { formatFileSize } from "@/lib/format";
import { haptics } from "@/lib/haptics";
import { radius, spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";
import type { TimelineItem } from "@/lib/timeline";

export type FileItem = Extract<TimelineItem, { kind: "file" }>;

/**
 * A file the agent uploaded. Tapping it opens a signed link in the phone's browser, which downloads
 * it in the background and can resume: files run to gigabytes.
 */
export function FileCard({ sessionId, item }: { sessionId: string; item: FileItem }) {
  const colors = useColors();
  const styles = useStyles();
  const { api } = useApi();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const details = [item.sizeBytes === null ? null : formatFileSize(item.sizeBytes), item.caption]
    .filter(Boolean)
    .join(" · ");

  const download = async () => {
    haptics.tap();
    setOpening(true);
    setError(null);
    try {
      const { url } = await api.getFileDownloadLink(sessionId, item.artifactId);
      await Linking.openURL(url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not download the file");
    } finally {
      setOpening(false);
    }
  };

  return (
    <Pressable
      disabled={opening}
      onPress={download}
      style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
      accessibilityRole="button"
      accessibilityState={{ disabled: opening, busy: opening }}
      accessibilityLabel={`Download ${item.filename}${details ? `, ${details}` : ""}`}
      accessibilityHint="Opens the download in your browser"
    >
      <Icon name="file" size={20} color={colors.accent} />
      <View style={styles.text}>
        <Text style={styles.name} numberOfLines={2} ellipsizeMode="middle">
          {item.filename}
        </Text>
        {error ? (
          <Text style={styles.error} accessibilityLiveRegion="polite">
            {error}
          </Text>
        ) : details ? (
          <Text style={styles.detail} numberOfLines={2}>
            {details}
          </Text>
        ) : null}
      </View>
      {opening ? (
        <ActivityIndicator size="small" color={colors.textMuted} />
      ) : (
        <Icon name="download" size={18} color={colors.textMuted} />
      )}
    </Pressable>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    card: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.md,
      minHeight: 56,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderRadius: radius.lg,
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderStrong,
    },
    cardPressed: { opacity: 0.7 },
    text: { flex: 1, gap: 2 },
    name: { ...type.subhead, color: colors.text, fontWeight: "600" },
    detail: { ...type.caption, color: colors.textMuted },
    error: { ...type.caption, color: colors.danger },
  })
);
