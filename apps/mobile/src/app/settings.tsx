import Constants from "expo-constants";
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { Button, Mono } from "@/components/ui";
import { useApi } from "@/lib/auth";
import { colors, radius, spacing } from "@/lib/theme";

function Row({ label, value, onPress }: { label: string; value?: string; onPress?(): void }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => [
        styles.row,
        pressed && onPress && { backgroundColor: colors.surfaceRaised },
      ]}
    >
      <Text style={styles.rowLabel}>{label}</Text>
      {value ? (
        <Mono numberOfLines={1} style={{ flex: 1, textAlign: "right" }}>
          {value}
        </Mono>
      ) : null}
      {onPress ? <Text style={styles.chevron}>›</Text> : null}
    </Pressable>
  );
}

export default function SettingsScreen() {
  const { connection, signOut } = useApi();
  const host = new URL(connection.webOrigin).host;
  const openWeb = (path: string) =>
    void WebBrowser.openBrowserAsync(`${connection.webOrigin}${path}`);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.section}>CONNECTION</Text>
      <View style={styles.card}>
        <Row label="Workspace" value={connection.appName} />
        <Row label="Server" value={host} />
      </View>

      <Text style={styles.section}>THIS DEVICE</Text>
      <View style={styles.card}>
        <Row label="Notifications" onPress={() => router.push("/notifications")} />
      </View>

      <Text style={styles.section}>ON THE WEB</Text>
      <View style={styles.card}>
        <Row label="Model providers" onPress={() => openWeb("/settings?tab=model-providers")} />
        <Row label="Access tokens" onPress={() => openWeb("/settings?tab=access-tokens")} />
        <Row label="Open the web app" onPress={() => openWeb("/")} />
      </View>

      <Button
        title="Sign out"
        variant="danger"
        style={{ marginTop: spacing.xl }}
        onPress={() =>
          Alert.alert("Sign out?", `You'll need to sign in to ${host} again.`, [
            { text: "Cancel", style: "cancel" },
            {
              text: "Sign out",
              style: "destructive",
              onPress: () => {
                router.dismissAll();
                void signOut();
              },
            },
          ])
        }
      />
      <Text style={styles.footer}>
        Signing out removes the token from this device. Revoke it on the web under Access tokens to
        end it everywhere.
      </Text>
      <Text style={styles.footer}>Version {Constants.expoConfig?.version ?? "dev"}</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, paddingBottom: 64 },
  section: {
    color: colors.textFaint,
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.8,
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: "hidden",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  rowLabel: { color: colors.text, fontSize: 15 },
  chevron: { color: colors.textFaint, fontSize: 20, marginLeft: "auto" },
  footer: {
    color: colors.textFaint,
    fontSize: 12,
    textAlign: "center",
    marginTop: spacing.md,
    lineHeight: 17,
  },
});
