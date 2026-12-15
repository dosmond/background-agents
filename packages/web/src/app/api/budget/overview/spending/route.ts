import { BUDGET_RANGE_QUERY, budgetRelay } from "@/lib/budget-relay";

export const { GET } = budgetRelay(() => "/overview/spending", "spending", BUDGET_RANGE_QUERY);
