import * as SecureStore from "expo-secure-store";
import { useEffect, useRef, useState } from "react";

import { ApiError, type Api } from "./api";
import type { SandboxBackend } from "./api-types";

const STORAGE_KEY = "openinspect.sandboxBackend";
/** The Mac checks in every few seconds; ask again about as often. */
const MAC_STATUS_POLL_MS = 10_000;

/** Where new sessions run, remembered between sessions. */
export function useSandboxBackendChoice(): [SandboxBackend, (next: SandboxBackend) => void] {
  const [backend, setBackend] = useState<SandboxBackend>("cloud");
  const chosen = useRef(false);

  useEffect(() => {
    SecureStore.getItemAsync(STORAGE_KEY)
      .then((saved) => {
        // A tap made while this was loading wins over what was saved.
        if (saved === "local" && !chosen.current) setBackend("local");
      })
      .catch(() => {
        // Nothing saved that can be read; the default stands.
      });
  }, []);

  const select = (next: SandboxBackend) => {
    chosen.current = true;
    setBackend(next);
    SecureStore.setItemAsync(STORAGE_KEY, next).catch(() => {
      // The choice still applies to this session.
    });
  };

  return [backend, select];
}

/** Whether the Mac is ready to run a session, or null while that is unknown. */
export function useMacOnline(api: Api): boolean | null {
  const [online, setOnline] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    const check = () =>
      api
        .getLocalHostStatus()
        .then((status) => {
          if (!cancelled) setOnline(status.online);
        })
        .catch(() => {
          // Not knowing should not stop anyone: the session itself reports an offline Mac.
          if (!cancelled) setOnline(null);
        });
    void check();
    const timer = setInterval(check, MAC_STATUS_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [api]);

  return online;
}

/** Why a session could not be started, in words that say what to do about it. */
export function createSessionErrorMessage(cause: unknown, backend: SandboxBackend): string {
  // A sign-in from before the app could start sessions on a Mac lacks the permission.
  if (
    backend === "local" &&
    cause instanceof ApiError &&
    cause.code === "local_start_not_allowed"
  ) {
    return "To start sessions on your Mac, sign out in Settings and sign in again.";
  }
  return cause instanceof Error ? cause.message : "Could not start the session";
}
