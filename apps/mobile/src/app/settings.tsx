import Constants from "expo-constants";
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { Icon } from "@/components/icons";
import { Button, Mono } from "@/components/ui";
import { useApi } from "@/lib/auth";
import { colors, radius, spacing, type } from "@/lib/theme";

function Row({
  label,
  value,
  onPress,
  external,
}: {
  label: string;
  value?: string;
  onPress?(): void;
  /** Opens a web page rather than another screen. */
  external?: boolean;
}) {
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
      {onPress ? (
        <View style={styles.chevron}>
          <Icon name={external ? "external" : "chevronRight"} size={16} color={colors.textFaint} />
        </View>
      ) : null}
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
      <Text style={styles.section}>Connection</Text>
      <View style={styles.card}>
        <Row label="Workspace" value={connection.appName} />
        <Row label="Server" value={host} />
      </View>

      <Text style={styles.section}>This device</Text>
      <View style={styles.card}>
        <Row label="Notifications" onPress={() => router.push("/notifications")} />
      </View>

      <Text style={styles.section}>On the web</Text>
      <View style={styles.card}>
        <Row
          label="Model providers"
          onPress={() => openWeb("/settings?tab=model-providers")}
          external
        />
        <Row
          label="Access tokens"
          onPress={() => openWeb("/settings?tab=access-tokens")}
          external
        />
        <Row label="Open the web app" onPress={() => openWeb("/")} external />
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
    ...type.label,
    color: colors.textMuted,
    marginTop: spacing.xl,
    marginBottom: spacing.sm,
    marginLeft: spacing.xs,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    overflow: "hidden",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    minHeight: 50,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  rowLabel: { ...type.callout, color: colors.text },
  chevron: { marginLeft: "auto" },
  footer: {
    color: colors.textFaint,
    fontSize: 12,
    textAlign: "center",
    marginTop: spacing.md,
    lineHeight: 17,
  },
});
