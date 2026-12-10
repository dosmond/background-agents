import * as SecureStore from "expo-secure-store";
import { useEffect, useState } from "react";

import { ApiError } from "./api";
import type { SandboxBackend } from "./api-types";

const STORAGE_KEY = "openinspect.sandboxBackend";

/** Where new sessions run, remembered between sessions. */
export function useSandboxBackendChoice(): [SandboxBackend, (next: SandboxBackend) => void] {
  const [backend, setBackend] = useState<SandboxBackend>("cloud");

  useEffect(() => {
    SecureStore.getItemAsync(STORAGE_KEY)
      .then((saved) => {
        if (saved === "local") setBackend("local");
      })
      .catch(() => {
        // Nothing saved that can be read; the default stands.
      });
  }, []);

  const select = (next: SandboxBackend) => {
    setBackend(next);
    SecureStore.setItemAsync(STORAGE_KEY, next).catch(() => {
      // The choice still applies to this session.
    });
  };

  return [backend, select];
}

/** Why a session could not be started, in words that say what to do about it. */
export function createSessionErrorMessage(cause: unknown, backend: SandboxBackend): string {
  // A sign-in from before the app could start sessions on a Mac lacks the permission.
  if (
    backend === "local" &&
    cause instanceof ApiError &&
    cause.status === 403 &&
    /sandbox access/i.test(cause.message)
  ) {
    return "To start sessions on your Mac, sign out in Settings and sign in again.";
  }
  return cause instanceof Error ? cause.message : "Could not start the session";
}
