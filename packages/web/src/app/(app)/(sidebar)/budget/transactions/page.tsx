"use client";

import { Suspense } from "react";
import { BudgetPage } from "@/components/budget/budget-page";
import { BudgetTransactions } from "@/components/budget/transactions/budget-transactions";
import { useNow } from "@/hooks/use-now";
import { localIsoDate } from "@/lib/budget-format";

export default function BudgetTransactionsPage() {
  const today = localIsoDate(new Date(useNow()));
  return (
    <BudgetPage>
      {/* The page reads its filters from the address. */}
      <Suspense fallback={null}>
        <BudgetTransactions today={today} />
      </Suspense>
    </BudgetPage>
  );
}
