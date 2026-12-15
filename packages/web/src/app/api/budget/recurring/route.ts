import { budgetRelay } from "@/lib/budget-relay";

export const { GET } = budgetRelay(() => "/recurring", "recurring payments", ["today"]);
