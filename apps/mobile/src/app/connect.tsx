import { useEffect, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Button, ErrorBanner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { fonts, radius, spacing } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

export default function ConnectScreen() {
  const colors = useColors();
  const styles = useStyles();
  const { state, signInWithBrowser, signInWithToken } = useAuth();
  const [server, setServer] = useState("");
  const [token, setToken] = useState("");
  const [useToken, setUseToken] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const notice = state.status === "signed-out" ? state.notice : undefined;

  // Development only: sign in to a local stack (e.g. `npm run preview`) without typing on a
  // simulator. Both variables are read at bundle time and never set for release builds.
  useEffect(() => {
    const devServer = process.env.EXPO_PUBLIC_DEV_SERVER;
    const devToken = process.env.EXPO_PUBLIC_DEV_TOKEN;
    if (!__DEV__ || !devServer || !devToken || notice) return;
    setServer(devServer);
    setUseToken(true);
    setToken(devToken);
    setBusy(true);
    signInWithToken(devServer, devToken)
      .catch((cause: unknown) =>
        setError(cause instanceof Error ? cause.message : "Sign-in failed")
      )
      .finally(() => setBusy(false));
  }, [notice, signInWithToken]);

  const submit = async () => {
    setError(null);
    setBusy(true);
    try {
      if (useToken) await signInWithToken(server, token);
      else await signInWithBrowser(server);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  };

  const ready = server.trim().length > 0 && (!useToken || token.trim().length > 0);

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
          <View style={styles.hero}>
            <View style={styles.logo}>
              <Text style={styles.logoGlyph}>{">_"}</Text>
            </View>
            <Text style={styles.title}>Background agents, in your pocket</Text>
            <Text style={styles.subtitle}>
              Connect to your deployment to watch sessions, steer agents, and review changes.
            </Text>
          </View>

          {notice ? <ErrorBanner message={notice} /> : null}

          <Text style={styles.label}>Server</Text>
          <TextInput
            value={server}
            onChangeText={setServer}
            placeholder="agents.example.com"
            placeholderTextColor={colors.textFaint}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            textContentType="URL"
            style={styles.input}
          />

          {useToken ? (
            <>
              <Text style={styles.label}>Access token</Text>
              <TextInput
                value={token}
                onChangeText={setToken}
                placeholder="oi_pat_…"
                placeholderTextColor={colors.textFaint}
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry
                style={[styles.input, { fontFamily: fonts.mono }]}
              />
              <Text style={styles.hint}>
                Create one on the web in Settings → Access tokens with the sessions and repositories
                permissions.
              </Text>
            </>
          ) : null}

          {error ? <Text style={styles.error}>{error}</Text> : null}

          <Button
            title={useToken ? "Connect" : "Sign in"}
            onPress={submit}
            loading={busy}
            disabled={!ready}
            style={{ marginTop: spacing.lg }}
          />
          <Button
            title={useToken ? "Sign in with the browser instead" : "Use an access token instead"}
            variant="secondary"
            onPress={() => {
              setError(null);
              setUseToken((value) => !value);
            }}
            style={{ marginTop: spacing.sm }}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.background },
    container: { padding: spacing.xl, paddingTop: 48, gap: spacing.sm },
    hero: { alignItems: "center", gap: spacing.md, marginBottom: spacing.xl },
    logo: {
      width: 64,
      height: 64,
      borderRadius: radius.lg,
      backgroundColor: colors.surfaceRaised,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: "center",
      justifyContent: "center",
    },
    logoGlyph: { color: colors.accent, fontFamily: fonts.mono, fontSize: 22, fontWeight: "700" },
    title: { color: colors.text, fontSize: 24, fontWeight: "700", textAlign: "center" },
    subtitle: { color: colors.textMuted, fontSize: 15, textAlign: "center", lineHeight: 21 },
    label: { color: colors.textMuted, fontSize: 13, fontWeight: "600", marginTop: spacing.md },
    input: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: radius.md,
      color: colors.text,
      fontSize: 16,
      paddingHorizontal: spacing.md,
      paddingVertical: 13,
    },
    hint: { color: colors.textFaint, fontSize: 12, lineHeight: 17 },
    error: { color: colors.diffRemoveText, fontSize: 14, marginTop: spacing.sm, lineHeight: 20 },
  })
);
