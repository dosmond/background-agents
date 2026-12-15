import { useLocalSearchParams, useNavigation } from "expo-router";
import { useLayoutEffect, useRef, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AdvisorComposer, SuggestedQuestion } from "@/components/advisor-composer";
import { AdvisorBlockView } from "@/components/budget-blocks";
import { Icon } from "@/components/icons";
import { Markdown } from "@/components/markdown";
import { Chip, EmptyState, ErrorBanner, InlineSpinner, Pill, SkeletonRows } from "@/components/ui";
import { useApi } from "@/lib/auth";
import { localIsoDate } from "@/lib/budget";
import {
  answerParts,
  hasOpenTurn,
  isOpenTurn,
  offeredFollowUps,
  shownQuestion,
  stepsSummary,
  turnErrorMessage,
} from "@/lib/budget-advisor";
import type { AdvisorTurn } from "@/lib/budget-types";
import { useAdvisorChat } from "@/lib/hooks";
import { useKeyboardHeight } from "@/lib/keyboard";
import { radius, spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

/** How the advisor got to its answer: one line, opening to each step. */
function Steps({ steps }: { steps: AdvisorTurn["steps"] }) {
  const colors = useColors();
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const summary = stepsSummary(steps);
  if (!summary) return null;
  return (
    <View>
      <Pressable
        onPress={() => setOpen((value) => !value)}
        style={styles.stepsToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityHint={open ? "Hides the steps" : "Shows each step"}
        hitSlop={6}
      >
        <Icon name={open ? "chevronDown" : "chevronRight"} size={14} color={colors.textMuted} />
        <Text style={styles.stepsText}>{summary}</Text>
      </Pressable>
      {open ? (
        <View style={styles.stepsList}>
          {steps.map((step, index) => (
            <Text key={index} style={styles.step}>
              {step.summary}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function Answer({ turn }: { turn: AdvisorTurn }) {
  const colors = useColors();
  const styles = useStyles();
  if (isOpenTurn(turn)) {
    return (
      <View style={styles.working} accessibilityLiveRegion="polite">
        <InlineSpinner />
        <Text style={styles.workingText}>
          {stepsSummary(turn.steps) ?? (turn.status === "pending" ? "Starting…" : "Thinking…")}
        </Text>
      </View>
    );
  }
  if (turn.status === "failed") {
    return (
      <View style={styles.failed} accessibilityRole="alert">
        <Icon name="error" size={17} color={colors.danger} />
        <Text style={styles.failedText}>{turnErrorMessage(turn.errorCode)}</Text>
      </View>
    );
  }
  return (
    <View style={styles.answer}>
      <Steps steps={turn.steps} />
      {answerParts(turn.answer ?? "", turn.blocks).map((part, index) =>
        part.kind === "markdown" ? (
          <Markdown key={index} text={part.text} />
        ) : (
          <AdvisorBlockView key={`block-${part.number}`} block={part.block} />
        )
      )}
    </View>
  );
}

/** One chat or weekly brief with the advisor: its questions and answers, and a follow-up. */
export default function AdvisorChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const navigation = useNavigation();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight();
  const { api } = useApi();
  const { data, error, loading, refresh, wake } = useAdvisorChat(id);
  const [sending, setSending] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);

  const chat = data?.chat;
  const turns = data?.turns ?? [];
  const answering = hasOpenTurn(turns);
  const followUps = offeredFollowUps(turns);

  useLayoutEffect(() => {
    if (!chat) return;
    navigation.setOptions({ title: chat.kind === "brief" ? "Weekly brief" : "Advisor" });
  }, [navigation, chat]);

  const ask = async (question: string): Promise<boolean> => {
    setSending(true);
    setAskError(null);
    try {
      await api.askAdvisor(id, question, localIsoDate(new Date()));
      wake();
      return true;
    } catch (cause) {
      setAskError(cause instanceof Error ? cause.message : "Could not ask the advisor");
      return false;
    } finally {
      setSending(false);
    }
  };

  if (loading && !data) return <SkeletonRows count={4} />;
  if (!chat) {
    return (
      <EmptyState
        icon="error"
        title="This chat could not load"
        detail={error ?? undefined}
        action={<Chip label="Try again" onPress={() => void refresh()} />}
      />
    );
  }

  return (
    <View style={[styles.screen, { paddingBottom: keyboardHeight }]}>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.content}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => {
          // A brief opens at its top; a chat follows its newest answer.
          if (chat.kind === "chat" || turns.length > 1) {
            scrollRef.current?.scrollToEnd({ animated: false });
          }
        }}
      >
        {error ? <ErrorBanner message={error} onRetry={refresh} style={styles.inline} /> : null}
        {/* A chat's title is its first question, shown below; a brief's names its week. */}
        {chat.kind === "brief" ? (
          <View style={styles.header}>
            <View style={styles.headerMeta}>
              <Pill tone="info">Brief</Pill>
            </View>
            <Text style={styles.title} accessibilityRole="header">
              {chat.title}
            </Text>
          </View>
        ) : null}
        {turns.map((turn, index) => {
          const question = shownQuestion(chat, index, turn);
          return (
            <View key={turn.id} style={styles.turn}>
              {question ? (
                <View style={styles.question}>
                  <Text style={styles.questionText}>{question}</Text>
                </View>
              ) : null}
              <Answer turn={turn} />
            </View>
          );
        })}
        {followUps.length > 0 ? (
          <View style={styles.followUps}>
            {followUps.map((question) => (
              <SuggestedQuestion
                key={question}
                question={question}
                disabled={sending || answering}
                onPress={() => void ask(question)}
              />
            ))}
          </View>
        ) : null}
      </ScrollView>
      <View
        style={[
          styles.composerArea,
          { paddingBottom: keyboardHeight > 0 ? spacing.sm : Math.max(insets.bottom, spacing.md) },
        ]}
      >
        {askError ? (
          <ErrorBanner
            message={askError}
            onDismiss={() => setAskError(null)}
            style={styles.inline}
          />
        ) : null}
        <AdvisorComposer
          placeholder={answering ? "Answering…" : "Ask a follow-up…"}
          disabled={answering}
          sending={sending}
          onSend={ask}
        />
      </View>
    </View>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    screen: { flex: 1 },
    content: { padding: spacing.lg, gap: spacing.xl, paddingBottom: spacing.xl },
    inline: { margin: 0 },
    header: { gap: spacing.xs },
    headerMeta: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
    title: { ...type.title, color: colors.text },
    turn: { gap: spacing.md },
    question: {
      alignSelf: "flex-end",
      maxWidth: "85%",
      paddingHorizontal: spacing.md,
      paddingVertical: 10,
      borderRadius: radius.xl,
      borderBottomRightRadius: radius.sm,
      backgroundColor: colors.surfaceRaised,
    },
    questionText: { ...type.body, color: colors.text },
    answer: { gap: spacing.md },
    stepsToggle: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start" },
    stepsText: { ...type.footnote, color: colors.textMuted },
    stepsList: {
      marginTop: spacing.sm,
      marginLeft: 7,
      paddingLeft: spacing.md,
      borderLeftWidth: 1,
      borderLeftColor: colors.border,
      gap: 6,
    },
    step: { ...type.footnote, color: colors.textMuted },
    working: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
    workingText: { ...type.footnote, color: colors.textMuted },
    failed: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: spacing.sm,
      padding: spacing.md,
      borderRadius: radius.md,
      backgroundColor: colors.dangerTint,
    },
    failedText: { ...type.subhead, flex: 1, color: colors.text },
    followUps: { gap: spacing.sm },
    composerArea: { paddingTop: spacing.sm, gap: spacing.sm, backgroundColor: colors.background },
  })
);
