"use client";

import { Suspense } from "react";
import { BudgetPage } from "@/components/budget/budget-page";
import { BudgetRecurring } from "@/components/budget/recurring/budget-recurring";
import { useNow } from "@/hooks/use-now";
import { localIsoDate } from "@/lib/budget-format";

export default function BudgetRecurringPage() {
  const today = localIsoDate(new Date(useNow()));
  return (
    <BudgetPage>
      {/* The page reads the open payment from the address. */}
      <Suspense fallback={null}>
        <BudgetRecurring today={today} />
      </Suspense>
    </BudgetPage>
  );
}
