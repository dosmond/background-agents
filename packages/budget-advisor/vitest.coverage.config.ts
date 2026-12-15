import { defineConfig } from "vitest/config";
import { coverageExclusions, coverageThresholds } from "../../scripts/coverage-policy";

// Coverage over the unit and workerd integration tests together. Istanbul, because V8
// coverage cannot see inside workerd.
export default defineConfig({
  test: {
    projects: [
      { extends: "./vitest.config.ts", test: { name: "unit" } },
      { extends: "./vitest.integration.config.ts", test: { name: "integration" } },
    ],
    coverage: {
      provider: "istanbul",
      reporter: ["text", "json", "json-summary"],
      reportsDirectory: "./coverage",
      include: ["src/**/*.ts"],
      exclude: coverageExclusions("budget-advisor"),
      thresholds: coverageThresholds("budget-advisor"),
    },
  },
});
