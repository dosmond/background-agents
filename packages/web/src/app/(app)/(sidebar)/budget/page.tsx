"use client";

import { BudgetPage } from "@/components/budget/budget-page";
import { BudgetOverview } from "@/components/budget/overview/budget-overview";
import { useNow } from "@/hooks/use-now";
import { localIsoDate } from "@/lib/budget-format";
import { overviewNote } from "@/lib/budget-overview";

export default function BudgetOverviewPage() {
  const today = localIsoDate(new Date(useNow()));
  return (
    <BudgetPage note={overviewNote(today)}>
      <BudgetOverview today={today} />
    </BudgetPage>
  );
}
