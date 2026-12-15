import { budgetRelay } from "@/lib/budget-relay";

export const { POST } = budgetRelay(
  ({ id }: { id: string }) => `/advisor/chats/${encodeURIComponent(id)}/turns`,
  "advisor question"
);
