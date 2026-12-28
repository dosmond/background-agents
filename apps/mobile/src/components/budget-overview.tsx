import { useEffect } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ChartLegend, LedgerTransactionRow, RunningTotalChart } from "@/components/budget-blocks";
import { Icon } from "@/components/icons";
import { MerchantLogo } from "@/components/merchant-logo";
import { Button, EmptyState, ErrorBanner, SectionHeader, Skeleton } from "@/components/ui";
import {
  attentionItems,
  formatWholeCents,
  monthChart,
  monthHeadline,
  monthName,
} from "@/lib/budget";
import { dueLabel, OVERVIEW_UPCOMING_COUNT, upcomingAmount } from "@/lib/budget-recurring";
import type { MonthOverviewResponse, RecurringResponse } from "@/lib/budget-types";
import { useBudgetOverview, type RecurringResource } from "@/lib/hooks";
import { radius, spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

/**
 * Recurring payments in brief: what they cost a month, the next few due, and how many alerts are
 * open. A tap opens the Recurring segment.
 */
function RecurringCard({
  recurring,
  today,
  onPress,
}: {
  recurring: RecurringResponse;
  today: string;
  onPress(): void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const next = recurring.upcoming.items.slice(0, OVERVIEW_UPCOMING_COUNT);
  const alerts = recurring.alerts.length;
  return (
    <Pressable
      style={({ pressed }) => [styles.recurringCard, pressed && { opacity: 0.7 }]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityHint="Opens recurring payments"
    >
      <View style={styles.recurringHead}>
        <View style={styles.recurringTitleBlock}>
          <Text style={styles.statLabel}>Recurring this month</Text>
          <Text style={styles.statValue}>{formatWholeCents(recurring.monthlyTotalCents)}</Text>
        </View>
        {alerts > 0 ? (
          <View style={styles.recurringAlerts}>
            <Icon name="error" size={14} color={colors.warning} />
            <Text style={[styles.recurringAlertsText, { color: colors.warning }]}>
              {alerts} {alerts === 1 ? "alert" : "alerts"}
            </Text>
          </View>
        ) : null}
        <Icon name="chevronRight" size={16} color={colors.textFaint} />
      </View>
      {next.map((due) => (
        <View key={`${due.seriesId}:${due.date}`} style={styles.recurringRow}>
          <MerchantLogo name={due.name} logoUrl={due.logoUrl} />
          <Text style={styles.recurringName} numberOfLines={1}>
            {due.name}
          </Text>
          <Text style={styles.recurringWhen}>{dueLabel(due.date, today)}</Text>
          <Text style={styles.recurringAmount}>{upcomingAmount(due, recurring.series)}</Text>
        </View>
      ))}
    </Pressable>
  );
}

/** The month so far against the last by the same day, what needs attention, and the latest spending. */
export function BudgetOverview({
  today,
  onMonth,
  recurring,
  onShowTransactions,
  onShowRecurring,
}: {
  today: string;
  /** Hears the month once it loads, for the advisor's suggested questions. */
  onMonth(month: MonthOverviewResponse): void;
  /** Recurring payments, loaded by the screen; the card shows once they have. */
  recurring: RecurringResource;
  onShowTransactions(): void;
  onShowRecurring(): void;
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
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void Promise.all([refresh(), recurring.refresh()])}
        />
      }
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
          incomeY={chart.incomeY}
          ticks={chart.ticks}
          days={chart.days}
          label={`${headline.label}: ${formatWholeCents(headline.spentCents)}. ${headline.comparison}.${chart.incomeY === null ? "" : ` Income so far: ${formatWholeCents(headline.incomeCents)}.`}`}
        />
        <ChartLegend
          entries={[
            { label: monthName(data.month.month), color: colors.accent },
            { label: monthName(data.month.previousMonth), color: colors.textFaint },
            ...(chart.incomeY === null
              ? []
              : [{ label: "Income so far", color: colors.success, dashed: true }]),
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

      {recurring.data && (recurring.data.series.length > 0 || recurring.data.alerts.length > 0) ? (
        <RecurringCard recurring={recurring.data} today={today} onPress={onShowRecurring} />
      ) : null}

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
    recurringCard: {
      marginHorizontal: spacing.lg,
      marginTop: spacing.md,
      padding: spacing.md,
      gap: spacing.sm,
      borderRadius: radius.lg,
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    recurringHead: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
    recurringTitleBlock: { flex: 1, gap: 2 },
    recurringAlerts: { flexDirection: "row", alignItems: "center", gap: 4 },
    recurringAlertsText: { ...type.label },
    recurringRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
    recurringName: { ...type.subhead, flex: 1, color: colors.text },
    recurringWhen: { ...type.caption, color: colors.textMuted },
    recurringAmount: {
      ...type.subhead,
      minWidth: 56,
      textAlign: "right",
      color: colors.text,
      fontVariant: ["tabular-nums"],
    },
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
