import { budgetRelay } from "@/lib/budget-relay";

export const { GET } = budgetRelay(() => "/overview/month", "month", ["month", "today"]);
