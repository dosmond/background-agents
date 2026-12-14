import Constants from "expo-constants";
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";

import { useActionSheet } from "@/components/action-sheet";
import { Icon } from "@/components/icons";
import { Button, Mono } from "@/components/ui";
import type { SessionMessageMode } from "@/lib/api-types";
import { useApi } from "@/lib/auth";
import { haptics } from "@/lib/haptics";
import { radius, spacing, type } from "@/lib/theme";
import { PALETTES, THEME_OPTIONS, type Palette } from "@/lib/palettes";
import { makeStyles, useColors, useTheme } from "@/lib/theme-context";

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
  const colors = useColors();
  const styles = useStyles();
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

/**
 * "Messages between sessions": whether agents' messages to other sessions are delivered on their
 * own. Shows nothing until the setting loads; a failed save goes back to the stored value.
 */
function SessionMessagesRow() {
  const colors = useColors();
  const styles = useStyles();
  const { api } = useApi();
  const [mode, setMode] = useState<SessionMessageMode | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    api
      .getSessionMessagePreferences()
      .then((stored) => current && setMode(stored.mode))
      .catch(() => current && setError("Could not load this setting."));
    return () => {
      current = false;
    };
  }, [api]);

  const change = (automatic: boolean) => {
    const previous = mode;
    const next: SessionMessageMode = automatic ? "automatic" : "off";
    setMode(next);
    setError(null);
    api
      .setSessionMessagePreferences(next)
      .then((stored) => setMode(stored.mode))
      .catch(() => {
        setMode(previous);
        setError("Could not save this setting.");
      });
  };

  return (
    <View style={styles.toggleRow}>
      <View style={{ flex: 1 }}>
        <Text style={styles.rowLabel}>Messages between sessions</Text>
        <Text style={styles.rowDetail}>
          {error ??
            "Agents' messages to other sessions are delivered automatically. Off: only to their own parent and children."}
        </Text>
      </View>
      <Switch
        accessibilityLabel="Messages between sessions"
        value={mode === "automatic"}
        disabled={mode === null}
        onValueChange={change}
        trackColor={{ true: colors.accent, false: colors.border }}
        thumbColor={colors.text}
      />
    </View>
  );
}

/** A small preview of a theme drawn in its own colors: page, a card line and the accent. */
function ThemeSwatch({ palette }: { palette: Palette }) {
  return (
    <View style={[swatchStyles.frame, { backgroundColor: palette.background }]}>
      <View style={[swatchStyles.line, { backgroundColor: palette.surfaceRaised, width: "70%" }]} />
      <View style={[swatchStyles.line, { backgroundColor: palette.surfaceRaised, width: "45%" }]} />
      <View style={[swatchStyles.dot, { backgroundColor: palette.accent }]} />
    </View>
  );
}

function ThemePicker() {
  const colors = useColors();
  const styles = useStyles();
  const { preference, setPreference } = useTheme();
  return (
    <View style={styles.themeGrid}>
      {THEME_OPTIONS.map((option) => {
        const selected = option.id === preference;
        return (
          <Pressable
            key={option.id}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            accessibilityLabel={`${option.label} theme`}
            onPress={() => {
              haptics.select();
              setPreference(option.id);
            }}
            style={({ pressed }) => [
              styles.themeCard,
              selected && { borderColor: colors.accent },
              pressed && { backgroundColor: colors.surfacePressed },
            ]}
          >
            {option.id === "system" ? (
              <View style={swatchStyles.split}>
                <View style={{ flex: 1 }}>
                  <ThemeSwatch palette={PALETTES.light} />
                </View>
                <View style={{ flex: 1 }}>
                  <ThemeSwatch palette={PALETTES.dark} />
                </View>
              </View>
            ) : (
              <ThemeSwatch palette={PALETTES[option.id]} />
            )}
            <View style={styles.themeText}>
              <View style={{ flex: 1 }}>
                <Text style={styles.themeLabel}>{option.label}</Text>
                <Text style={styles.themeDescription} numberOfLines={1}>
                  {option.description}
                </Text>
              </View>
              {selected ? <Icon name="check" size={16} color={colors.accent} /> : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

export default function SettingsScreen() {
  const styles = useStyles();
  const { connection, signOut } = useApi();
  const sheet = useActionSheet();
  const host = new URL(connection.webOrigin).host;
  const openWeb = (path: string) =>
    void WebBrowser.openBrowserAsync(`${connection.webOrigin}${path}`);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.section}>Appearance</Text>
      <ThemePicker />

      <Text style={styles.section}>Connection</Text>
      <View style={styles.card}>
        <Row label="Workspace" value={connection.appName} />
        <Row label="Server" value={host} />
      </View>

      <Text style={styles.section}>This device</Text>
      <View style={styles.card}>
        <Row label="Notifications" onPress={() => router.push("/notifications")} />
      </View>

      <Text style={styles.section}>Sessions</Text>
      <View style={styles.card}>
        <Row label="Suggested repositories" onPress={() => router.push("/suggested-repos")} />
        <SessionMessagesRow />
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
          sheet.confirm({
            title: "Sign out?",
            message: `You'll need to sign in to ${host} again.`,
            confirmLabel: "Sign out",
            icon: "signOut",
            onConfirm: () => {
              router.dismissAll();
              void signOut();
            },
          })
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

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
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
    rowDetail: { ...type.caption, color: colors.textMuted, marginTop: 2 },
    toggleRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.md,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
      minHeight: 50,
    },
    chevron: { marginLeft: "auto" },
    themeGrid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
    themeCard: {
      width: "48.5%",
      flexGrow: 1,
      padding: spacing.sm,
      gap: spacing.sm,
      borderRadius: radius.lg,
      borderWidth: 1.5,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    themeText: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.xs,
      paddingHorizontal: 2,
    },
    themeLabel: { ...type.subhead, fontWeight: "600", color: colors.text },
    themeDescription: { ...type.caption, color: colors.textMuted },
    footer: {
      color: colors.textFaint,
      fontSize: 12,
      textAlign: "center",
      marginTop: spacing.md,
      lineHeight: 17,
    },
  })
);

/** Swatches draw in the theme they preview, not the active one, so their styles are fixed. */
const swatchStyles = StyleSheet.create({
  frame: {
    height: 56,
    borderRadius: radius.md,
    padding: spacing.sm,
    gap: 5,
    justifyContent: "center",
    overflow: "hidden",
  },
  split: { flexDirection: "row", borderRadius: radius.md, overflow: "hidden" },
  line: { height: 7, borderRadius: radius.pill },
  dot: {
    position: "absolute",
    right: spacing.sm,
    bottom: spacing.sm,
    width: 12,
    height: 12,
    borderRadius: radius.pill,
  },
});
