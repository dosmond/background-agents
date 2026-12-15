import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { LedgerTransactionRow } from "@/components/budget-blocks";
import { Icon } from "@/components/icons";
import { RuleSuggestions } from "@/components/rule-suggestions";
import { EmptyState, ErrorBanner, SectionHeader, SkeletonRows } from "@/components/ui";
import { formatWholeCents, transactionSections } from "@/lib/budget";
import type { BudgetRuleSuggestion } from "@/lib/budget-types";
import { useApi } from "@/lib/auth";
import { useBudgetTransactions, useRuleSuggestions } from "@/lib/hooks";
import { radius, spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

/** How long typing must pause before the list searches again. */
const SEARCH_DEBOUNCE_MS = 300;

/** Every transaction, newest first, searchable and a page at a time. */
export function BudgetTransactions({ today }: { today: string }) {
  const colors = useColors();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text]);
  const { data, error, loading, refreshing, loadingMore, refresh, loadMore } =
    useBudgetTransactions(query);
  const sections = useMemo(() => transactionSections(data?.items ?? [], today), [data, today]);
  const { api } = useApi();
  const suggestions = useRuleSuggestions();
  // A rule recategorises the merchant's transactions, so both lists load again after one.
  const answerSuggestion = async (suggestion: BudgetRuleSuggestion, accept: boolean) => {
    await (accept ? api.acceptRuleSuggestion : api.dismissRuleSuggestion)(suggestion.id);
    await Promise.all([suggestions.refresh(), accept ? refresh() : undefined]);
  };

  return (
    <View style={styles.screen}>
      <View style={styles.search}>
        <Icon name="search" size={17} color={colors.textMuted} />
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="Search merchants"
          placeholderTextColor={colors.textFaint}
          style={styles.searchInput}
          autoCorrect={false}
          returnKeyType="search"
          clearButtonMode="while-editing"
          accessibilityLabel="Search transactions"
        />
      </View>
      {error ? <ErrorBanner message={error} onRetry={refresh} /> : null}
      {data?.summary ? (
        <Text style={styles.summary}>
          {data.summary.count.toLocaleString("en-US")}{" "}
          {data.summary.count === 1 ? "transaction" : "transactions"} ·{" "}
          {formatWholeCents(data.summary.spentCents)} spent ·{" "}
          {formatWholeCents(data.summary.receivedCents)} in
        </Text>
      ) : null}
      {loading && !data ? (
        <SkeletonRows inset={spacing.lg} />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(item) => item.id}
          renderSectionHeader={({ section }) => <SectionHeader title={section.title} />}
          renderItem={({ item }) => (
            <View style={styles.row}>
              <LedgerTransactionRow transaction={item} />
            </View>
          )}
          stickySectionHeadersEnabled
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            query ? undefined : (
              <RuleSuggestions
                suggestions={suggestions.data?.suggestions ?? []}
                onAnswer={answerSuggestion}
              />
            )
          }
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void Promise.all([refresh(), suggestions.refresh()])}
            />
          }
          onEndReached={() => void loadMore()}
          onEndReachedThreshold={0.5}
          contentContainerStyle={{ paddingBottom: insets.bottom + spacing.xl }}
          ListEmptyComponent={
            <EmptyState
              icon="search"
              title={query ? "Nothing matches" : "No transactions yet"}
              detail={query ? `No transaction mentions “${query}”.` : undefined}
            />
          }
          ListFooterComponent={
            loadingMore ? (
              <ActivityIndicator style={styles.more} color={colors.textMuted} />
            ) : undefined
          }
        />
      )}
    </View>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    screen: { flex: 1 },
    search: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.sm,
      marginHorizontal: spacing.lg,
      marginTop: spacing.sm,
      paddingHorizontal: spacing.md,
      minHeight: 40,
      borderRadius: radius.md,
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    searchInput: { ...type.callout, flex: 1, color: colors.text, paddingVertical: 8 },
    summary: {
      ...type.footnote,
      color: colors.textMuted,
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.sm,
    },
    row: { paddingHorizontal: spacing.lg },
    more: { paddingVertical: spacing.lg },
  })
);
