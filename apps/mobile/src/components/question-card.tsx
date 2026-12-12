import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { Icon } from "@/components/icons";
import { Button } from "@/components/ui";
import {
  formatAskUserAnswer,
  isAskUserAnswered,
  pickAskUserOption,
  typeAskUserAnswer,
  type AskUserAnswer,
  type AskUserQuestion,
} from "@/lib/ask-user";
import { haptics } from "@/lib/haptics";
import { radius, spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

const NO_ANSWER: AskUserAnswer = { selected: [], other: "" };

/**
 * The agent's questions, answered with a tap or typed text. A lone single-choice question sends on
 * the tap; otherwise the user picks for each question and sends them together.
 */
export function QuestionCard({
  questions,
  answeredLater,
  onAnswer,
}: {
  questions: AskUserQuestion[];
  /** A message was sent after the question was asked, which answered it. */
  answeredLater: boolean;
  /** Sends the answer, resolving to an error to show or `null`; absent when nothing can be sent. */
  onAnswer: ((text: string) => Promise<string | null>) | null;
}) {
  const colors = useColors();
  const styles = useStyles();
  const [answers, setAnswers] = useState<AskUserAnswer[]>(() => questions.map(() => NO_ANSWER));
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const answered = sent || answeredLater;
  const interactive = !answered && onAnswer !== null && !sending;
  const oneClick = questions.length === 1 && !questions[0].multiSelect;
  const complete = answers.every(isAskUserAnswered);

  const send = async (nextAnswers: AskUserAnswer[]) => {
    if (!onAnswer || !nextAnswers.every(isAskUserAnswered)) return;
    setSending(true);
    setError(null);
    const failure = await onAnswer(formatAskUserAnswer(questions, nextAnswers));
    setSending(false);
    if (failure) setError(failure);
    else setSent(true);
  };

  const update = (index: number, change: (answer: AskUserAnswer) => AskUserAnswer) => {
    const next = answers.map((current, i) => (i === index ? change(current) : current));
    setAnswers(next);
    return next;
  };

  const status = answered ? "Answered" : onAnswer ? "Waiting for your answer" : "Question";

  return (
    <View style={styles.card} accessibilityLabel="Question from the agent">
      <View style={styles.header}>
        <Text style={styles.title}>
          {questions.length === 1 ? "The agent has a question" : "The agent has questions"}
        </Text>
        <View style={styles.status}>
          {answered ? (
            <Icon name="check" size={13} color={colors.success} strokeWidth={2.2} />
          ) : null}
          <Text style={[styles.statusText, answered && { color: colors.success }]}>{status}</Text>
        </View>
      </View>

      {questions.map((question, index) => {
        const current = answers[index] ?? NO_ANSWER;
        return (
          <View key={index} style={styles.question}>
            <Text style={styles.questionText} selectable>
              {question.question}
            </Text>
            {question.multiSelect ? <Text style={styles.hint}>Choose any that apply.</Text> : null}
            {question.options.map((option) => {
              const picked = current.selected.includes(option.label);
              return (
                <Pressable
                  key={option.label}
                  disabled={!interactive}
                  onPress={() => {
                    haptics.select();
                    if (oneClick) {
                      void send(update(index, () => ({ selected: [option.label], other: "" })));
                    } else {
                      update(index, (answer) => pickAskUserOption(question, answer, option.label));
                    }
                  }}
                  style={({ pressed }) => [
                    styles.option,
                    picked && styles.optionPicked,
                    pressed && styles.optionPressed,
                    !interactive && !picked && styles.optionMuted,
                  ]}
                  accessibilityRole="button"
                  accessibilityState={{
                    disabled: !interactive,
                    ...(oneClick ? {} : { selected: picked }),
                  }}
                >
                  <Text style={styles.optionLabel}>{option.label}</Text>
                  {option.description ? (
                    <Text style={styles.optionDescription}>{option.description}</Text>
                  ) : null}
                </Pressable>
              );
            })}
            {interactive ? (
              <TextInput
                value={current.other}
                onChangeText={(text) =>
                  update(index, (answer) => typeAskUserAnswer(question, answer, text))
                }
                placeholder="Or type your own answer"
                placeholderTextColor={colors.textFaint}
                style={styles.other}
                accessibilityLabel="Your own answer"
                returnKeyType="send"
                onSubmitEditing={() => {
                  if (complete) void send(answers);
                }}
              />
            ) : null}
          </View>
        );
      })}

      {interactive && (!oneClick || answers[0]?.other.trim()) ? (
        <Button
          title={oneClick ? "Send" : "Send answers"}
          onPress={() => void send(answers)}
          disabled={!complete}
        />
      ) : null}
      {sending ? <Text style={styles.hint}>Sending…</Text> : null}
      {error ? (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    card: {
      gap: spacing.md,
      padding: spacing.md,
      borderRadius: radius.lg,
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    header: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
    title: { ...type.label, flex: 1, color: colors.text },
    status: { flexDirection: "row", alignItems: "center", gap: spacing.xxs },
    statusText: { ...type.caption, color: colors.textMuted },
    question: { gap: spacing.sm },
    questionText: { ...type.subhead, color: colors.text, fontWeight: "500" },
    hint: { ...type.caption, color: colors.textMuted },
    option: {
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm + 2,
      borderRadius: radius.md,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderStrong,
      gap: spacing.xxs,
    },
    optionPicked: { borderColor: colors.accent, backgroundColor: colors.accentTint },
    optionPressed: { backgroundColor: colors.surfacePressed },
    optionMuted: { opacity: 0.5 },
    optionLabel: { ...type.subhead, color: colors.text, fontWeight: "600" },
    optionDescription: { ...type.caption, color: colors.textMuted },
    other: {
      ...type.subhead,
      color: colors.text,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderRadius: radius.md,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      backgroundColor: colors.background,
    },
    error: { ...type.caption, color: colors.diffRemoveText },
  })
);
