import { budgetRelay } from "@/lib/budget-relay";

export const { DELETE } = budgetRelay(
  ({ id }: { id: string }) => `/institutions/${encodeURIComponent(id)}`,
  "institution",
  ["keepHistory"]
);
