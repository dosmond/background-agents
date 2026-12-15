import { Image } from "expo-image";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { merchantInitial } from "@/lib/budget";
import { type } from "@/lib/theme";
import { makeStyles } from "@/lib/theme-context";

const SIZE = 32;

/**
 * A merchant's logo from Plaid, or the first letter of its name when Plaid has none or it does
 * not load. Decorative: the row it sits in already says the merchant's name.
 */
export function MerchantLogo({ name, logoUrl }: { name: string; logoUrl: string | null }) {
  const styles = useStyles();
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (logoUrl && failedUrl !== logoUrl) {
    return (
      <Image
        source={{ uri: logoUrl }}
        style={[styles.frame, styles.image]}
        contentFit="cover"
        cachePolicy="disk"
        accessible={false}
        onError={() => setFailedUrl(logoUrl)}
      />
    );
  }
  return (
    <View style={[styles.frame, styles.tile]} accessible={false}>
      <Text style={styles.initial}>{merchantInitial(name)}</Text>
    </View>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    frame: {
      width: SIZE,
      height: SIZE,
      borderRadius: SIZE / 2,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    image: { backgroundColor: colors.surface },
    tile: {
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.surfaceRaised,
    },
    initial: { ...type.label, color: colors.textMuted },
  })
);
