import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { readAdminCredentials, readCredentials, writeCredentials } from "./config";
import { formatResources, parseResourceValue, withResources } from "./settings";

describe("sandbox resource flags", () => {
  it("reads numbers, and default as clearing the field", () => {
    expect(parseResourceValue("cpu", "1")).toBe(1);
    expect(parseResourceValue("cpu", "0.5")).toBe(0.5);
    expect(parseResourceValue("memory", "2048")).toBe(2048);
    expect(parseResourceValue("memory-limit", "Default")).toBeNull();
  });

  it.each([
    ["cpu", "0"],
    ["cpu", "-1"],
    ["cpu", "lots"],
    ["memory", "1.5"],
  ] as const)("refuses --%s %s", (flag, value) => {
    expect(() => parseResourceValue(flag, value)).toThrow(`--${flag}`);
  });

  it("changes only the named fields and keeps every other setting", () => {
    const current = {
      defaults: { tunnelPorts: [3000], cpuCores: 4, memoryLimitMib: 8192 },
      enabledRepos: ["a/b"],
    };
    expect(withResources(current, { cpu: 1, memory: 2048, "memory-limit": null })).toEqual({
      defaults: { tunnelPorts: [3000], cpuCores: 1, memoryMib: 2048, memoryLimitMib: null },
      enabledRepos: ["a/b"],
    });
    expect(withResources(null, { cpu: 1 })).toEqual({ defaults: { cpuCores: 1 } });
  });

  it("lists each field, with default where none is set", () => {
    expect(formatResources({ defaults: { cpuCores: 1, memoryMib: 2048 } })).toBe(
      [
        "CPU request: 1 cores",
        "Memory request: 2048 MiB",
        "CPU limit: default",
        "Memory limit: default",
      ].join("\n")
    );
  });
});

describe("admin sign-in file", () => {
  const file = () => path.join(mkdtempSync(path.join(os.tmpdir(), "danstack-admin-")), "a.json");
  const base = { webOrigin: "https://a", controlPlaneUrl: "https://cp", appName: "A", token: "t" };

  it("keeps the admin mark and expiry", () => {
    const f = file();
    writeCredentials({ ...base, admin: true, expiresAt: 123 }, f);
    expect(readCredentials(f)).toEqual({ ...base, admin: true, expiresAt: 123 });
  });

  it("reads as signed out once expired, and deletes the file", () => {
    const f = file();
    writeCredentials({ ...base, admin: true, expiresAt: 1_000 }, f);
    expect(readAdminCredentials(f, 999)).not.toBeNull();
    expect(readAdminCredentials(f, 1_000)).toBeNull();
    expect(readCredentials(f)).toBeNull();
  });
});
