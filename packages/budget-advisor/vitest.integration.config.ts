import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { webcrypto } from "node:crypto";
import path from "node:path";
import { defineConfig } from "vitest/config";

function generateTestEncryptionKey(): string {
  return Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString("base64");
}

// Integration tests run inside workerd with a real D1 database. Each test file gets its own
// storage; within a file, tests share one database and clean it in `beforeEach`.
export default defineConfig({
  plugins: [
    cloudflareTest(async () => {
      const migrations = await readD1Migrations(path.resolve(import.meta.dirname, "migrations"));
      return {
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            TEST_TOKEN_ENCRYPTION_KEY: generateTestEncryptionKey(),
          },
        },
      };
    }),
  ],
  test: {
    include: ["test/integration/**/*.test.ts"],
    setupFiles: ["test/integration/apply-migrations.ts"],
  },
});
