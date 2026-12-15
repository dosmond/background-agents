import { BUDGET_TRANSACTION_QUERY, budgetRelay } from "@/lib/budget-relay";

export const { GET } = budgetRelay(() => "/transactions", "transactions", BUDGET_TRANSACTION_QUERY);
