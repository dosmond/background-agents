import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { AdvisorList } from "@/components/advisor-list";
import { BudgetOverview } from "@/components/budget-overview";
import { BudgetTransactions } from "@/components/budget-transactions";
import { Segmented } from "@/components/ui";
import { localIsoDate } from "@/lib/budget";
import type { MonthOverviewResponse } from "@/lib/budget-types";
import { spacing } from "@/lib/theme";

type Tab = "overview" | "transactions" | "advisor";

const TABS: readonly { value: Tab; label: string }[] = [
  { value: "overview", label: "Overview" },
  { value: "transactions", label: "Transactions" },
  { value: "advisor", label: "Advisor" },
];

/** Budget: the month so far, every transaction, and the advisor. */
export default function BudgetScreen() {
  const [tab, setTab] = useState<Tab>("overview");
  // The phone's date, so the month turns at the owner's midnight.
  const [today] = useState(() => localIsoDate(new Date()));
  const [month, setMonth] = useState<MonthOverviewResponse | null>(null);

  return (
    <View style={styles.screen}>
      <Segmented<Tab> options={TABS} value={tab} onChange={setTab} style={styles.tabs} />
      <View style={styles.body}>
        {tab === "overview" ? (
          <BudgetOverview
            today={today}
            onMonth={setMonth}
            onShowTransactions={() => setTab("transactions")}
          />
        ) : tab === "transactions" ? (
          <BudgetTransactions today={today} />
        ) : (
          <AdvisorList today={today} month={month} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  tabs: { marginHorizontal: spacing.lg, marginTop: spacing.sm, marginBottom: spacing.xs },
  body: { flex: 1 },
});
