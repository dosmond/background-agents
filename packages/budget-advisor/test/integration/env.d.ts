import type { D1Migration } from "cloudflare:test";

declare global {
  namespace Cloudflare {
    // `env` from "cloudflare:test" is typed as `Cloudflare.Env`: the bindings set up by
    // wrangler.jsonc and vitest.integration.config.ts.
    interface Env {
      DB: D1Database;
      TEST_MIGRATIONS: D1Migration[];
      /** Base64 of 32 random bytes, made fresh for each run. */
      TEST_TOKEN_ENCRYPTION_KEY: string;
    }
  }
}
