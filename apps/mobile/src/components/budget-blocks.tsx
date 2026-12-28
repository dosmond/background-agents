import { useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Line, Polyline, Text as SvgText } from "react-native-svg";

import {
  formatAxisCents,
  formatCents,
  formatDifference,
  formatSignedCents,
  formatWholeCents,
  monthName,
  shortDate,
  transactionTitle,
  type ChartPoint,
  type DayLabel,
} from "@/lib/budget";
import { spendingByDayChart } from "@/lib/budget-advisor";
import type {
  AdvisorBlock,
  BudgetTransaction,
  CategoryComparisonBlock,
  SpendingByDayBlock,
  TransactionsBlock,
} from "@/lib/budget-types";
import { Icon } from "@/components/icons";
import { MerchantLogo } from "@/components/merchant-logo";
import { radius, spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

const CHART_HEIGHT = 150;
/** Room on the left for the axis values, and below for the day labels. */
const AXIS_WIDTH = 42;
const DAY_LABEL_HEIGHT = 18;

function pointsAttribute(points: readonly ChartPoint[], width: number, height: number): string {
  return points
    .map(
      (point) =>
        `${(AXIS_WIDTH + (point.x / 100) * width).toFixed(1)},${((point.y / 100) * height + 4).toFixed(1)}`
    )
    .join(" ");
}

/**
 * Running totals across a month: this month solid in the accent, the month before faint, and an
 * estimate for the rest of this month dashed. Income, when given, is a dashed line across. Points are in a 0–100 box.
 */
export function RunningTotalChart({
  current,
  previous,
  projected = [],
  incomeY = null,
  ticks,
  days,
  label,
}: {
  current: readonly ChartPoint[];
  previous: readonly ChartPoint[];
  projected?: readonly ChartPoint[];
  /** How far down to draw the income line, 0–100. */
  incomeY?: number | null;
  ticks: readonly number[];
  days: readonly DayLabel[];
  /** What a screen reader says for the chart. */
  label: string;
}) {
  const colors = useColors();
  const [width, setWidth] = useState(0);
  const plotWidth = Math.max(0, width - AXIS_WIDTH - 4);
  const plotHeight = CHART_HEIGHT - DAY_LABEL_HEIGHT - 8;
  const tickY = (index: number) =>
    ticks.length > 1 ? (index / (ticks.length - 1)) * plotHeight + 4 : plotHeight + 4;
  return (
    <View
      style={{ height: CHART_HEIGHT }}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
    >
      {width > 0 ? (
        <Svg width={width} height={CHART_HEIGHT}>
          {ticks.map((tick, index) => (
            <Line
              key={`line-${tick}`}
              x1={AXIS_WIDTH}
              x2={AXIS_WIDTH + plotWidth}
              y1={tickY(index)}
              y2={tickY(index)}
              stroke={colors.border}
              strokeWidth={StyleSheet.hairlineWidth}
            />
          ))}
          {ticks.map((tick, index) => (
            <SvgText
              key={`label-${tick}`}
              x={AXIS_WIDTH - 6}
              y={tickY(index) + 4}
              fontSize={10}
              fill={colors.textFaint}
              textAnchor="end"
            >
              {formatAxisCents(tick)}
            </SvgText>
          ))}
          {days.map((day) => (
            <SvgText
              key={`day-${day.day}`}
              x={AXIS_WIDTH + (day.x / 100) * plotWidth}
              y={CHART_HEIGHT - 4}
              fontSize={10}
              fill={colors.textFaint}
              textAnchor={day.x === 0 ? "start" : "middle"}
            >
              {String(day.day)}
            </SvgText>
          ))}
          {incomeY !== null ? (
            <Line
              x1={AXIS_WIDTH}
              x2={AXIS_WIDTH + plotWidth}
              y1={(incomeY / 100) * plotHeight + 4}
              y2={(incomeY / 100) * plotHeight + 4}
              stroke={colors.success}
              strokeWidth={1.5}
              strokeDasharray="4 4"
            />
          ) : null}
          {previous.length > 1 ? (
            <Polyline
              points={pointsAttribute(previous, plotWidth, plotHeight)}
              fill="none"
              stroke={colors.textFaint}
              strokeWidth={1.5}
              strokeLinejoin="round"
            />
          ) : null}
          {projected.length > 1 ? (
            <Polyline
              points={pointsAttribute(projected, plotWidth, plotHeight)}
              fill="none"
              stroke={colors.accent}
              strokeWidth={1.75}
              strokeDasharray="4 4"
              strokeOpacity={0.7}
            />
          ) : null}
          {current.length > 1 ? (
            <Polyline
              points={pointsAttribute(current, plotWidth, plotHeight)}
              fill="none"
              stroke={colors.accent}
              strokeWidth={2.25}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ) : null}
        </Svg>
      ) : null}
    </View>
  );
}

/** A key under a chart: what each line is. */
export function ChartLegend({
  entries,
}: {
  entries: readonly { label: string; color: string; dashed?: boolean }[];
}) {
  const styles = useStyles();
  return (
    <View style={styles.legend}>
      {entries.map((entry) => (
        <View key={entry.label} style={styles.legendEntry}>
          <Svg width={16} height={4}>
            <Line
              x1={0}
              x2={16}
              y1={2}
              y2={2}
              stroke={entry.color}
              strokeWidth={2}
              strokeDasharray={entry.dashed ? "3 3" : undefined}
            />
          </Svg>
          <Text style={styles.legendText}>{entry.label}</Text>
        </View>
      ))}
    </View>
  );
}

function SpendingByDay({ block }: { block: SpendingByDayBlock }) {
  const colors = useColors();
  const chart = spendingByDayChart(block);
  const current = monthName(block.month);
  const previous = monthName(block.previousMonth);
  const spent = block.dailyCents.at(-1) ?? 0;
  return (
    <>
      <RunningTotalChart
        current={chart.current}
        previous={chart.previous}
        projected={chart.projected}
        ticks={chart.ticks}
        days={chart.days}
        label={`${current} spending so far ${formatWholeCents(spent)}${block.projectedCents !== null ? `, heading for ${formatWholeCents(block.projectedCents)}` : ""}, against ${previous}`}
      />
      <ChartLegend
        entries={[
          { label: current, color: colors.accent },
          ...(chart.projected.length > 0
            ? [
                {
                  label: `Heading for ${formatWholeCents(block.projectedCents ?? 0)}`,
                  color: colors.accent,
                  dashed: true,
                },
              ]
            : []),
          { label: previous, color: colors.textFaint },
        ]}
      />
    </>
  );
}

function CategoryComparison({ block }: { block: CategoryComparisonBlock }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View>
      <View style={[styles.tableRow, styles.tableHead]}>
        <Text style={[styles.tableHeadText, styles.tableName]}>Category</Text>
        <Text style={[styles.tableHeadText, styles.tableValue]}>{block.periodLabel}</Text>
        <Text style={[styles.tableHeadText, styles.tableValue]}>{block.comparedLabel}</Text>
        <Text style={[styles.tableHeadText, styles.tableValue]}>Change</Text>
      </View>
      {block.rows.map((row) => {
        const difference = row.cents - row.comparedCents;
        const changeText = formatDifference(difference);
        return (
          <View
            key={row.category}
            style={styles.tableRow}
            accessible
            accessibilityLabel={`${row.category}: ${formatWholeCents(row.cents)} against ${formatWholeCents(row.comparedCents)}, ${changeText}`}
          >
            <Text style={[styles.tableCell, styles.tableName]} numberOfLines={2}>
              {row.category}
            </Text>
            <Text style={[styles.tableCell, styles.tableValue]}>{formatWholeCents(row.cents)}</Text>
            <Text style={[styles.tableCell, styles.tableValue, { color: colors.textMuted }]}>
              {formatWholeCents(row.comparedCents)}
            </Text>
            <Text
              style={[
                styles.tableCell,
                styles.tableValue,
                {
                  color:
                    changeText === "Same"
                      ? colors.textMuted
                      : difference > 0
                        ? colors.danger
                        : colors.success,
                },
              ]}
            >
              {changeText}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

/** Marks what Claude decided: a category Budget's categoriser chose, a payment it found recurs. */
export function ClaudeMarker() {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.claudeMarker}>
      <Icon name="sparkles" size={10} color={colors.accent} />
      <Text style={styles.claudeMarkerText}>Claude</Text>
    </View>
  );
}

/** One transaction: who, what and when on the left, the amount on the right. */
export function TransactionRow({
  title,
  detail,
  amountCents,
  pending,
  logoUrl,
  byClaude,
  onPress,
}: {
  title: string;
  detail: string;
  amountCents: number;
  pending?: boolean;
  /** Shows the merchant's logo, or its initial when null. Left out, the row has no logo. */
  logoUrl?: string | null;
  /** Marks a category Budget's categoriser chose. */
  byClaude?: boolean;
  onPress?: () => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Pressable
      style={styles.transaction}
      disabled={!onPress}
      onPress={onPress}
      accessible
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={`${title}, ${formatCents(amountCents)}, ${detail}${byClaude ? ", category chosen by Claude" : ""}${pending ? ", pending" : ""}`}
    >
      {logoUrl !== undefined ? <MerchantLogo name={title} logoUrl={logoUrl} /> : null}
      <View style={styles.transactionBody}>
        <Text style={styles.transactionTitle} numberOfLines={1}>
          {title}
        </Text>
        <View style={styles.transactionDetailRow}>
          {byClaude ? <ClaudeMarker /> : null}
          <Text style={styles.transactionDetail} numberOfLines={1}>
            {pending ? "Pending · " : ""}
            {detail}
          </Text>
        </View>
      </View>
      <Text style={[styles.transactionAmount, amountCents > 0 && { color: colors.success }]}>
        {formatSignedCents(amountCents)}
      </Text>
    </Pressable>
  );
}

/** A ledger transaction as a row. */
export function LedgerTransactionRow({ transaction }: { transaction: BudgetTransaction }) {
  const byClaude = transaction.categorySource === "agent";
  return (
    <TransactionRow
      title={transactionTitle(transaction)}
      detail={`${transaction.categoryName} · ${transaction.accountName}`}
      amountCents={transaction.amountCents}
      pending={transaction.isPending}
      logoUrl={transaction.logoUrl}
      byClaude={byClaude}
      // A tap on a row Claude categorised says why it chose that category.
      onPress={
        byClaude
          ? () =>
              Alert.alert(
                `Claude chose ${transaction.categoryName}`,
                transaction.categoryReason ?? undefined
              )
          : undefined
      }
    />
  );
}

function TransactionList({ block }: { block: TransactionsBlock }) {
  const styles = useStyles();
  return (
    <View>
      {block.items.map((item, index) => (
        <TransactionRow
          key={`${item.postedDate}-${index}`}
          title={item.merchant}
          detail={`${shortDate(item.postedDate)} · ${item.category}`}
          amountCents={item.amountCents}
        />
      ))}
      <Text style={styles.blockFooter}>
        {block.count > block.items.length
          ? `The newest ${block.items.length} of ${block.count} · ${formatSignedCents(block.totalCents)} in all`
          : `${block.count} ${block.count === 1 ? "transaction" : "transactions"} · ${formatSignedCents(block.totalCents)}`}
      </Text>
    </View>
  );
}

/** One of the advisor's blocks, as a card in its answer. */
export function AdvisorBlockView({ block }: { block: AdvisorBlock }) {
  const styles = useStyles();
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{block.title}</Text>
      {block.kind === "spending_by_day" ? (
        <SpendingByDay block={block} />
      ) : block.kind === "category_comparison" ? (
        <CategoryComparison block={block} />
      ) : (
        <TransactionList block={block} />
      )}
    </View>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    card: {
      gap: spacing.sm,
      padding: spacing.md,
      borderRadius: radius.lg,
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    cardTitle: { ...type.label, color: colors.text },
    legend: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md },
    legendEntry: { flexDirection: "row", alignItems: "center", gap: 6 },
    legendText: { ...type.caption, color: colors.textMuted },
    tableRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.sm,
      paddingVertical: 7,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    tableHead: { borderTopWidth: 0, paddingTop: 0 },
    tableHeadText: { ...type.caption, color: colors.textFaint },
    tableName: { flex: 1.4 },
    tableValue: { flex: 1, textAlign: "right", fontVariant: ["tabular-nums"] },
    tableCell: { ...type.footnote, color: colors.text },
    transaction: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.md,
      paddingVertical: 9,
    },
    transactionBody: { flex: 1, gap: 1 },
    transactionTitle: { ...type.callout, color: colors.text },
    transactionDetailRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
    transactionDetail: { ...type.caption, color: colors.textMuted, flexShrink: 1 },
    claudeMarker: {
      flexDirection: "row",
      alignItems: "center",
      gap: 2,
      paddingHorizontal: 4,
      paddingVertical: 1,
      borderRadius: radius.sm,
      backgroundColor: colors.accentTint,
    },
    claudeMarkerText: { ...type.caption, fontSize: 11, color: colors.accent, fontWeight: "600" },
    transactionAmount: {
      ...type.callout,
      color: colors.text,
      fontVariant: ["tabular-nums"],
    },
    blockFooter: { ...type.caption, color: colors.textMuted, marginTop: spacing.xs },
  })
);
