/**
 * Public sandbox backend helpers for the web app.
 */

import {
  isSandboxProviderName,
  type SandboxProviderName,
} from "@open-inspect/shared/types/integrations";

export type PublicSandboxProvider = SandboxProviderName;

export function getPublicSandboxProvider(): PublicSandboxProvider {
  const rawValue = process.env.NEXT_PUBLIC_SANDBOX_PROVIDER ?? process.env.SANDBOX_PROVIDER;
  if (!rawValue || rawValue.trim() === "") {
    return "modal";
  }

  const value = rawValue.trim().toLowerCase();
  if (isSandboxProviderName(value)) {
    return value;
  }

  throw new Error(`Invalid sandbox provider: ${rawValue}`);
}
