"use client";

import { use } from "react";
import { AdvisorChat } from "@/components/budget/advisor/advisor-chat";
import { ADVISOR_MAIN_CLASS } from "@/components/budget/advisor/advisor-layout";
import { BudgetPage } from "@/components/budget/budget-page";
import { useNow } from "@/hooks/use-now";
import { localIsoDate } from "@/lib/budget-format";

export default function BudgetAdvisorChatPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const today = localIsoDate(new Date(useNow()));
  return (
    <BudgetPage className={ADVISOR_MAIN_CLASS}>
      <AdvisorChat key={id} id={id} today={today} />
    </BudgetPage>
  );
}
