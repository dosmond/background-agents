import { budgetRelay } from "@/lib/budget-relay";

export const { GET, PATCH } = budgetRelay(
  ({ id }: { id: string }) => `/transactions/${encodeURIComponent(id)}`,
  "transaction"
);
