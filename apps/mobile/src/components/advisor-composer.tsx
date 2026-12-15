import { useState } from "react";
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { Icon } from "@/components/icons";
import { InlineSpinner } from "@/components/ui";
import { ADVISOR_QUESTION_MAX_LENGTH } from "@/lib/budget-advisor";
import { haptics } from "@/lib/haptics";
import { spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

/**
 * Where the owner types a question for the advisor. `onSend` resolves true once the question was
 * taken, which clears the field; false keeps it for another try.
 */
export function AdvisorComposer({
  placeholder,
  disabled,
  sending,
  onSend,
}: {
  placeholder: string;
  /** While an answer is coming, or the advisor is not set up. */
  disabled?: boolean;
  sending?: boolean;
  onSend(question: string): Promise<boolean>;
}) {
  const colors = useColors();
  const styles = useStyles();
  const [draft, setDraft] = useState("");
  const question = draft.trim();
  const canSend = question.length > 0 && !disabled && !sending;

  const send = async () => {
    if (!canSend) return;
    haptics.tap();
    if (await onSend(question)) setDraft("");
  };

  return (
    <View style={[styles.composer, disabled && { opacity: 0.6 }]}>
      <TextInput
        value={draft}
        onChangeText={setDraft}
        placeholder={placeholder}
        placeholderTextColor={colors.textFaint}
        style={styles.input}
        multiline
        maxLength={ADVISOR_QUESTION_MAX_LENGTH}
        editable={!sending}
        accessibilityLabel="Question for the advisor"
      />
      <Pressable
        onPress={() => void send()}
        disabled={!canSend}
        style={({ pressed }) => [
          styles.send,
          !canSend && styles.sendDisabled,
          pressed && { opacity: 0.85 },
        ]}
        accessibilityRole="button"
        accessibilityLabel="Ask"
        accessibilityState={{ disabled: !canSend, busy: sending }}
      >
        {sending ? (
          <InlineSpinner color={colors.accentText} />
        ) : (
          <Icon
            name="arrowUp"
            size={18}
            strokeWidth={2.6}
            color={canSend ? colors.accentText : colors.textFaint}
          />
        )}
      </Pressable>
    </View>
  );
}

/** A question to ask with one tap: a follow-up, or a way to start. Long ones wrap. */
export function SuggestedQuestion({
  question,
  disabled,
  onPress,
}: {
  question: string;
  disabled?: boolean;
  onPress(): void;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Pressable
      onPress={() => {
        haptics.select();
        onPress();
      }}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityHint="Asks the advisor this"
      accessibilityState={{ disabled }}
      style={({ pressed }) => [
        styles.suggestion,
        pressed && { backgroundColor: colors.surfacePressed },
        disabled && { opacity: 0.4 },
      ]}
    >
      <Text style={styles.suggestionText}>{question}</Text>
    </Pressable>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    suggestion: {
      alignSelf: "flex-start",
      maxWidth: "100%",
      paddingHorizontal: 14,
      paddingVertical: spacing.sm,
      borderRadius: 18,
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderStrong,
    },
    suggestionText: { ...type.subhead, color: colors.text },
    composer: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: spacing.sm,
      marginHorizontal: spacing.md,
      paddingLeft: spacing.md,
      paddingRight: 6,
      paddingVertical: 6,
      borderRadius: 24,
      backgroundColor: colors.surfaceRaised,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderStrong,
    },
    input: {
      ...type.body,
      flex: 1,
      minHeight: 36,
      maxHeight: 140,
      color: colors.text,
      paddingTop: Platform.OS === "ios" ? 8 : 6,
      paddingBottom: Platform.OS === "ios" ? 8 : 6,
      textAlignVertical: "center",
    },
    send: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: colors.accent,
      alignItems: "center",
      justifyContent: "center",
    },
    sendDisabled: { backgroundColor: colors.surfacePressed },
  })
);
