import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { AdvisorList } from "@/components/advisor-list";
import { BudgetOverview } from "@/components/budget-overview";
import { BudgetRecurring } from "@/components/budget-recurring";
import { BudgetTransactions } from "@/components/budget-transactions";
import { Segmented } from "@/components/ui";
import { localIsoDate } from "@/lib/budget";
import type { MonthOverviewResponse } from "@/lib/budget-types";
import { useRecurring } from "@/lib/hooks";
import { radius, spacing } from "@/lib/theme";
import { makeStyles } from "@/lib/theme-context";

type Tab = "overview" | "transactions" | "recurring" | "advisor";

const TAB_LABELS: Record<Tab, string> = {
  overview: "Overview",
  transactions: "Transactions",
  recurring: "Recurring",
  advisor: "Advisor",
};

function isTab(value: unknown): value is Tab {
  return typeof value === "string" && value in TAB_LABELS;
}

/** How many open alerts the Recurring segment has, beside its name. */
function AlertCount({ count }: { count: number }) {
  const styles = useStyles();
  if (count === 0) return null;
  return (
    <View style={styles.badge} accessibilityLabel={`${count} ${count === 1 ? "alert" : "alerts"}`}>
      <Text style={styles.badgeText}>{count}</Text>
    </View>
  );
}

/**
 * Budget: the month so far, every transaction, recurring payments, and the advisor. `?tab=` opens
 * a segment, as a tapped notification about a recurring payment does.
 */
export default function BudgetScreen() {
  const styles = useStyles();
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>(() => (isTab(params.tab) ? params.tab : "overview"));
  useEffect(() => {
    if (isTab(params.tab)) setTab(params.tab);
  }, [params.tab]);
  // The phone's date, so the month turns at the owner's midnight.
  const [today] = useState(() => localIsoDate(new Date()));
  const [month, setMonth] = useState<MonthOverviewResponse | null>(null);
  // Shared by the overview's card, the segment's alert count and the segment itself.
  const recurring = useRecurring(today);
  const alertCount = recurring.data?.alerts.length ?? 0;
  const tabs = (Object.keys(TAB_LABELS) as Tab[]).map((value) => ({
    value,
    label: TAB_LABELS[value],
    detail: value === "recurring" ? <AlertCount count={alertCount} /> : undefined,
  }));

  return (
    <View style={styles.screen}>
      <Segmented<Tab> options={tabs} value={tab} onChange={setTab} style={styles.tabs} fitLabels />
      <View style={styles.body}>
        {tab === "overview" ? (
          <BudgetOverview
            today={today}
            onMonth={setMonth}
            recurring={recurring}
            onShowTransactions={() => setTab("transactions")}
            onShowRecurring={() => setTab("recurring")}
          />
        ) : tab === "transactions" ? (
          <BudgetTransactions today={today} />
        ) : tab === "recurring" ? (
          <BudgetRecurring today={today} recurring={recurring} />
        ) : (
          <AdvisorList today={today} month={month} />
        )}
      </View>
    </View>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    screen: { flex: 1 },
    tabs: { marginHorizontal: spacing.lg, marginTop: spacing.sm, marginBottom: spacing.xs },
    body: { flex: 1 },
    badge: {
      minWidth: 17,
      height: 17,
      paddingHorizontal: 4,
      borderRadius: radius.pill,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.warning,
    },
    badgeText: { fontSize: 11, lineHeight: 14, fontWeight: "700", color: colors.background },
  })
);
