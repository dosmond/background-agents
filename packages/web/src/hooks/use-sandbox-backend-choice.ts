"use client";

import { useEffect, useState } from "react";
import type { SandboxBackend } from "@open-inspect/shared/types/session-api";

/** What the desktop app's preload exposes to the deployment's page (apps/desktop/src/preload.ts). */
interface DesktopBridge {
  localSessions?: () => Promise<{ available: boolean }>;
}

const STORAGE_KEY = "openinspect.sandboxBackend";
/** The desktop app's computer checks in every few seconds; ask again about as often. */
const AVAILABILITY_POLL_MS = 10_000;

function desktopBridge(): DesktopBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { desktop?: DesktopBridge }).desktop;
}

function readSavedChoice(): SandboxBackend {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "local" ? "local" : "cloud";
  } catch {
    return "cloud";
  }
}

/**
 * Where a new session's sandbox runs. "This computer" is offered only in the desktop app, and
 * only while that computer is set up to run sessions; everywhere else sessions run in the cloud.
 */
export function useSandboxBackendChoice() {
  const [available, setAvailable] = useState(false);
  const [choice, setChoice] = useState<SandboxBackend>("cloud");

  useEffect(() => {
    const bridge = desktopBridge();
    if (!bridge?.localSessions) return;
    setChoice(readSavedChoice());
    let cancelled = false;
    const check = () =>
      bridge
        .localSessions?.()
        .then((result) => {
          if (!cancelled) setAvailable(result?.available === true);
        })
        .catch(() => {
          if (!cancelled) setAvailable(false);
        });
    void check();
    const timer = window.setInterval(check, AVAILABILITY_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const select = (next: SandboxBackend) => {
    setChoice(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // The choice still applies to this page.
    }
  };

  return {
    /** Whether to show the choice at all. */
    available,
    /** The effective backend: the saved choice only while this computer can run sessions. */
    backend: available ? choice : ("cloud" as SandboxBackend),
    select,
  };
}
