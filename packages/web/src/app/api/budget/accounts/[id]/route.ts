import { budgetRelay } from "@/lib/budget-relay";

export const { PATCH } = budgetRelay(
  ({ id }: { id: string }) => `/accounts/${encodeURIComponent(id)}`,
  "account"
);
