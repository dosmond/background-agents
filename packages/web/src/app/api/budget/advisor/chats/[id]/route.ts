import { budgetRelay } from "@/lib/budget-relay";

export const { GET, DELETE } = budgetRelay(
  ({ id }: { id: string }) => `/advisor/chats/${encodeURIComponent(id)}`,
  "advisor chat"
);
