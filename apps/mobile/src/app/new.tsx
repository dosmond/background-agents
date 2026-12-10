import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { Button, ErrorBanner, Mono } from "@/components/ui";
import type { HarnessId, InstallationRepository } from "@/lib/api-types";
import { useApi } from "@/lib/auth";
import { HARNESS_LABELS, modelDisplayName } from "@/lib/format";
import {
  createSessionErrorMessage,
  useMacOnline,
  useSandboxBackendChoice,
} from "@/lib/sandbox-backend";
import { colors, radius, spacing } from "@/lib/theme";

/** Harnesses offered here; Codex is left to the web app until it has a model picker of its own. */
const HARNESSES: HarnessId[] = ["claude", "opencode"];

/** Which harness can run a model: Claude Agent runs Anthropic models only. */
function harnessRuns(harness: HarnessId, model: string): boolean {
  return harness === "claude" ? model.startsWith("anthropic/") : true;
}

function Chip({
  label,
  selected,
  disabled,
  onPress,
}: {
  label: string;
  selected: boolean;
  disabled?: boolean;
  onPress(): void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityState={{ selected, disabled }}
      style={[styles.chip, selected && styles.chipSelected, disabled && styles.chipDisabled]}
    >
      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{label}</Text>
    </Pressable>
  );
}

export default function NewSessionScreen() {
  const { api } = useApi();
  const [repos, setRepos] = useState<InstallationRepository[] | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [repoQuery, setRepoQuery] = useState("");
  const [repo, setRepo] = useState<InstallationRepository | null>(null);
  const [harness, setHarness] = useState<HarnessId>("claude");
  const [model, setModel] = useState<string | null>(null);
  const [backend, setBackend] = useSandboxBackendChoice();
  const macOffline = useMacOnline(api) === false;
  const waitingForMac = backend === "local" && macOffline;
  const [prompt, setPrompt] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.listRepos(), api.getModelPreferences().catch(() => ({ enabledModels: [] }))])
      .then(([repoList, preferences]) => {
        setRepos(repoList.repos.filter((item) => !item.archived));
        setModels(preferences.enabledModels);
      })
      .catch((cause: unknown) =>
        setLoadError(cause instanceof Error ? cause.message : "Could not load repositories")
      );
  }, [api]);

  const harnessModels = useMemo(
    () => models.filter((id) => harnessRuns(harness, id)),
    [models, harness]
  );

  useEffect(() => {
    if (model && !harnessRuns(harness, model)) setModel(null);
  }, [harness, model]);

  const visibleRepos = useMemo(() => {
    const needle = repoQuery.trim().toLowerCase();
    return (repos ?? [])
      .filter((item) => !needle || item.fullName.toLowerCase().includes(needle))
      .slice(0, 30);
  }, [repos, repoQuery]);

  const create = async () => {
    if (!repo || !prompt.trim() || waitingForMac) return;
    setCreating(true);
    setError(null);
    try {
      const { sessionId } = await api.createSession(
        {
          repoOwner: repo.owner,
          repoName: repo.name,
          harness,
          model: model ?? undefined,
          sandboxBackend: backend,
        },
        prompt.trim()
      );
      router.dismiss();
      router.push({ pathname: "/sessions/[id]", params: { id: sessionId } });
    } catch (cause) {
      setError(createSessionErrorMessage(cause, backend));
      setCreating(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        {loadError ? <ErrorBanner message={loadError} /> : null}

        <Text style={styles.label}>Repository</Text>
        {repo ? (
          <Pressable style={styles.selectedRepo} onPress={() => setRepo(null)}>
            <View style={{ flex: 1 }}>
              <Text style={styles.repoName}>{repo.fullName}</Text>
              <Mono>{repo.defaultBranch}</Mono>
            </View>
            <Text style={styles.change}>Change</Text>
          </Pressable>
        ) : (
          <View style={styles.card}>
            <TextInput
              value={repoQuery}
              onChangeText={setRepoQuery}
              placeholder="Search repositories"
              placeholderTextColor={colors.textFaint}
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.search}
            />
            {repos === null && !loadError ? (
              <ActivityIndicator style={{ padding: spacing.lg }} color={colors.textMuted} />
            ) : null}
            {visibleRepos.map((item) => (
              <Pressable
                key={item.id}
                onPress={() => setRepo(item)}
                style={({ pressed }) => [
                  styles.repoRow,
                  pressed && { backgroundColor: colors.surfaceRaised },
                ]}
              >
                <Text style={styles.repoName} numberOfLines={1}>
                  {item.fullName}
                </Text>
                {item.private ? <Mono>private</Mono> : null}
              </Pressable>
            ))}
            {repos && !visibleRepos.length ? (
              <Text style={styles.muted}>No repositories match.</Text>
            ) : null}
          </View>
        )}

        <Text style={styles.label}>Runs on</Text>
        <View style={styles.chips}>
          <Chip label="Cloud" selected={backend === "cloud"} onPress={() => setBackend("cloud")} />
          <Chip
            label="This Mac"
            selected={backend === "local"}
            disabled={macOffline && backend !== "local"}
            onPress={() => setBackend("local")}
          />
        </View>
        {macOffline ? (
          <Text style={styles.hint}>
            {waitingForMac
              ? "Your Mac is offline. Open the desktop app on it, or choose Cloud."
              : "Your Mac is offline."}
          </Text>
        ) : null}

        <Text style={styles.label}>Agent</Text>
        <View style={styles.chips}>
          {HARNESSES.map((value) => (
            <Chip
              key={value}
              label={HARNESS_LABELS[value]}
              selected={harness === value}
              onPress={() => setHarness(value)}
            />
          ))}
        </View>

        <Text style={styles.label}>Model</Text>
        <View style={styles.chips}>
          <Chip label="Default" selected={model === null} onPress={() => setModel(null)} />
          {harnessModels.map((id) => (
            <Chip
              key={id}
              label={modelDisplayName(id)}
              selected={model === id}
              onPress={() => setModel(id)}
            />
          ))}
        </View>

        <Text style={styles.label}>Task</Text>
        <TextInput
          value={prompt}
          onChangeText={setPrompt}
          placeholder="What should the agent do?"
          placeholderTextColor={colors.textFaint}
          multiline
          style={styles.prompt}
        />

        {error ? <Text style={styles.error}>{error}</Text> : null}

        <Button
          title="Start session"
          onPress={create}
          loading={creating}
          disabled={!repo || !prompt.trim() || waitingForMac}
          style={{ marginTop: spacing.lg }}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.sm, paddingBottom: 64 },
  label: { color: colors.textMuted, fontSize: 13, fontWeight: "600", marginTop: spacing.md },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: "hidden",
  },
  search: {
    color: colors.text,
    fontSize: 16,
    padding: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  repoRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 11,
  },
  repoName: { flex: 1, color: colors.text, fontSize: 15 },
  selectedRepo: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.accent,
    padding: spacing.md,
    gap: spacing.sm,
  },
  change: { color: colors.accent, fontWeight: "600" },
  muted: { color: colors.textMuted, padding: spacing.md },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 999,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    backgroundColor: colors.surface,
  },
  chipSelected: { borderColor: colors.accent, backgroundColor: "rgba(215, 180, 122, 0.12)" },
  chipDisabled: { opacity: 0.4 },
  chipText: { color: colors.textMuted, fontSize: 13, fontWeight: "600" },
  chipTextSelected: { color: colors.accent },
  prompt: {
    minHeight: 120,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.text,
    fontSize: 16,
    padding: spacing.md,
    textAlignVertical: "top",
  },
  error: { color: colors.diffRemoveText, fontSize: 14, marginTop: spacing.sm },
  hint: { color: colors.textFaint, fontSize: 12 },
});
