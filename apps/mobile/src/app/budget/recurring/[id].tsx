import { useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ClaudeMarker } from "@/components/budget-blocks";
import { RecurringAlertCard } from "@/components/budget-recurring";
import { Icon } from "@/components/icons";
import { MerchantLogo } from "@/components/merchant-logo";
import { PickerRow, PickerSheet, SheetNote } from "@/components/picker-sheet";
import {
  Button,
  Chip,
  EmptyState,
  ErrorBanner,
  Pill,
  SectionHeader,
  SkeletonRows,
} from "@/components/ui";
import { useApi } from "@/lib/auth";
import { formatCents, localIsoDate, shortDate } from "@/lib/budget";
import {
  cadenceLabel,
  chargeBars,
  KIND_LABELS,
  RECURRING_KINDS,
  recurringAmount,
  seriesActions,
  seriesTiming,
  statusLabel,
} from "@/lib/budget-recurring";
import type { RecurringCharge, RecurringSeries, RecurringSeriesPatch } from "@/lib/budget-types";
import { useRecurringSeries } from "@/lib/hooks";
import { radius, spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

/** Mirrors Budget's MAX_RECURRING_NAME_LENGTH, so the field stops where the server would refuse. */
const MAX_NAME_LENGTH = 60;
const BAR_AREA_HEIGHT = 72;
/**
 * How long after the name sheet opens its field takes focus. Focused as it mounts, the keyboard
 * comes up before the sheet is listening for it, and covers the sheet.
 */
const NAME_FOCUS_DELAY_MS = 300;

/** The newest charges as bars, oldest on the left, so a price change or a missed month shows. */
function ChargeBars({ charges }: { charges: readonly RecurringCharge[] }) {
  const styles = useStyles();
  const bars = chargeBars(charges);
  if (bars.length < 2) return null;
  const first = bars[0]!;
  const last = bars[bars.length - 1]!;
  // Twelve monthly charges start and end in the same month: the years tell them apart.
  const label = (date: string) =>
    first.date.slice(0, 4) === last.date.slice(0, 4)
      ? shortDate(date)
      : `${shortDate(date)} ${date.slice(0, 4)}`;
  return (
    <View
      style={styles.barsCard}
      accessible
      accessibilityRole="image"
      accessibilityLabel={`The last ${bars.length} charges, from ${formatCents(first.amountCents)} on ${label(first.date)} to ${formatCents(last.amountCents)} on ${label(last.date)}`}
    >
      <View style={styles.bars}>
        {bars.map((bar) => (
          <View key={bar.date} style={styles.barSlot}>
            <View
              style={[
                styles.bar,
                { height: Math.max(3, Math.round(bar.fraction * BAR_AREA_HEIGHT)) },
              ]}
            />
          </View>
        ))}
      </View>
      <View style={styles.barLabels}>
        <Text style={styles.barLabel}>{label(first.date)}</Text>
        <Text style={styles.barLabel}>{label(last.date)}</Text>
      </View>
    </View>
  );
}

/** A labelled value that opens an editor. */
function EditRow({ label, value, onPress }: { label: string; value: string; onPress(): void }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.editRow, pressed && { opacity: 0.6 }]}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}`}
      accessibilityHint={`Changes the ${label.toLowerCase()}`}
    >
      <Text style={styles.editLabel}>{label}</Text>
      <Text style={styles.editValue} numberOfLines={1}>
        {value}
      </Text>
      <Icon name="chevronRight" size={16} color={colors.textFaint} />
    </Pressable>
  );
}

/** One recurring payment: what it costs, Claude's reason, its alerts and charges, and corrections. */
export default function RecurringSeriesScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { api } = useApi();
  const { data, error, loading, refreshing, refresh } = useRecurringSeries(id);
  const [busy, setBusy] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<"name" | "kind" | null>(null);
  const [today] = useState(() => localIsoDate(new Date()));
  const [name, setName] = useState("");
  const nameInput = useRef<ComponentRef<typeof TextInput>>(null);
  useEffect(() => {
    if (sheet !== "name") return;
    const timer = setTimeout(() => nameInput.current?.focus(), NAME_FOCUS_DELAY_MS);
    return () => clearTimeout(timer);
  }, [sheet]);

  const save = async (action: string, request: () => Promise<unknown>) => {
    setBusy(action);
    setSaveError(null);
    try {
      await request();
      await refresh();
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : "Budget could not save that");
    } finally {
      setBusy(null);
    }
  };
  const update = (action: string, patch: RecurringSeriesPatch) =>
    void save(action, () => api.updateRecurringSeries(id, patch));

  if (loading && !data) return <SkeletonRows count={5} inset={spacing.lg} />;
  if (!data) {
    return (
      <EmptyState
        icon="error"
        title="This payment could not load"
        detail={error ?? undefined}
        action={<Chip label="Try again" onPress={() => void refresh()} />}
      />
    );
  }

  const series: RecurringSeries = data.series;
  const status = statusLabel(series);
  const closeNameSheet = () => {
    setSheet(null);
    const trimmed = name.trim().replace(/\s+/g, " ");
    if (trimmed && trimmed !== series.name) update("name", { name: trimmed });
  };

  return (
    <>
      <ScrollView
        contentContainerStyle={{ paddingBottom: insets.bottom + spacing.xl }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      >
        {error ? <ErrorBanner message={error} onRetry={refresh} /> : null}
        {saveError ? (
          <ErrorBanner message={saveError} onDismiss={() => setSaveError(null)} />
        ) : null}

        <View style={styles.header}>
          <MerchantLogo name={series.name} logoUrl={series.logoUrl} />
          <View style={styles.headerText}>
            <Text style={styles.title} accessibilityRole="header">
              {series.name}
            </Text>
            <Text style={styles.subtitle}>
              {[KIND_LABELS[series.kind], cadenceLabel(series.cadence), series.accountName]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </View>
        </View>
        <View style={styles.amountBlock}>
          <Text style={styles.amount}>{recurringAmount(series)}</Text>
          <Text style={styles.amountNote}>{seriesTiming(series, today)}</Text>
          {status ? (
            <View style={styles.statusRow}>
              <Pill tone={series.status === "unsure" ? "info" : "muted"}>{status}</Pill>
            </View>
          ) : null}
        </View>

        {series.reviewReason ? (
          <View style={styles.reason}>
            <ClaudeMarker />
            <Text style={styles.reasonText}>{series.reviewReason}</Text>
          </View>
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
                    busy === `dismiss:${alert.id}`
                      ? "dismiss"
                      : busy === "cancelled"
                        ? "cancelled"
                        : busy
                          ? "other"
                          : null
                  }
                  onDismiss={() =>
                    void save(`dismiss:${alert.id}`, () => api.dismissRecurringAlert(alert.id))
                  }
                  onCancelled={() => update("cancelled", { status: "cancelled" })}
                />
              ))}
            </View>
          </>
        ) : null}

        <SectionHeader title="Details" />
        <View style={styles.group}>
          <EditRow
            label="Name"
            value={series.name}
            onPress={() => {
              setName(series.name);
              setSheet("name");
            }}
          />
          <View style={styles.separator} />
          <EditRow label="Kind" value={KIND_LABELS[series.kind]} onPress={() => setSheet("kind")} />
        </View>

        <SectionHeader title="Is it still recurring?" />
        <View style={styles.actions}>
          {seriesActions(series.status).map((action) => (
            <Button
              key={action.status}
              title={action.label}
              variant={action.status === "active" ? "primary" : "secondary"}
              disabled={busy !== null}
              loading={busy === action.status}
              onPress={() => update(action.status, { status: action.status })}
              style={styles.action}
            />
          ))}
        </View>
        <Text style={styles.note}>Your answer sticks: Budget and Claude won't change it.</Text>

        <SectionHeader title="Charges" count={data.charges.length} />
        <View style={styles.list}>
          <ChargeBars charges={data.charges} />
          {data.charges.map((charge) => (
            <View key={charge.transactionId} style={styles.charge}>
              <View style={styles.chargeText}>
                <Text style={styles.chargeDate}>
                  {shortDate(charge.date)} {charge.date.slice(0, 4)}
                </Text>
                {/* The series' account is in the header; only a charge from another says so. */}
                {charge.accountName !== series.accountName ? (
                  <Text style={styles.chargeDetail} numberOfLines={1}>
                    {charge.accountName}
                  </Text>
                ) : null}
              </View>
              <Text style={styles.chargeAmount}>{formatCents(charge.amountCents)}</Text>
            </View>
          ))}
          {data.charges.length === 0 ? (
            <Text style={[styles.note, { color: colors.textMuted }]}>No charges yet.</Text>
          ) : null}
        </View>
      </ScrollView>

      <PickerSheet
        open={sheet === "name"}
        title="Name"
        onClose={closeNameSheet}
        footer={<SheetNote>Budget shows this name everywhere and keeps it.</SheetNote>}
      >
        <TextInput
          ref={nameInput}
          value={name}
          onChangeText={setName}
          style={styles.nameInput}
          maxLength={MAX_NAME_LENGTH}
          returnKeyType="done"
          onSubmitEditing={closeNameSheet}
          placeholder={series.name}
          placeholderTextColor={colors.textFaint}
          accessibilityLabel="Name"
        />
      </PickerSheet>
      <PickerSheet open={sheet === "kind"} title="Kind" onClose={() => setSheet(null)}>
        {RECURRING_KINDS.map((kind) => (
          <PickerRow
            key={kind}
            label={KIND_LABELS[kind]}
            selected={series.kind === kind}
            onPress={() => {
              setSheet(null);
              if (kind !== series.kind) update("kind", { kind });
            }}
          />
        ))}
      </PickerSheet>
    </>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.md,
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.md,
    },
    headerText: { flex: 1, gap: 2 },
    title: { ...type.title, color: colors.text },
    subtitle: { ...type.footnote, color: colors.textMuted },
    amountBlock: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, gap: 2 },
    amount: {
      ...type.largeTitle,
      color: colors.text,
      fontVariant: ["tabular-nums"],
    },
    amountNote: { ...type.subhead, color: colors.textMuted },
    statusRow: { flexDirection: "row", marginTop: spacing.xs },
    reason: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: spacing.sm,
      marginHorizontal: spacing.lg,
      marginTop: spacing.md,
      padding: spacing.md,
      borderRadius: radius.lg,
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    reasonText: { ...type.footnote, flex: 1, color: colors.text },
    cards: { gap: spacing.sm, paddingHorizontal: spacing.lg, paddingTop: spacing.xs },
    group: {
      marginHorizontal: spacing.lg,
      borderRadius: radius.lg,
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    separator: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: colors.border,
      marginLeft: spacing.md,
    },
    editRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.sm,
      paddingHorizontal: spacing.md,
      minHeight: 46,
    },
    editLabel: { ...type.callout, color: colors.text },
    editValue: { ...type.callout, flex: 1, textAlign: "right", color: colors.textMuted },
    actions: { flexDirection: "row", gap: spacing.sm, paddingHorizontal: spacing.lg },
    action: { flex: 1 },
    note: {
      ...type.footnote,
      color: colors.textFaint,
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.sm,
    },
    list: { paddingHorizontal: spacing.lg },
    barsCard: {
      marginTop: spacing.xs,
      marginBottom: spacing.sm,
      padding: spacing.md,
      gap: spacing.xs,
      borderRadius: radius.lg,
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    bars: { flexDirection: "row", alignItems: "flex-end", gap: 4, height: BAR_AREA_HEIGHT },
    barSlot: { flex: 1, justifyContent: "flex-end" },
    bar: { borderRadius: 3, backgroundColor: colors.accent },
    barLabels: { flexDirection: "row", justifyContent: "space-between" },
    barLabel: { ...type.caption, color: colors.textFaint },
    charge: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.md,
      paddingVertical: 9,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    chargeText: { flex: 1, gap: 1 },
    chargeDate: { ...type.callout, color: colors.text },
    chargeDetail: { ...type.caption, color: colors.textMuted },
    chargeAmount: { ...type.callout, color: colors.text, fontVariant: ["tabular-nums"] },
    nameInput: {
      ...type.body,
      color: colors.text,
      marginHorizontal: spacing.xl,
      marginVertical: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: 10,
      borderRadius: radius.md,
      backgroundColor: colors.background,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
  })
);
