import { budgetRelay } from "@/lib/budget-relay";

export const { GET, PATCH } = budgetRelay(
  ({ id }: { id: string }) => `/recurring/${encodeURIComponent(id)}`,
  "recurring payment"
);
