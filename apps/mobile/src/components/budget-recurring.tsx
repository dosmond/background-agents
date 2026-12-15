import { router } from "expo-router";
import { useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ClaudeMarker } from "@/components/budget-blocks";
import { Icon } from "@/components/icons";
import { MerchantLogo } from "@/components/merchant-logo";
import {
  Button,
  EmptyState,
  ErrorBanner,
  SectionHeader,
  Skeleton,
  SkeletonRows,
} from "@/components/ui";
import { useApi } from "@/lib/auth";
import { formatWholeCents } from "@/lib/budget";
import {
  alertDetail,
  alertText,
  cadenceLabel,
  dueLabel,
  groupByKind,
  recurringAmount,
  seriesDetail,
  upcomingAmount,
} from "@/lib/budget-recurring";
import type {
  RecurringAlert,
  RecurringDue,
  RecurringSeries,
  RecurringSeriesPatch,
} from "@/lib/budget-types";
import type { RecurringResource } from "@/lib/hooks";
import { radius, spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

/** Opens a recurring payment's own screen. */
export function openSeries(seriesId: string) {
  router.push({ pathname: "/budget/recurring/[id]", params: { id: seriesId } });
}

/** A busy marker for one button among many: which item, and which of its answers. */
type Busy = { id: string; action: string } | null;

/**
 * Runs one of the owner's answers, one at a time, keeping Budget's refusal to show. Resolves once
 * `after` (a reload) has run.
 */
function useAnswer(after: () => Promise<void>) {
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (id: string, action: string, answer: () => Promise<unknown>) => {
    setBusy({ id, action });
    setError(null);
    try {
      await answer();
      await after();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Budget could not save that");
    } finally {
      setBusy(null);
    }
  };
  return { busy, error, clearError: () => setError(null), run };
}

/**
 * An open alert: what happened, with Dismiss, and for a missed charge, "I cancelled it", which
 * tells Budget to stop expecting it (and closes the alert).
 */
export function RecurringAlertCard({
  alert,
  busy,
  onDismiss,
  onCancelled,
  onOpen,
}: {
  alert: RecurringAlert;
  /** Which of this card's answers is being saved, if any; any answer disables the buttons. */
  busy: "dismiss" | "cancelled" | "other" | null;
  onDismiss(): void;
  onCancelled(): void;
  /** Opens the series; left out on the series' own screen. */
  onOpen?: () => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.card}>
      <Pressable
        style={styles.cardBody}
        disabled={!onOpen}
        onPress={onOpen}
        accessibilityRole={onOpen ? "button" : undefined}
        accessibilityHint={onOpen ? "Opens the recurring payment" : undefined}
      >
        <MerchantLogo name={alert.seriesName} logoUrl={alert.logoUrl} />
        <View style={styles.cardText}>
          <Text style={styles.cardTitle}>{alertText(alert)}</Text>
          <Text style={styles.cardDetail}>{alertDetail(alert)}</Text>
        </View>
        {onOpen ? <Icon name="chevronRight" size={16} color={colors.textFaint} /> : null}
      </Pressable>
      <View style={styles.actions}>
        <Button
          title="Dismiss"
          variant="secondary"
          disabled={busy !== null}
          loading={busy === "dismiss"}
          onPress={onDismiss}
          style={styles.action}
        />
        {alert.kind === "missed_charge" ? (
          <Button
            title="I cancelled it"
            disabled={busy !== null}
            loading={busy === "cancelled"}
            onPress={onCancelled}
            style={styles.action}
          />
        ) : null}
      </View>
    </View>
  );
}

/** A series Claude could not decide on, with its reason and the owner's two answers. */
function ReviewCard({
  series,
  busy,
  onAnswer,
}: {
  series: RecurringSeries;
  busy: Busy;
  onAnswer(status: "active" | "not_recurring"): void;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.card}>
      <Pressable
        style={styles.cardBody}
        onPress={() => openSeries(series.id)}
        accessibilityRole="button"
        accessibilityHint="Opens the recurring payment"
      >
        <MerchantLogo name={series.name} logoUrl={series.logoUrl} />
        <View style={styles.cardText}>
          <Text style={styles.cardTitle}>{series.name}</Text>
          <Text style={styles.cardDetail}>
            {recurringAmount(series)} · {cadenceLabel(series.cadence)}
          </Text>
        </View>
        <Icon name="chevronRight" size={16} color={colors.textFaint} />
      </Pressable>
      {series.reviewReason ? (
        <View style={styles.reason}>
          <ClaudeMarker />
          <Text style={styles.reasonText}>{series.reviewReason}</Text>
        </View>
      ) : null}
      <View style={styles.actions}>
        <Button
          title="Not recurring"
          variant="secondary"
          disabled={busy !== null}
          loading={busy?.id === series.id && busy.action === "not_recurring"}
          onPress={() => onAnswer("not_recurring")}
          style={styles.action}
        />
        <Button
          title="Recurring"
          disabled={busy !== null}
          loading={busy?.id === series.id && busy.action === "active"}
          onPress={() => onAnswer("active")}
          style={styles.action}
        />
      </View>
    </View>
  );
}

/** A row in a list of payments: logo, name, a detail line, and the amount. */
function PaymentRow({
  name,
  logoUrl,
  detail,
  amount,
  byClaude,
  ended,
  muted,
  onPress,
}: {
  name: string;
  logoUrl: string | null;
  detail: string;
  amount: string;
  byClaude?: boolean;
  /** Marks a series whose last expected charges never came. */
  ended?: boolean;
  muted?: boolean;
  onPress(): void;
}) {
  const styles = useStyles();
  return (
    <Pressable
      style={({ pressed }) => [styles.row, muted && styles.muted, pressed && styles.pressed]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${amount}, ${detail}${ended ? ", may have ended" : ""}${byClaude ? ", found by Claude" : ""}`}
    >
      <MerchantLogo name={name} logoUrl={logoUrl} />
      <View style={styles.rowBody}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {name}
        </Text>
        <View style={styles.rowDetailLine}>
          {byClaude ? <ClaudeMarker /> : null}
          <Text style={styles.rowDetail} numberOfLines={1}>
            {detail}
          </Text>
        </View>
        {ended ? <Text style={styles.ended}>May have ended</Text> : null}
      </View>
      <Text style={styles.rowAmount}>{amount}</Text>
    </Pressable>
  );
}

function SeriesRow({
  series,
  today,
  muted,
}: {
  series: RecurringSeries;
  today: string;
  muted?: boolean;
}) {
  return (
    <PaymentRow
      name={series.name}
      logoUrl={series.logoUrl}
      detail={seriesDetail(series, today)}
      amount={recurringAmount(series)}
      byClaude={series.decidedBy === "claude"}
      ended={series.mayHaveEnded && series.status === "active"}
      muted={muted}
      onPress={() => openSeries(series.id)}
    />
  );
}

function DueRow({
  due,
  today,
  series,
}: {
  due: RecurringDue;
  today: string;
  /** Every active series, to tell whether the charge's amount varies. */
  series: readonly RecurringSeries[];
}) {
  return (
    <PaymentRow
      name={due.name}
      logoUrl={due.logoUrl}
      detail={[dueLabel(due.date, today), due.accountName].filter(Boolean).join(" · ")}
      amount={upcomingAmount(due, series)}
      onPress={() => openSeries(due.seriesId)}
    />
  );
}

/**
 * The Recurring segment: what recurring payments cost a month, what has changed, what Claude
 * wants the owner to settle, what is due, and every recurring payment by kind.
 */
export function BudgetRecurring({
  today,
  recurring,
}: {
  today: string;
  recurring: RecurringResource;
}) {
  const colors = useColors();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { api } = useApi();
  const { data, error, loading, refreshing, refresh } = recurring;
  const answer = useAnswer(refresh);

  if (loading && !data) {
    return (
      <View style={styles.loading} accessibilityLabel="Loading" accessible>
        <View style={styles.stats}>
          <Skeleton width="48%" height={64} style={{ borderRadius: radius.lg }} />
          <Skeleton width="48%" height={64} style={{ borderRadius: radius.lg }} />
        </View>
        <SkeletonRows count={5} inset={spacing.lg} />
      </View>
    );
  }
  if (!data) {
    return (
      <EmptyState
        icon="wallet"
        title="Recurring payments could not load"
        detail={error ?? undefined}
        action={<Button title="Try again" variant="secondary" onPress={() => void refresh()} />}
      />
    );
  }

  const updateSeries = (series: RecurringSeries, patch: RecurringSeriesPatch) =>
    void answer.run(series.id, patch.status ?? "edit", () =>
      api.updateRecurringSeries(series.id, patch)
    );
  const dismiss = (alert: RecurringAlert) =>
    void answer.run(alert.id, "dismiss", () => api.dismissRecurringAlert(alert.id));
  const cancelled = (alert: RecurringAlert) =>
    void answer.run(alert.id, "cancelled", () =>
      api.updateRecurringSeries(alert.seriesId, { status: "cancelled" })
    );
  const groups = groupByKind(data.series);
  const nothing =
    data.series.length === 0 &&
    data.review.length === 0 &&
    data.cancelled.length === 0 &&
    data.reviewingCount === 0;

  return (
    <ScrollView
      contentContainerStyle={{ paddingBottom: insets.bottom + spacing.xl }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
    >
      {error ? <ErrorBanner message={error} onRetry={refresh} /> : null}
      {answer.error ? <ErrorBanner message={answer.error} onDismiss={answer.clearError} /> : null}
      <View style={styles.stats}>
        <View style={styles.stat}>
          <Text style={styles.statLabel}>Each month</Text>
          <Text style={styles.statValue}>{formatWholeCents(data.monthlyTotalCents)}</Text>
        </View>
        <View style={styles.stat}>
          <Text style={styles.statLabel}>Due in the next {data.upcoming.days} days</Text>
          <Text style={styles.statValue}>{formatWholeCents(data.upcoming.totalCents)}</Text>
        </View>
      </View>

      {nothing ? (
        <EmptyState
          icon="wallet"
          title="Nothing recurring yet"
          detail="Budget finds subscriptions and bills once a payment has come a few times."
        />
      ) : null}

      {data.alerts.length > 0 ? (
        <>
          <SectionHeader title="Alerts" count={data.alerts.length} />
          <View style={styles.cards}>
            {data.alerts.map((alert) => (
              <RecurringAlertCard
                key={alert.id}
                alert={alert}
                busy={
                  answer.busy?.id === alert.id
                    ? (answer.busy.action as "dismiss" | "cancelled")
                    : answer.busy
                      ? "other"
                      : null
                }
                onDismiss={() => dismiss(alert)}
                onCancelled={() => cancelled(alert)}
                onOpen={() => openSeries(alert.seriesId)}
              />
            ))}
          </View>
        </>
      ) : null}

      {data.review.length > 0 ? (
        <>
          <SectionHeader title="Needs your review" count={data.review.length} />
          <View style={styles.cards}>
            {data.review.map((series) => (
              <ReviewCard
                key={series.id}
                series={series}
                busy={answer.busy}
                onAnswer={(status) => updateSeries(series, { status })}
              />
            ))}
          </View>
        </>
      ) : null}

      {data.reviewingCount > 0 ? (
        <View style={styles.reviewing}>
          <Icon name="sparkles" size={14} color={colors.accent} />
          <Text style={styles.reviewingText}>
            Claude is reviewing {data.reviewingCount} more{" "}
            {data.reviewingCount === 1 ? "payment" : "payments"} that may recur.
          </Text>
        </View>
      ) : null}

      {data.upcoming.items.length > 0 ? (
        <>
          <SectionHeader title="Upcoming" count={data.upcoming.items.length} />
          <View style={styles.list}>
            {data.upcoming.items.map((due) => (
              <DueRow
                key={`${due.seriesId}:${due.date}`}
                due={due}
                today={today}
                series={data.series}
              />
            ))}
          </View>
        </>
      ) : null}

      {groups.map((group) => (
        <View key={group.kind}>
          <SectionHeader title={group.title} count={group.items.length} />
          <View style={styles.list}>
            {group.items.map((series) => (
              <SeriesRow key={series.id} series={series} today={today} />
            ))}
          </View>
        </View>
      ))}

      {data.cancelled.length > 0 ? (
        <>
          <SectionHeader title="Cancelled" count={data.cancelled.length} />
          <View style={styles.list}>
            {data.cancelled.map((series) => (
              <SeriesRow key={series.id} series={series} today={today} muted />
            ))}
          </View>
        </>
      ) : null}
    </ScrollView>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    loading: { paddingTop: spacing.md, gap: spacing.md },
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
    statValue: { ...type.title, color: colors.text, fontVariant: ["tabular-nums"] },
    cards: { gap: spacing.sm, paddingHorizontal: spacing.lg, paddingTop: spacing.xs },
    card: {
      gap: spacing.md,
      padding: spacing.md,
      borderRadius: radius.lg,
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    cardBody: { flexDirection: "row", alignItems: "center", gap: spacing.md },
    cardText: { flex: 1, gap: 2 },
    cardTitle: { ...type.callout, color: colors.text, fontWeight: "500" },
    cardDetail: { ...type.footnote, color: colors.textMuted },
    reason: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
    reasonText: { ...type.footnote, flex: 1, color: colors.textMuted },
    actions: { flexDirection: "row", gap: spacing.sm },
    action: { flex: 1 },
    reviewing: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.sm,
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.lg,
    },
    reviewingText: { ...type.footnote, flex: 1, color: colors.textMuted },
    list: { paddingHorizontal: spacing.lg },
    row: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: 9 },
    pressed: { opacity: 0.6 },
    muted: { opacity: 0.55 },
    rowBody: { flex: 1, gap: 1 },
    rowTitle: { ...type.callout, color: colors.text },
    rowDetailLine: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
    rowDetail: { ...type.caption, color: colors.textMuted, flexShrink: 1 },
    ended: { ...type.caption, color: colors.textFaint, fontStyle: "italic" },
    rowAmount: { ...type.callout, color: colors.text, fontVariant: ["tabular-nums"] },
  })
);
