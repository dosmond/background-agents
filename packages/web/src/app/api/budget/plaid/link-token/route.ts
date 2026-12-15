import { budgetRelay } from "@/lib/budget-relay";

export const { POST } = budgetRelay(() => "/plaid/link-token", "link token");
