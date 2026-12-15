import { budgetRelay } from "@/lib/budget-relay";

export const { GET, POST } = budgetRelay(() => "/advisor/chats", "advisor chats");
