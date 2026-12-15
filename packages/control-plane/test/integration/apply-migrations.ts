import { applyD1Migrations, env } from "cloudflare:test";
import { connectNoopProvider } from "./connected-providers";

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
await applyD1Migrations(env.BUDGET_DB!, env.TEST_BUDGET_MIGRATIONS);
await connectNoopProvider();
