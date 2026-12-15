"use client";

import { AdvisorNewChat } from "@/components/budget/advisor/advisor-new-chat";
import { ADVISOR_MAIN_CLASS } from "@/components/budget/advisor/advisor-layout";
import { BudgetPage } from "@/components/budget/budget-page";
import { useNow } from "@/hooks/use-now";
import { localIsoDate } from "@/lib/budget-format";

export default function BudgetAdvisorPage() {
  const today = localIsoDate(new Date(useNow()));
  return (
    <BudgetPage className={ADVISOR_MAIN_CLASS}>
      <AdvisorNewChat today={today} />
    </BudgetPage>
  );
}
