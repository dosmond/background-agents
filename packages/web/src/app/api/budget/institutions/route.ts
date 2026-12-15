import { budgetRelay } from "@/lib/budget-relay";

export const { GET } = budgetRelay(() => "/institutions", "institutions");
