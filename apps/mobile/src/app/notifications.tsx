import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Linking,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";

import { Button, ErrorBanner } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { useApi } from "@/lib/auth";
import {
  BUDGET_NOTIFICATION_KINDS,
  NOTIFICATION_KIND_COPY,
  SESSION_NOTIFICATION_KINDS,
  type NotificationKind,
  withKind,
  type NotificationPreferences,
} from "@/lib/notifications";
import { hasPushPermission, registerForPush } from "@/lib/push";
import { radius, spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

function ToggleRow({
  label,
  detail,
  value,
  disabled,
  onChange,
}: {
  label: string;
  detail?: string;
  value: boolean;
  disabled?: boolean;
  onChange(value: boolean): void;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.row}>
      <View style={{ flex: 1 }}>
        <Text style={[styles.rowLabel, disabled && { color: colors.textFaint }]}>{label}</Text>
        {detail ? <Text style={styles.rowDetail}>{detail}</Text> : null}
      </View>
      <Switch
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        trackColor={{ true: colors.accent, false: colors.border }}
        thumbColor={colors.text}
      />
    </View>
  );
}

export default function NotificationsScreen() {
  const colors = useColors();
  const styles = useStyles();
  const { api, signOut } = useApi();
  const [preferences, setPreferences] = useState<NotificationPreferences | null>(null);
  const [permitted, setPermitted] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The last preferences the server confirmed, to roll back to when a save fails.
  const saved = useRef<NotificationPreferences | null>(null);

  const report = useCallback(
    (cause: unknown) => {
      if (cause instanceof ApiError && cause.isUnauthorized) {
        void signOut("Your access expired or was revoked. Sign in again.");
        return;
      }
      setError(cause instanceof Error ? cause.message : "Something went wrong");
    },
    [signOut]
  );

  // Reload on focus and when coming back from the system settings, where permission may change.
  useFocusEffect(
    useCallback(() => {
      const refreshPermission = () => {
        hasPushPermission()
          .then(setPermitted)
          .catch(() => setPermitted(false));
      };
      refreshPermission();
      api
        .getNotificationPreferences()
        .then(({ preferences: loaded }) => {
          saved.current = loaded;
          setPreferences(loaded);
          setError(null);
        })
        .catch(report);
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") refreshPermission();
      });
      return () => subscription.remove();
    }, [api, report])
  );

  const save = (next: NotificationPreferences) => {
    setPreferences(next);
    api
      .setNotificationPreferences(next)
      .then(({ preferences: stored }) => {
        saved.current = stored;
        setPreferences(stored);
        setError(null);
      })
      .catch((cause) => {
        setPreferences(saved.current);
        report(cause);
      });
  };

  const allow = async () => {
    try {
      const result = await registerForPush(api);
      if (result.status === "registered") setPermitted(true);
      else if (result.status === "denied") await Linking.openSettings();
      else setError(result.reason);
    } catch (cause) {
      report(cause);
    }
  };

  if (!preferences) {
    return (
      <View style={[styles.screen, styles.centered]}>
        {error ? <ErrorBanner message={error} /> : <ActivityIndicator color={colors.textMuted} />}
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      {error ? <ErrorBanner message={error} /> : null}

      {permitted === false ? (
        <View style={styles.notice}>
          <Text style={styles.noticeText}>
            Notifications are off for this app on this phone. Allow them to receive anything below.
          </Text>
          <Button title="Allow notifications" onPress={() => void allow()} />
        </View>
      ) : null}

      <View style={styles.card}>
        <ToggleRow
          label="Push notifications"
          detail="On every phone you're signed in on"
          value={preferences.enabled}
          onChange={(enabled) => save({ ...preferences, enabled })}
        />
      </View>

      {(
        [
          {
            title: "Sessions",
            kinds: SESSION_NOTIFICATION_KINDS,
            footer:
              "Notifications go to the person who started the session. Tap one to open its session.",
          },
          {
            title: "Budget",
            kinds: BUDGET_NOTIFICATION_KINDS,
            footer:
              "About your recurring payments, for the workspace Owner. Tap one to open the payment.",
          },
        ] as const
      ).map((group) => (
        <View key={group.title}>
          <Text style={styles.section}>{group.title}</Text>
          <View style={styles.card}>
            {group.kinds.map((kind: NotificationKind) => (
              <ToggleRow
                key={kind}
                label={NOTIFICATION_KIND_COPY[kind].label}
                detail={NOTIFICATION_KIND_COPY[kind].detail}
                value={preferences.kinds[kind]}
                disabled={!preferences.enabled}
                onChange={(enabled) => save(withKind(preferences, kind, enabled))}
              />
            ))}
          </View>
          <Text style={styles.footer}>{group.footer}</Text>
        </View>
      ))}
    </ScrollView>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    centered: { alignItems: "center", justifyContent: "center", padding: spacing.lg },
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
      paddingVertical: spacing.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    rowLabel: { ...type.callout, color: colors.text },
    rowDetail: { ...type.caption, color: colors.textMuted, marginTop: 2 },
    notice: {
      backgroundColor: colors.surfaceRaised,
      borderRadius: radius.md,
      padding: spacing.md,
      gap: spacing.md,
      marginBottom: spacing.lg,
    },
    noticeText: { color: colors.text, fontSize: 14, lineHeight: 19 },
    footer: {
      color: colors.textFaint,
      fontSize: 12,
      textAlign: "center",
      marginTop: spacing.md,
      lineHeight: 17,
    },
  })
);
