import { BUDGET_RANGE_QUERY, budgetRelay } from "@/lib/budget-relay";

export const { GET } = budgetRelay(() => "/overview/cashflow", "cashflow", BUDGET_RANGE_QUERY);
