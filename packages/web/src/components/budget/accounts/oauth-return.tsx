"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ErrorBanner } from "@/components/ui/error-banner";
import { useBudgetActions } from "@/hooks/use-budget";
import { clearPendingLink, finishLink, loadPendingLink } from "@/lib/budget-pending-link";
import { PlaidLinkLauncher } from "./plaid-link-launcher";

const ACCOUNTS_HREF = "/budget/accounts";

/**
 * Where a bank sends the browser back after its own sign-in page. Link reopens with the address the
 * bank returned to, and carries on from where it left off. It reads the browser's session storage
 * and address, so it renders only in the browser.
 */
export function OAuthReturn() {
  const router = useRouter();
  const actions = useBudgetActions();
  const [pending] = useState(loadPendingLink);
  const [failure, setFailure] = useState<string | null>(null);

  if (!pending) {
    return (
      <p className="text-sm/6 text-muted-foreground">
        This sign-in can no longer be resumed.{" "}
        <Link href={ACCOUNTS_HREF} className="font-medium text-accent hover:underline">
          Start again from Accounts
        </Link>
      </p>
    );
  }
  if (failure) {
    return (
      <div className="flex flex-col gap-4">
        <ErrorBanner role="alert">{failure}</ErrorBanner>
        <Link href={ACCOUNTS_HREF} className="text-sm/6 font-medium text-accent hover:underline">
          Back to Accounts
        </Link>
      </div>
    );
  }

  return (
    <>
      <p role="status" className="text-sm/6 text-muted-foreground">
        Finishing the sign-in with your bank…
      </p>
      <PlaidLinkLauncher
        token={pending.linkToken}
        receivedRedirectUri={window.location.href}
        onSuccess={(publicToken, institutionName) => {
          clearPendingLink();
          finishLink(pending, publicToken, institutionName, actions).then(
            () => router.replace(ACCOUNTS_HREF),
            (caught: unknown) =>
              setFailure(
                caught instanceof Error ? caught.message : "Budget could not finish connecting"
              )
          );
        }}
        onExit={() => {
          clearPendingLink();
          router.replace(ACCOUNTS_HREF);
        }}
      />
    </>
  );
}
