import { describe, expect, it } from "vitest";
import { DEFAULT_MIGRATIONS_DIR, readNodeHostSettings } from "./config";

describe("readNodeHostSettings", () => {
  it("runs Budget only when given its migrations, resolved like the others", () => {
    expect(readNodeHostSettings({ DATA_DIR: "data" })).not.toHaveProperty("budgetMigrationsDir");
    expect(
      readNodeHostSettings({ DATA_DIR: "data", BUDGET_MIGRATIONS_DIR: "" })
    ).not.toHaveProperty("budgetMigrationsDir");
    expect(
      readNodeHostSettings({ DATA_DIR: "data", BUDGET_MIGRATIONS_DIR: "budget/migrations" })
        .budgetMigrationsDir
    ).toBe(`${process.cwd()}/budget/migrations`);
  });

  it("requires DATA_DIR and defaults the rest", () => {
    expect(() => readNodeHostSettings({})).toThrow("DATA_DIR is required");
    const settings = readNodeHostSettings({ DATA_DIR: "/var/lib/oi" });
    expect(settings).toEqual({
      host: "0.0.0.0",
      port: 8787,
      dataDir: "/var/lib/oi",
      migrationsDir: DEFAULT_MIGRATIONS_DIR,
      shutdownTimeoutMs: 30_000,
    });
    expect(DEFAULT_MIGRATIONS_DIR.endsWith("/terraform/d1/migrations")).toBe(true);
  });

  it("reads the overrides and rejects a malformed number", () => {
    const settings = readNodeHostSettings({
      DATA_DIR: "data",
      HOST: "127.0.0.1",
      PORT: "9000",
      MIGRATIONS_DIR: "/srv/migrations",
      SHUTDOWN_TIMEOUT_MS: "5000",
    });
    expect(settings.host).toBe("127.0.0.1");
    expect(settings.port).toBe(9000);
    expect(settings.dataDir).toBe(`${process.cwd()}/data`);
    expect(settings.migrationsDir).toBe("/srv/migrations");
    expect(settings.shutdownTimeoutMs).toBe(5000);
    expect(settings.budgetMigrationsDir).toBeUndefined();
    expect(() => readNodeHostSettings({ DATA_DIR: "data", PORT: "80a" })).toThrow(
      "PORT must be a non-negative integer, got 80a"
    );
  });
});
