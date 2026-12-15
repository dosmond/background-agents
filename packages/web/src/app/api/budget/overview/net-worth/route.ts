import { BUDGET_RANGE_QUERY, budgetRelay } from "@/lib/budget-relay";

export const { GET } = budgetRelay(() => "/overview/net-worth", "net-worth", BUDGET_RANGE_QUERY);
