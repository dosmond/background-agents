import { budgetRelay } from "@/lib/budget-relay";

export const { POST } = budgetRelay(
  ({ id }: { id: string }) => `/institutions/${encodeURIComponent(id)}/sync`,
  "sync"
);
