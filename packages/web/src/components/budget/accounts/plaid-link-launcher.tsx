"use client";

import { useEffect } from "react";
import { usePlaidLink } from "react-plaid-link";

/** Opens Plaid Link as soon as it is ready. Renders nothing itself. */
export function PlaidLinkLauncher({
  token,
  receivedRedirectUri,
  onSuccess,
  onExit,
}: {
  token: string;
  /** Set when resuming after a bank's OAuth sign-in sent the browser back to the app. */
  receivedRedirectUri?: string;
  onSuccess: (publicToken: string | null, institutionName: string | null) => void;
  onExit: () => void;
}) {
  const { open, ready } = usePlaidLink({
    token,
    receivedRedirectUri,
    onSuccess: (publicToken, metadata) =>
      onSuccess(publicToken, metadata.institution?.name ?? null),
    onExit: () => onExit(),
  });
  useEffect(() => {
    if (ready) open();
  }, [ready, open]);
  return null;
}
