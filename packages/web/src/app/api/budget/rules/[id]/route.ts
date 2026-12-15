import { budgetRelay } from "@/lib/budget-relay";

export const { DELETE } = budgetRelay(
  ({ id }: { id: string }) => `/rules/${encodeURIComponent(id)}`,
  "rule"
);
