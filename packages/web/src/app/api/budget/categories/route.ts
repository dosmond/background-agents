import { budgetRelay } from "@/lib/budget-relay";

export const { GET, POST } = budgetRelay(() => "/categories", "categories");
