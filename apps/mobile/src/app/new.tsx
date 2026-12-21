import * as SecureStore from "expo-secure-store";
import { router } from "expo-router";
import { useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import {
  Animated,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon, type IconName } from "@/components/icons";
import { AttachmentStrip, useImageAttachments } from "@/components/image-attachments";
import { EffortPicker } from "@/components/effort-picker";
import { PickerRow, PickerSheet, SheetNote, SheetSection } from "@/components/picker-sheet";
import { RepoList } from "@/components/repo-list";
import { ErrorBanner, InlineSpinner, Segmented } from "@/components/ui";
import type { HarnessId, InstallationRepository, ModelPreferences } from "@/lib/api-types";
import { ATTACHMENT_ONLY_MESSAGE } from "@/lib/attachments";
import { useApi } from "@/lib/auth";
import { effortLabel, HARNESS_LABELS, modelDisplayName } from "@/lib/format";
import { haptics } from "@/lib/haptics";
import { useKeyboardHeight } from "@/lib/keyboard";
import { harnessRuns, resolveEffort } from "@/lib/models";
import { greeting, offeredRepos, recentRepos, type RepoRef } from "@/lib/repo-suggestions";
import {
  createSessionErrorMessage,
  useMacOnline,
  useSandboxBackendChoice,
} from "@/lib/sandbox-backend";
import { useRepoSuggestions } from "@/lib/use-repo-suggestions";
import { radius, spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

/** Harnesses offered here; Codex is left to the web app until it has a model picker of its own. */
const HARNESSES: HarnessId[] = ["claude", "opencode"];

/** The repository the last session started in, offered first next time. */
const LAST_REPO_KEY = "openinspect.lastRepo";

/** What the last session started with, as `{ harness, model, effort }`. */
const LAST_AGENT_KEY = "openinspect.lastAgent";

/** Recent sessions read to find the repositories someone worked in lately. */
const RECENT_SESSIONS_READ = 30;

/** How long the greeting and composer take to fade in. */
const APPEAR_DURATION_MS = 350;

/**
 * What was typed before the sheet was closed without starting, so reopening it picks up there.
 * Kept for the life of the app, not on the device.
 */
let draftPrompt = "";

function keepDraft(text: string) {
  draftPrompt = text;
}

type Picker = "repo" | "agent" | "runsOn";

function readLastAgent(saved: string | null): {
  harness?: HarnessId;
  model?: string | null;
  effort?: string | null;
} {
  if (!saved) return {};
  try {
    const parsed = JSON.parse(saved) as { harness?: unknown; model?: unknown; effort?: unknown };
    return {
      harness: HARNESSES.find((value) => value === parsed.harness),
      model: typeof parsed.model === "string" ? parsed.model : null,
      effort: typeof parsed.effort === "string" ? parsed.effort : null,
    };
  } catch {
    return {};
  }
}

/**
 * A button in the composer's lower row that opens one of its choices: an icon, an optional
 * label and a small chevron.
 */
function ComposerChip({
  icon,
  label,
  accessibilityLabel,
  emphasis,
  disabled,
  onPress,
}: {
  icon: IconName;
  label?: string;
  accessibilityLabel: string;
  /** Drawn in the accent color: a choice still to make. */
  emphasis?: boolean;
  disabled?: boolean;
  onPress(): void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const tint = emphasis ? colors.accent : colors.textMuted;
  return (
    <Pressable
      onPress={() => {
        haptics.select();
        onPress();
      }}
      disabled={disabled}
      hitSlop={4}
      style={({ pressed }) => [
        styles.chip,
        label ? styles.chipWithLabel : null,
        pressed && { backgroundColor: colors.surfacePressed },
        disabled && { opacity: 0.4 },
      ]}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
    >
      <Icon name={icon} size={16} color={tint} />
      {label ? (
        <Text style={[styles.chipLabel, { color: tint }]} numberOfLines={1}>
          {label}
        </Text>
      ) : null}
      <Icon name="chevronDown" size={11} color={tint} strokeWidth={2.2} />
    </Pressable>
  );
}

export default function NewSessionScreen() {
  const colors = useColors();
  const styles = useStyles();
  const { api } = useApi();
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight();
  const promptRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [appear] = useState(() => new Animated.Value(0));
  const [repos, setRepos] = useState<InstallationRepository[] | null>(null);
  const [recent, setRecent] = useState<RepoRef[]>([]);
  const { suggestions, toggle: toggleSuggestion, error: suggestionError } = useRepoSuggestions(api);
  const [models, setModels] = useState<string[]>([]);
  // The default model and each model's efforts; empty until loaded (or from an older control plane).
  const [catalog, setCatalog] = useState<Pick<ModelPreferences, "defaultModel" | "modelReasoning">>(
    {}
  );
  // Agents the deployment has turned on; null until loaded (or from an older control plane).
  const [enabledHarnesses, setEnabledHarnesses] = useState<HarnessId[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // The repository picked here or remembered; until there is one, the first offered stands in.
  const [chosenRepo, setRepo] = useState<InstallationRepository | null>(null);
  const [selectedHarness, setHarness] = useState<HarnessId>("claude");
  const offeredHarnesses = useMemo(
    () => HARNESSES.filter((value) => !enabledHarnesses || enabledHarnesses.includes(value)),
    [enabledHarnesses]
  );
  // A choice the deployment turned off falls back to the first agent still on.
  const harness: HarnessId | undefined = offeredHarnesses.includes(selectedHarness)
    ? selectedHarness
    : offeredHarnesses[0];
  const [chosenModel, setModel] = useState<string | null>(null);
  // A model the chosen harness can't run falls back to its default.
  const model = chosenModel && harness && harnessRuns(harness, chosenModel) ? chosenModel : null;
  // The effort picked for that model; null leaves it at the model's default.
  const [chosenEffort, setEffort] = useState<string | null>(null);
  const reasoning =
    harness && catalog.modelReasoning?.[harness]?.[model ?? catalog.defaultModel ?? ""];
  const effort = resolveEffort(reasoning, chosenEffort);
  // Sent only when it was picked and the model offers it.
  const effortOverride = effort && effort === chosenEffort ? effort : undefined;
  const [backend, setBackend] = useSandboxBackendChoice();
  const macOffline = useMacOnline(api) === false;
  const waitingForMac = backend === "local" && macOffline;
  const [prompt, setPromptState] = useState(draftPrompt);
  const attachments = useImageAttachments();
  const [picker, setPicker] = useState<Picker | null>(null);
  // Whether the keyboard was up when a sheet opened, so it comes back when the sheet has gone.
  const refocus = useRef(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setPrompt = (text: string) => {
    keepDraft(text);
    setPromptState(text);
  };

  useEffect(() => {
    Animated.timing(appear, {
      toValue: 1,
      duration: APPEAR_DURATION_MS,
      useNativeDriver: true,
    }).start();
  }, [appear]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      api.listRepos(),
      api.getModelPreferences().catch((): ModelPreferences => ({ enabledModels: [] })),
      SecureStore.getItemAsync(LAST_REPO_KEY).catch(() => null),
      SecureStore.getItemAsync(LAST_AGENT_KEY).catch(() => null),
      api
        .listSessions({ limit: RECENT_SESSIONS_READ })
        .then((list) => recentRepos(list.sessions))
        .catch(() => []),
    ])
      .then(([repoList, preferences, lastRepo, lastAgent, recentList]) => {
        if (cancelled) return;
        const available = repoList.repos.filter((item) => !item.archived);
        setRepos(available);
        setRecent(recentList);
        setModels(preferences.enabledModels);
        setCatalog(preferences);
        if (Array.isArray(preferences.enabledHarnesses)) {
          setEnabledHarnesses(preferences.enabledHarnesses);
        }
        const remembered = available.find((item) => item.fullName === lastRepo);
        // A choice made while this loaded wins over the remembered one.
        if (remembered) setRepo((current) => current ?? remembered);
        const agent = readLastAgent(lastAgent);
        if (agent.harness) setHarness(agent.harness);
        const modelGone = agent.model && !preferences.enabledModels.includes(agent.model);
        if (agent.model && !modelGone) setModel(agent.model);
        // An effort belongs to the model it was picked for.
        if (agent.effort && !modelGone) setEffort(agent.effort);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setLoadError(cause instanceof Error ? cause.message : "Could not load repositories");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  const offered = useMemo(
    () => offeredRepos(repos ?? [], suggestions ?? [], recent),
    [repos, suggestions, recent]
  );
  // Without a remembered repository, start in the first one offered.
  const repo = chosenRepo ?? (repos && suggestions ? (offered.repos[0] ?? null) : null);

  const harnessModels = useMemo(
    () => (harness ? models.filter((id) => harnessRuns(harness, id)) : []),
    [models, harness]
  );

  const openPicker = (which: Picker) => {
    refocus.current = Boolean(promptRef.current?.isFocused());
    Keyboard.dismiss();
    setPicker(which);
  };

  const closePicker = () => setPicker(null);

  const chooseRepo = (item: InstallationRepository) => {
    setRepo(item);
    closePicker();
  };

  /** The sheet stays open for a model with efforts, to set one; otherwise the choice is made. */
  const chooseModel = (next: string | null) => {
    if (next !== model) setEffort(null);
    setModel(next);
    const efforts =
      harness && catalog.modelReasoning?.[harness]?.[next ?? catalog.defaultModel ?? ""]?.efforts;
    if (!efforts || efforts.length < 2) closePicker();
  };

  const hasTask = prompt.trim().length > 0 || attachments.images.length > 0;
  const ready = Boolean(repo && hasTask && !waitingForMac && harness && !creating);

  const create = async () => {
    if (!repo || !hasTask || waitingForMac || !harness || creating) return;
    setCreating(true);
    setError(null);
    try {
      const { sessionId } = await api.createSession(
        {
          repoOwner: repo.owner,
          repoName: repo.name,
          harness,
          model: model ?? undefined,
          reasoningEffort: effortOverride,
          sandboxBackend: backend,
        },
        prompt.trim() || ATTACHMENT_ONLY_MESSAGE,
        attachments.images
      );
      // Only conveniences for next time.
      SecureStore.setItemAsync(LAST_REPO_KEY, repo.fullName).catch(() => {});
      SecureStore.setItemAsync(
        LAST_AGENT_KEY,
        JSON.stringify({ harness, model, effort: effortOverride })
      ).catch(() => {});
      keepDraft("");
      haptics.success();
      router.dismiss();
      router.push({ pathname: "/sessions/[id]", params: { id: sessionId } });
    } catch (cause) {
      haptics.error();
      setError(createSessionErrorMessage(cause, backend));
      setCreating(false);
    }
  };

  const agentName = harness ? HARNESS_LABELS[harness] : "the agent";
  const modelLabel = model ? modelDisplayName(model) : "Default model";
  const runsOnLabel = backend === "local" ? "your Mac" : "the cloud";
  // Quick picks above the composer: what's offered, unless that's only the repository chosen.
  const quickPicks =
    offered.repos.length > 1 || (offered.repos[0] && offered.repos[0].id !== repo?.id)
      ? offered.repos
      : [];

  let hint: string;
  if (waitingForMac) hint = "Your Mac is offline. Open the desktop app on it, or run in the cloud.";
  else if (!harness)
    hint = "No agent available here is turned on. Turn one on in Settings › Models on the web.";
  else if (!repo) hint = "Choose a repository for the agent to work in.";
  else
    hint = `${agentName} works in ${repo.fullName} on ${repo.defaultBranch}, in ${runsOnLabel}${effort ? `, at ${effortLabel(effort)} effort` : ""}.`;

  return (
    <View style={[styles.screen, { paddingBottom: keyboardHeight }]}>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: keyboardHeight ? spacing.md : Math.max(insets.bottom, spacing.lg) },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
      >
        {loadError ? <ErrorBanner message={loadError} style={{ margin: 0 }} /> : null}

        <Animated.View style={[styles.greeting, { opacity: appear }]}>
          <Icon name="sparkles" size={22} color={colors.textMuted} />
          <Text style={styles.greetingText} accessibilityRole="header">
            {greeting(new Date())}
          </Text>
        </Animated.View>

        {quickPicks.length ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            style={styles.quickPicks}
            contentContainerStyle={styles.quickPicksContent}
            accessibilityLabel={
              offered.source === "recent" ? "Recent repositories" : "Suggested repositories"
            }
          >
            {quickPicks.map((item) => {
              const on = item.id === repo?.id;
              return (
                <Pressable
                  key={item.id}
                  onPress={() => {
                    haptics.select();
                    setRepo(item);
                  }}
                  style={({ pressed }) => [
                    styles.quickPick,
                    on && styles.quickPickOn,
                    pressed && !on && { backgroundColor: colors.surfacePressed },
                  ]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={item.fullName}
                >
                  <Icon name="repo" size={13} color={on ? colors.accent : colors.textMuted} />
                  <Text
                    style={[styles.quickPickText, on && { color: colors.accent }]}
                    numberOfLines={1}
                  >
                    {item.name}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        <Animated.View style={[styles.composer, { opacity: appear }]}>
          <AttachmentStrip
            images={attachments.images}
            error={attachments.error}
            onRemove={attachments.remove}
            disabled={creating}
            style={styles.attachments}
          />
          <TextInput
            ref={promptRef}
            value={prompt}
            onChangeText={setPrompt}
            placeholder={`What should ${harness === "claude" ? "Claude" : agentName} work on?`}
            placeholderTextColor={colors.textFaint}
            multiline
            autoFocus
            editable={!creating}
            style={styles.prompt}
            accessibilityLabel="What the agent should do"
          />
          <View style={styles.composerRow}>
            <Pressable
              onPress={() => void attachments.pick()}
              disabled={creating}
              hitSlop={6}
              style={({ pressed }) => [
                styles.chip,
                pressed && { backgroundColor: colors.surfacePressed },
                creating && { opacity: 0.4 },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Attach images"
            >
              <Icon name="image" size={17} color={colors.textMuted} />
            </Pressable>
            <View style={styles.chips}>
              <ComposerChip
                icon="repo"
                label={repo ? repo.name : "Repository"}
                emphasis={!repo}
                accessibilityLabel={repo ? `Repository: ${repo.fullName}` : "Choose a repository"}
                onPress={() => openPicker("repo")}
              />
              <ComposerChip
                icon="cpu"
                label={model ? modelDisplayName(model).replace(/^Claude /, "") : undefined}
                accessibilityLabel={`Agent: ${agentName}, ${modelLabel}${effort ? `, ${effortLabel(effort)} effort` : ""}`}
                disabled={!harness}
                onPress={() => openPicker("agent")}
              />
              <ComposerChip
                icon={backend === "local" ? "laptop" : "cloud"}
                emphasis={waitingForMac}
                accessibilityLabel={`Runs on ${backend === "local" ? "this Mac" : "the cloud"}`}
                onPress={() => openPicker("runsOn")}
              />
            </View>
            <Pressable
              onPress={() => void create()}
              disabled={!ready}
              hitSlop={6}
              style={[
                styles.send,
                { backgroundColor: ready ? colors.accent : colors.surfaceRaised },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Start session"
              accessibilityState={{ disabled: !ready, busy: creating }}
            >
              {creating ? (
                <InlineSpinner color={colors.accentText} />
              ) : (
                <Icon
                  name="arrowUp"
                  size={18}
                  color={ready ? colors.accentText : colors.textFaint}
                  strokeWidth={2.4}
                />
              )}
            </Pressable>
          </View>
        </Animated.View>

        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Text style={styles.hint}>{hint}</Text>
      </ScrollView>

      <PickerSheet
        open={picker === "repo"}
        title="Repository"
        onClose={closePicker}
        onClosed={() => {
          if (refocus.current) promptRef.current?.focus();
        }}
        footer={
          <SheetNote>
            {suggestionError ??
              "Star repositories to suggest them here and above the composer, on every device."}
          </SheetNote>
        }
      >
        <RepoList
          repos={repos}
          suggestions={suggestions}
          recent={recent}
          selected={repo}
          onSelect={chooseRepo}
          onToggleSuggestion={toggleSuggestion}
        />
      </PickerSheet>

      <PickerSheet
        open={picker === "agent"}
        title="Agent"
        onClose={closePicker}
        onClosed={() => {
          if (refocus.current) promptRef.current?.focus();
        }}
        footer={
          <EffortPicker config={reasoning || undefined} value={effort} onChange={setEffort} />
        }
      >
        <ScrollView>
          {harness && offeredHarnesses.length > 1 ? (
            <Segmented<HarnessId>
              value={harness}
              onChange={setHarness}
              options={offeredHarnesses.map((value) => ({ value, label: HARNESS_LABELS[value] }))}
              style={styles.sheetSegmented}
            />
          ) : null}
          <SheetSection title="Model" />
          <PickerRow
            label="Default"
            detail={
              catalog.defaultModel && harness && harnessRuns(harness, catalog.defaultModel)
                ? modelDisplayName(catalog.defaultModel)
                : `${agentName}'s usual model`
            }
            icon="cpu"
            selected={model === null}
            onPress={() => chooseModel(null)}
          />
          {harnessModels.map((id) => (
            <PickerRow
              key={id}
              label={modelDisplayName(id)}
              icon="cpu"
              selected={model === id}
              onPress={() => chooseModel(id)}
            />
          ))}
        </ScrollView>
      </PickerSheet>

      <PickerSheet
        open={picker === "runsOn"}
        title="Runs on"
        onClose={closePicker}
        onClosed={() => {
          if (refocus.current) promptRef.current?.focus();
        }}
      >
        <PickerRow
          label="Cloud"
          detail="A fresh sandbox, with the repository checked out"
          icon="cloud"
          selected={backend === "cloud"}
          onPress={() => {
            setBackend("cloud");
            closePicker();
          }}
        />
        <PickerRow
          label="This Mac"
          detail={
            macOffline
              ? "Offline. Open the desktop app on your Mac to run here."
              : "Your Mac, through the desktop app"
          }
          icon="laptop"
          selected={backend === "local"}
          disabled={macOffline}
          onPress={() => {
            setBackend("local");
            closePicker();
          }}
        />
      </PickerSheet>
    </View>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    content: {
      flexGrow: 1,
      justifyContent: "flex-end",
      paddingHorizontal: spacing.md,
      paddingTop: spacing.lg,
      gap: spacing.md,
    },
    greeting: {
      alignItems: "center",
      gap: spacing.sm,
      paddingVertical: spacing.xl,
    },
    greetingText: { ...type.title, fontSize: 24, lineHeight: 30, color: colors.text },
    quickPicks: { flexGrow: 0, marginHorizontal: -spacing.md },
    quickPicksContent: { paddingHorizontal: spacing.md, gap: spacing.sm },
    quickPick: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      height: 32,
      paddingHorizontal: spacing.md,
      borderRadius: radius.pill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderStrong,
      backgroundColor: colors.surface,
    },
    quickPickOn: { borderColor: colors.accent, backgroundColor: colors.accentTint },
    quickPickText: { ...type.footnote, color: colors.textMuted, fontWeight: "500", maxWidth: 180 },
    composer: {
      backgroundColor: colors.surface,
      borderRadius: radius.xl,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderStrong,
      paddingTop: spacing.sm,
      paddingBottom: spacing.sm,
      paddingHorizontal: spacing.sm,
      gap: spacing.xs,
    },
    attachments: { paddingHorizontal: spacing.xs },
    sheetSegmented: { marginHorizontal: spacing.lg, marginVertical: spacing.xs },
    prompt: {
      ...type.body,
      fontSize: 17,
      lineHeight: 24,
      minHeight: 72,
      maxHeight: 220,
      color: colors.text,
      paddingHorizontal: spacing.sm,
      paddingTop: spacing.sm,
      textAlignVertical: "top",
    },
    composerRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
    chips: { flex: 1, flexDirection: "row", alignItems: "center", gap: 2, overflow: "hidden" },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      height: 34,
      minWidth: 34,
      justifyContent: "center",
      paddingHorizontal: spacing.sm,
      borderRadius: radius.pill,
    },
    chipWithLabel: { flexShrink: 1 },
    chipLabel: { ...type.subhead, flexShrink: 1 },
    send: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
    },
    error: { ...type.subhead, color: colors.diffRemoveText, paddingHorizontal: spacing.sm },
    hint: { ...type.footnote, color: colors.textMuted, paddingHorizontal: spacing.sm },
  })
);
