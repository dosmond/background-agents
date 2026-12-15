import { budgetRelay } from "@/lib/budget-relay";

export const { POST } = budgetRelay(
  ({ id }: { id: string }) => `/recurring/alerts/${encodeURIComponent(id)}/dismiss`,
  "recurring alert"
);
