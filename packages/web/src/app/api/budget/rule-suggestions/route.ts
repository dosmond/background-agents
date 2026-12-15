import { budgetRelay } from "@/lib/budget-relay";

export const { GET } = budgetRelay(() => "/rule-suggestions", "rule suggestions");
