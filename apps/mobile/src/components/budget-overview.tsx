import { useEffect } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ChartLegend, LedgerTransactionRow, RunningTotalChart } from "@/components/budget-blocks";
import { Icon } from "@/components/icons";
import { Button, EmptyState, ErrorBanner, SectionHeader, Skeleton } from "@/components/ui";
import {
  attentionItems,
  formatWholeCents,
  monthChart,
  monthHeadline,
  monthName,
} from "@/lib/budget";
import type { MonthOverviewResponse } from "@/lib/budget-types";
import { useBudgetOverview } from "@/lib/hooks";
import { radius, spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

/** The month so far against the last by the same day, what needs attention, and the latest spending. */
export function BudgetOverview({
  today,
  onMonth,
  onShowTransactions,
}: {
  today: string;
  /** Hears the month once it loads, for the advisor's suggested questions. */
  onMonth(month: MonthOverviewResponse): void;
  onShowTransactions(): void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { data, error, loading, refreshing, refresh } = useBudgetOverview(today);
  const month = data?.month;
  useEffect(() => {
    if (month) onMonth(month);
  }, [month, onMonth]);

  if (loading && !data) {
    return (
      <View style={styles.loading} accessibilityLabel="Loading" accessible>
        <Skeleton width="40%" height={12} />
        <Skeleton width="60%" height={34} />
        <Skeleton width="80%" height={12} />
        <Skeleton width="100%" height={140} style={{ borderRadius: radius.lg }} />
      </View>
    );
  }
  if (!data) {
    return (
      <EmptyState
        icon="wallet"
        title="Budget could not load"
        detail={error ?? undefined}
        action={<Button title="Try again" variant="secondary" onPress={() => void refresh()} />}
      />
    );
  }

  const headline = monthHeadline(data.month);
  const chart = monthChart(data.month);
  const attention = attentionItems(data.institutions, data.month);
  const toneColor =
    headline.tone === "ahead"
      ? colors.danger
      : headline.tone === "behind"
        ? colors.success
        : colors.textMuted;

  return (
    <ScrollView
      contentContainerStyle={{ paddingBottom: insets.bottom + spacing.xl }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
    >
      {error ? <ErrorBanner message={error} onRetry={refresh} /> : null}
      <View style={styles.headline}>
        <Text style={styles.headlineLabel}>{headline.label}</Text>
        <Text style={styles.headlineAmount} accessibilityRole="header">
          {formatWholeCents(headline.spentCents)}
        </Text>
        <Text style={[styles.headlineComparison, { color: toneColor }]}>{headline.comparison}</Text>
      </View>
      <View style={styles.chartCard}>
        <RunningTotalChart
          current={chart.current}
          previous={chart.previous}
          ticks={chart.ticks}
          days={chart.days}
          label={`${headline.label}: ${formatWholeCents(headline.spentCents)}. ${headline.comparison}.`}
        />
        <ChartLegend
          entries={[
            { label: monthName(data.month.month), color: colors.accent },
            { label: monthName(data.month.previousMonth), color: colors.textFaint },
          ]}
        />
      </View>
      <View style={styles.stats}>
        <View style={styles.stat}>
          <Text style={styles.statLabel}>Income</Text>
          <Text style={styles.statValue}>{formatWholeCents(headline.incomeCents)}</Text>
        </View>
        <View style={styles.stat}>
          <Text style={styles.statLabel}>{monthName(data.month.previousMonth)} by now</Text>
          <Text style={styles.statValue}>{formatWholeCents(data.month.previousSpentCents)}</Text>
        </View>
      </View>

      {attention.length > 0 ? (
        <>
          <SectionHeader title="Needs attention" count={attention.length} />
          {attention.map((item) => (
            <View key={item.key} style={styles.attention}>
              <Icon
                name="error"
                size={18}
                color={item.tone === "danger" ? colors.danger : colors.warning}
              />
              <View style={styles.attentionBody}>
                <Text style={styles.attentionTitle}>{item.title}</Text>
                <Text style={styles.attentionDetail}>{item.detail}</Text>
              </View>
            </View>
          ))}
        </>
      ) : null}

      <SectionHeader title="Latest" />
      <View style={styles.list}>
        {data.latest.length === 0 ? (
          <Text style={styles.none}>Nothing this month yet.</Text>
        ) : (
          data.latest.map((transaction) => (
            <LedgerTransactionRow key={transaction.id} transaction={transaction} />
          ))
        )}
        <Text
          style={styles.more}
          accessibilityRole="button"
          onPress={onShowTransactions}
          suppressHighlighting
        >
          All transactions
        </Text>
      </View>
    </ScrollView>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    loading: { padding: spacing.lg, gap: spacing.md },
    headline: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, gap: 2 },
    headlineLabel: { ...type.subhead, color: colors.textMuted },
    headlineAmount: {
      ...type.largeTitle,
      fontSize: 36,
      lineHeight: 42,
      color: colors.text,
      fontVariant: ["tabular-nums"],
    },
    headlineComparison: { ...type.subhead, fontWeight: "500" },
    chartCard: {
      marginHorizontal: spacing.lg,
      marginTop: spacing.lg,
      padding: spacing.md,
      gap: spacing.sm,
      borderRadius: radius.lg,
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    stats: {
      flexDirection: "row",
      gap: spacing.md,
      marginHorizontal: spacing.lg,
      marginTop: spacing.md,
    },
    stat: {
      flex: 1,
      padding: spacing.md,
      borderRadius: radius.lg,
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      gap: 2,
    },
    statLabel: { ...type.caption, color: colors.textMuted },
    statValue: { ...type.headline, color: colors.text, fontVariant: ["tabular-nums"] },
    attention: {
      flexDirection: "row",
      gap: spacing.md,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
    },
    attentionBody: { flex: 1, gap: 2 },
    attentionTitle: { ...type.callout, color: colors.text, fontWeight: "500" },
    attentionDetail: { ...type.footnote, color: colors.textMuted },
    list: { paddingHorizontal: spacing.lg },
    none: { ...type.subhead, color: colors.textMuted, paddingVertical: spacing.sm },
    more: { ...type.label, color: colors.accent, paddingVertical: spacing.md },
  })
);
