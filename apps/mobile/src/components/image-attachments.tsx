import * as Crypto from "expo-crypto";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { useCallback, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { Icon } from "@/components/icons";
import { addPickedAssets, MAX_ATTACHMENTS_PER_MESSAGE, type PendingImage } from "@/lib/attachments";
import { useApi } from "@/lib/auth";
import { haptics } from "@/lib/haptics";
import { radius, spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

/** Images chosen for the next prompt, and the photo library that adds them. */
export function useImageAttachments() {
  const [images, setImages] = useState<PendingImage[]>([]);
  const [error, setError] = useState<string | null>(null);

  const pick = useCallback(async () => {
    const remaining = MAX_ATTACHMENTS_PER_MESSAGE - images.length;
    if (remaining <= 0) {
      setError(`You can attach up to ${MAX_ATTACHMENTS_PER_MESSAGE} images per message`);
      return;
    }
    haptics.select();
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsMultipleSelection: true,
        selectionLimit: remaining,
        orderedSelection: true,
        // Re-encodes photos, so a full-size camera image fits under the upload limit.
        quality: 0.8,
        // iOS hands over HEIC photos as JPEG, a format the agent can read.
        preferredAssetRepresentationMode:
          ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
      });
      if (result.canceled) return;
      const next = addPickedAssets(images, result.assets, Crypto.randomUUID);
      setImages(next.images);
      setError(next.error);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open your photos");
    }
  }, [images]);

  const remove = useCallback((key: string) => {
    haptics.select();
    setImages((current) => current.filter((image) => image.key !== key));
    setError(null);
  }, []);

  const clear = useCallback(() => {
    setImages([]);
    setError(null);
  }, []);

  return { images, error, pick, remove, clear, dismissError: () => setError(null) };
}

/** Thumbnails of the pending images, each with a button that removes it. */
export function AttachmentStrip({
  images,
  error,
  onRemove,
  disabled,
  style,
}: {
  images: readonly PendingImage[];
  error?: string | null;
  onRemove(key: string): void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = useColors();
  const styles = useStyles();
  if (!images.length && !error) return null;
  return (
    <View style={style}>
      {images.length ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.row}
          keyboardShouldPersistTaps="handled"
        >
          {images.map((image) => (
            <View key={image.key} style={styles.thumb}>
              <Image
                source={{ uri: image.uri }}
                style={styles.thumbImage}
                contentFit="cover"
                accessibilityLabel={image.name}
              />
              <Pressable
                onPress={() => onRemove(image.key)}
                disabled={disabled}
                hitSlop={8}
                style={styles.remove}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${image.name}`}
              >
                <Icon name="close" size={11} strokeWidth={2.6} color={colors.background} />
              </Pressable>
            </View>
          ))}
        </ScrollView>
      ) : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

/** An image sent with a prompt, as a small preview; `onPress` opens it full screen. */
export function SentImage({
  sessionId,
  attachment,
  onPress,
}: {
  sessionId: string;
  attachment: { attachmentId: string; name: string };
  onPress(): void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const { api } = useApi();
  const [failed, setFailed] = useState(false);
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.sent, pressed && { opacity: 0.8 }]}
      accessibilityRole="imagebutton"
      accessibilityLabel={attachment.name}
    >
      {failed ? (
        <View style={styles.sentFailed}>
          <Icon name="image" size={22} color={colors.textFaint} />
        </View>
      ) : (
        <Image
          source={api.attachmentSource(sessionId, attachment.attachmentId)}
          // Attachments can show private code, so they are not written to disk.
          cachePolicy="memory"
          contentFit="cover"
          transition={150}
          style={StyleSheet.absoluteFill}
          onError={() => setFailed(true)}
        />
      )}
    </Pressable>
  );
}

const THUMB_SIZE = 56;
const SENT_SIZE = 120;

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    row: { gap: spacing.sm, paddingTop: 6, paddingRight: 6 },
    thumb: { width: THUMB_SIZE, height: THUMB_SIZE },
    thumbImage: {
      width: THUMB_SIZE,
      height: THUMB_SIZE,
      borderRadius: radius.md,
      backgroundColor: colors.surfacePressed,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderStrong,
    },
    remove: {
      position: "absolute",
      top: -6,
      right: -6,
      width: 20,
      height: 20,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.text,
    },
    sent: {
      width: SENT_SIZE,
      height: SENT_SIZE,
      borderRadius: radius.md,
      overflow: "hidden",
      backgroundColor: colors.surfacePressed,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderStrong,
    },
    sentFailed: { flex: 1, alignItems: "center", justifyContent: "center" },
    error: { ...type.caption, color: colors.diffRemoveText, marginTop: spacing.xs },
  })
);
