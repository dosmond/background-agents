import * as SecureStore from "expo-secure-store";
import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon } from "@/components/icons";
import { AttachmentStrip, useImageAttachments } from "@/components/image-attachments";
import { Button, Chip, ChipRow, ErrorBanner, Mono, Segmented } from "@/components/ui";
import type { HarnessId, InstallationRepository } from "@/lib/api-types";
import { ATTACHMENT_ONLY_MESSAGE } from "@/lib/attachments";
import { useApi } from "@/lib/auth";
import { HARNESS_LABELS, modelDisplayName } from "@/lib/format";
import { haptics } from "@/lib/haptics";
import { useKeyboardHeight } from "@/lib/keyboard";
import {
  createSessionErrorMessage,
  useMacOnline,
  useSandboxBackendChoice,
} from "@/lib/sandbox-backend";
import { radius, spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

/** Harnesses offered here; Codex is left to the web app until it has a model picker of its own. */
const HARNESSES: HarnessId[] = ["claude", "opencode"];

/** The repository the last session started in, offered first next time. */
const LAST_REPO_KEY = "openinspect.lastRepo";

/** Repositories listed at once in the picker; search narrows the rest. */
const REPO_PICKER_LIMIT = 30;

/** Which harness can run a model: Claude Agent runs Anthropic models only. */
function harnessRuns(harness: HarnessId, model: string): boolean {
  return harness === "claude" ? model.startsWith("anthropic/") : true;
}

function FieldLabel({ children }: { children: string }) {
  const styles = useStyles();
  return <Text style={styles.label}>{children}</Text>;
}

export default function NewSessionScreen() {
  const colors = useColors();
  const styles = useStyles();
  const { api } = useApi();
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight();
  const keyboardVisible = keyboardHeight > 0;
  const [repos, setRepos] = useState<InstallationRepository[] | null>(null);
  const [models, setModels] = useState<string[]>([]);
  // Agents the deployment has turned on; null until loaded (or from an older control plane).
  const [enabledHarnesses, setEnabledHarnesses] = useState<HarnessId[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [repoQuery, setRepoQuery] = useState("");
  const [repo, setRepo] = useState<InstallationRepository | null>(null);
  const [pickingRepo, setPickingRepo] = useState(false);
  const [selectedHarness, setHarness] = useState<HarnessId>("claude");
  const offeredHarnesses = useMemo(
    () => HARNESSES.filter((value) => !enabledHarnesses || enabledHarnesses.includes(value)),
    [enabledHarnesses]
  );
  // A choice the deployment turned off falls back to the first agent still on.
  const harness: HarnessId | undefined = offeredHarnesses.includes(selectedHarness)
    ? selectedHarness
    : offeredHarnesses[0];
  const [model, setModel] = useState<string | null>(null);
  const [backend, setBackend] = useSandboxBackendChoice();
  const macOffline = useMacOnline(api) === false;
  const waitingForMac = backend === "local" && macOffline;
  const [prompt, setPrompt] = useState("");
  const attachments = useImageAttachments();
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      api.listRepos(),
      api.getModelPreferences().catch(() => ({ enabledModels: [] })),
      SecureStore.getItemAsync(LAST_REPO_KEY).catch(() => null),
    ])
      .then(([repoList, preferences, lastRepo]) => {
        const available = repoList.repos.filter((item) => !item.archived);
        setRepos(available);
        setModels(preferences.enabledModels);
        if ("enabledHarnesses" in preferences && Array.isArray(preferences.enabledHarnesses)) {
          setEnabledHarnesses(preferences.enabledHarnesses);
        }
        const remembered = available.find((item) => item.fullName === lastRepo);
        // A choice made while this loaded wins over the remembered one.
        if (remembered) setRepo((current) => current ?? remembered);
        else setPickingRepo(true);
      })
      .catch((cause: unknown) => {
        setLoadError(cause instanceof Error ? cause.message : "Could not load repositories");
        setPickingRepo(true);
      });
  }, [api]);

  const harnessModels = useMemo(
    () => (harness ? models.filter((id) => harnessRuns(harness, id)) : []),
    [models, harness]
  );

  useEffect(() => {
    if (model && harness && !harnessRuns(harness, model)) setModel(null);
  }, [harness, model]);

  const visibleRepos = useMemo(() => {
    const needle = repoQuery.trim().toLowerCase();
    return (repos ?? [])
      .filter((item) => !needle || item.fullName.toLowerCase().includes(needle))
      .slice(0, REPO_PICKER_LIMIT);
  }, [repos, repoQuery]);

  const chooseRepo = (item: InstallationRepository) => {
    haptics.select();
    setRepo(item);
    setPickingRepo(false);
    setRepoQuery("");
  };

  const hasTask = prompt.trim().length > 0 || attachments.images.length > 0;
  const ready = Boolean(repo && hasTask && !waitingForMac && harness);

  const create = async () => {
    if (!repo || !hasTask || waitingForMac || !harness) return;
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
        prompt.trim() || ATTACHMENT_ONLY_MESSAGE,
        attachments.images
      );
      SecureStore.setItemAsync(LAST_REPO_KEY, repo.fullName).catch(() => {
        // Only a convenience for next time.
      });
      haptics.success();
      router.dismiss();
      router.push({ pathname: "/sessions/[id]", params: { id: sessionId } });
    } catch (cause) {
      haptics.error();
      setError(createSessionErrorMessage(cause, backend));
      setCreating(false);
    }
  };

  return (
    <View style={[styles.screen, { paddingBottom: keyboardHeight }]}>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
      >
        {loadError ? <ErrorBanner message={loadError} style={{ margin: 0 }} /> : null}

        <View style={styles.taskCard}>
          <TextInput
            value={prompt}
            onChangeText={setPrompt}
            placeholder="What should the agent do?"
            placeholderTextColor={colors.textFaint}
            multiline
            autoFocus
            style={styles.prompt}
            accessibilityLabel="Task"
          />
          <View style={styles.taskFooter}>
            <AttachmentStrip
              images={attachments.images}
              error={attachments.error}
              onRemove={attachments.remove}
              disabled={creating}
              style={styles.taskAttachments}
            />
            <Pressable
              onPress={() => void attachments.pick()}
              disabled={creating}
              hitSlop={6}
              style={({ pressed }) => [
                styles.attachButton,
                pressed && styles.pressed,
                creating && { opacity: 0.4 },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Attach images"
            >
              <Icon name="image" size={18} color={colors.textMuted} />
              <Text style={styles.attachLabel}>Add images</Text>
            </Pressable>
          </View>
        </View>

        <FieldLabel>Repository</FieldLabel>
        <View style={styles.card}>
          <Pressable
            onPress={() => {
              haptics.select();
              setPickingRepo((value) => !value);
            }}
            style={({ pressed }) => [styles.repoSelected, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityState={{ expanded: pickingRepo }}
            accessibilityLabel={repo ? `Repository ${repo.fullName}` : "Choose a repository"}
          >
            <View style={{ flex: 1, gap: 2 }}>
              {repo ? (
                <>
                  <Text style={styles.repoName} numberOfLines={1}>
                    {repo.fullName}
                  </Text>
                  <View style={styles.branchRow}>
                    <Icon name="branch" size={12} color={colors.textFaint} />
                    <Mono>{repo.defaultBranch}</Mono>
                  </View>
                </>
              ) : (
                <Text style={[styles.repoName, { color: colors.textMuted }]}>
                  Choose a repository
                </Text>
              )}
            </View>
            <Icon
              name={pickingRepo ? "chevronDown" : "chevronRight"}
              size={16}
              color={colors.textFaint}
            />
          </Pressable>
          {pickingRepo ? (
            <>
              <View style={styles.search}>
                <Icon name="search" size={16} color={colors.textFaint} />
                <TextInput
                  value={repoQuery}
                  onChangeText={setRepoQuery}
                  placeholder="Search repositories"
                  placeholderTextColor={colors.textFaint}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={styles.searchInput}
                />
              </View>
              {repos === null && !loadError ? (
                <ActivityIndicator style={{ padding: spacing.lg }} color={colors.textMuted} />
              ) : null}
              {visibleRepos.map((item) => (
                <Pressable
                  key={item.id}
                  onPress={() => chooseRepo(item)}
                  style={({ pressed }) => [styles.repoRow, pressed && styles.pressed]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: repo?.id === item.id }}
                >
                  <Text style={styles.repoRowName} numberOfLines={1}>
                    {item.fullName}
                  </Text>
                  {item.private ? <Mono style={{ color: colors.textFaint }}>private</Mono> : null}
                  {repo?.id === item.id ? (
                    <Icon name="check" size={16} color={colors.accent} strokeWidth={2.2} />
                  ) : null}
                </Pressable>
              ))}
              {repos && !visibleRepos.length ? (
                <Text style={styles.muted}>No repositories match.</Text>
              ) : null}
            </>
          ) : null}
        </View>

        <FieldLabel>Runs on</FieldLabel>
        <Segmented
          value={backend}
          onChange={(next) => {
            if (next === "local" && macOffline) return;
            setBackend(next);
          }}
          options={[
            { value: "cloud", label: "Cloud" },
            {
              value: "local",
              label: "This Mac",
              detail: macOffline ? <Text style={styles.offline}>offline</Text> : null,
            },
          ]}
        />
        {waitingForMac ? (
          <Text style={styles.hint}>
            Your Mac is offline. Open the desktop app on it, or choose Cloud.
          </Text>
        ) : null}

        <FieldLabel>Agent</FieldLabel>
        {harness ? (
          <Segmented<HarnessId>
            value={harness}
            onChange={setHarness}
            options={offeredHarnesses.map((value) => ({ value, label: HARNESS_LABELS[value] }))}
          />
        ) : (
          <Text style={styles.hint}>
            No agent available here is turned on. Turn one on in Settings › Models on the web.
          </Text>
        )}

        <FieldLabel>Model</FieldLabel>
        <ChipRow style={styles.chipRow}>
          <Chip label="Default" selected={model === null} onPress={() => setModel(null)} />
          {harnessModels.map((id) => (
            <Chip
              key={id}
              label={modelDisplayName(id)}
              selected={model === id}
              onPress={() => setModel(id)}
            />
          ))}
        </ChipRow>
      </ScrollView>

      <View
        style={[
          styles.footer,
          { paddingBottom: keyboardVisible ? spacing.sm : Math.max(insets.bottom, spacing.md) },
        ]}
      >
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Button
          title="Start session"
          icon="arrowUp"
          onPress={create}
          loading={creating}
          disabled={!ready}
        />
      </View>
    </View>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    content: { padding: spacing.lg, gap: spacing.sm, paddingBottom: spacing.xl },
    label: { ...type.label, color: colors.textMuted, marginTop: spacing.md },
    taskCard: {
      backgroundColor: colors.surface,
      borderRadius: radius.lg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderStrong,
    },
    prompt: {
      ...type.body,
      fontSize: 17,
      lineHeight: 24,
      minHeight: 132,
      maxHeight: 260,
      color: colors.text,
      padding: spacing.lg,
      paddingTop: spacing.lg,
      textAlignVertical: "top",
    },
    taskFooter: { paddingHorizontal: spacing.md, paddingBottom: spacing.md, gap: spacing.sm },
    taskAttachments: { paddingHorizontal: spacing.xs },
    attachButton: {
      flexDirection: "row",
      alignItems: "center",
      alignSelf: "flex-start",
      gap: 6,
      minHeight: 32,
      paddingHorizontal: spacing.sm,
      borderRadius: radius.pill,
    },
    attachLabel: { ...type.footnote, color: colors.textMuted, fontWeight: "500" },
    card: {
      backgroundColor: colors.surface,
      borderRadius: radius.lg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderStrong,
      overflow: "hidden",
    },
    pressed: { backgroundColor: colors.surfacePressed },
    repoSelected: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.sm,
      paddingHorizontal: spacing.lg,
      minHeight: 60,
    },
    repoName: { ...type.callout, color: colors.text, fontWeight: "500" },
    branchRow: { flexDirection: "row", alignItems: "center", gap: 4 },
    search: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.sm,
      paddingHorizontal: spacing.lg,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    searchInput: { ...type.callout, flex: 1, color: colors.text, paddingVertical: 12 },
    repoRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.sm,
      paddingHorizontal: spacing.lg,
      minHeight: 46,
    },
    repoRowName: { ...type.callout, flex: 1, color: colors.text },
    muted: { ...type.subhead, color: colors.textMuted, padding: spacing.lg },
    offline: { ...type.caption, color: colors.textFaint },
    chipRow: { marginHorizontal: -spacing.lg },
    footer: {
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.sm,
      gap: spacing.sm,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
      backgroundColor: colors.background,
    },
    error: { ...type.subhead, color: colors.diffRemoveText },
    hint: { ...type.caption, color: colors.textFaint },
  })
);
