import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { MerchantLogo } from "@/components/merchant-logo";
import { Button } from "@/components/ui";
import type { BudgetRuleSuggestion } from "@/lib/budget-types";
import { radius, spacing, type } from "@/lib/theme";
import { makeStyles } from "@/lib/theme-context";

/**
 * Rules Budget suggests, above the transactions: a merchant whose last few transactions all
 * went to one category, by the owner's hand or Claude's. Shows nothing when there are none.
 */
export function RuleSuggestions({
  suggestions,
  onAnswer,
}: {
  suggestions: BudgetRuleSuggestion[];
  /** Adds or dismisses the suggestion; rejects with a message when Budget refuses. */
  onAnswer(suggestion: BudgetRuleSuggestion, accept: boolean): Promise<void>;
}) {
  const styles = useStyles();
  const [busy, setBusy] = useState<{ id: string; accept: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (suggestions.length === 0) return null;

  async function answer(suggestion: BudgetRuleSuggestion, accept: boolean) {
    setBusy({ id: suggestion.id, accept });
    setError(null);
    try {
      await onAnswer(suggestion, accept);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Budget could not save that");
    } finally {
      setBusy(null);
    }
  }

  return (
    <View style={styles.section}>
      <Text style={styles.heading} accessibilityRole="header">
        Suggested rules
      </Text>
      {suggestions.map((suggestion) => (
        <View key={suggestion.id} style={styles.card}>
          <View style={styles.body}>
            <MerchantLogo name={suggestion.merchantName} logoUrl={suggestion.logoUrl} />
            <Text style={styles.text}>
              Always put <Text style={styles.strong}>{suggestion.merchantName}</Text> in{" "}
              <Text style={styles.strong}>{suggestion.categoryName}</Text>? You or Claude put its
              last {suggestion.transactionCount} there.
            </Text>
          </View>
          <View style={styles.actions}>
            <Button
              title="Dismiss"
              variant="secondary"
              disabled={busy !== null}
              loading={busy?.id === suggestion.id && !busy.accept}
              onPress={() => void answer(suggestion, false)}
              style={styles.action}
            />
            <Button
              title="Add rule"
              disabled={busy !== null}
              loading={busy?.id === suggestion.id && busy.accept}
              onPress={() => void answer(suggestion, true)}
              style={styles.action}
            />
          </View>
        </View>
      ))}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    section: { gap: spacing.sm, paddingHorizontal: spacing.lg, paddingTop: spacing.md },
    heading: { ...type.label, color: colors.text },
    card: {
      gap: spacing.md,
      padding: spacing.md,
      borderRadius: radius.lg,
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    body: { flexDirection: "row", alignItems: "center", gap: spacing.md },
    text: { ...type.footnote, flex: 1, color: colors.textMuted },
    strong: { color: colors.text, fontWeight: "600" },
    actions: { flexDirection: "row", gap: spacing.sm },
    action: { flex: 1 },
    error: { ...type.footnote, color: colors.danger },
  })
);
