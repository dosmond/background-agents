"use client";

import dynamic from "next/dynamic";
import { BudgetPage } from "@/components/budget/budget-page";

// It reads session storage and the address the bank returned to, which exist only in the browser.
const OAuthReturn = dynamic(
  () => import("@/components/budget/accounts/oauth-return").then((module) => module.OAuthReturn),
  { ssr: false }
);

export default function BudgetOAuthReturnPage() {
  return (
    <BudgetPage>
      <OAuthReturn />
    </BudgetPage>
  );
}
