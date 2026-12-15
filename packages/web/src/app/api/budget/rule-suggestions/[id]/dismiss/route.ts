import { budgetRelay } from "@/lib/budget-relay";

export const { POST } = budgetRelay(
  ({ id }: { id: string }) => `/rule-suggestions/${encodeURIComponent(id)}/dismiss`,
  "rule suggestion"
);
