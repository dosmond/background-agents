/**
 * `danstack settings sandbox`: read and change the CPU and memory every cloud sandbox reserves,
 * the same fields as Settings → Sandbox → Resources in the web app.
 */
import type { IntegrationSettings } from "./api";

/** The resource fields, keyed by the flag that sets each. */
export const RESOURCE_FLAGS = {
  cpu: { key: "cpuCores", label: "CPU request", unit: "cores", integer: false },
  memory: { key: "memoryMib", label: "Memory request", unit: "MiB", integer: true },
  "cpu-limit": { key: "cpuLimitCores", label: "CPU limit", unit: "cores", integer: false },
  "memory-limit": { key: "memoryLimitMib", label: "Memory limit", unit: "MiB", integer: true },
} as const;

export type ResourceFlag = keyof typeof RESOURCE_FLAGS;

/** What a flag's value sets: a number, or null for "default", which clears the field. */
export function parseResourceValue(flag: ResourceFlag, raw: string): number | null {
  const value = raw.trim().toLowerCase();
  if (value === "default") return null;
  const { integer, unit } = RESOURCE_FLAGS[flag];
  const number = Number(value);
  if (!/^\d*\.?\d+$/.test(value) || !Number.isFinite(number) || number <= 0) {
    throw new Error(`--${flag} must be a positive number of ${unit}, or "default"`);
  }
  if (integer && !Number.isInteger(number)) {
    throw new Error(`--${flag} must be a whole number of ${unit}`);
  }
  return number;
}

/**
 * The settings with the given resource fields changed and everything else kept, since a write
 * replaces the integration's settings whole.
 */
export function withResources(
  settings: IntegrationSettings | null,
  changes: Partial<Record<ResourceFlag, number | null>>
): IntegrationSettings {
  const defaults: Record<string, unknown> = { ...(settings?.defaults ?? {}) };
  for (const [flag, value] of Object.entries(changes) as [ResourceFlag, number | null][]) {
    defaults[RESOURCE_FLAGS[flag].key] = value;
  }
  return { ...(settings ?? {}), defaults };
}

/** One line per resource field, "default" where none is set. */
export function formatResources(settings: IntegrationSettings | null): string {
  const defaults = settings?.defaults ?? {};
  return Object.values(RESOURCE_FLAGS)
    .map(({ key, label, unit }) => {
      const value = defaults[key];
      return `${label}: ${typeof value === "number" ? `${value} ${unit}` : "default"}`;
    })
    .join("\n");
}
