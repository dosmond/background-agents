import { budgetRelay } from "@/lib/budget-relay";

export const { POST } = budgetRelay(
  ({ id }: { id: string }) => `/institutions/${encodeURIComponent(id)}/sandbox/reset-login`,
  "sandbox sign-in reset"
);
