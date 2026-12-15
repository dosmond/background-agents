import { defineConfig } from "vitest/config";

// Unit tests run in Node. The ledger, the API and the sync job are tested against a real D1
// database in workerd instead (vitest.integration.config.ts); vitest.coverage.config.ts
// measures both together.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
