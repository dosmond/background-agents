/**
 * Integration tests for POST /sessions/:id/sandbox-secrets, which the agent's `refresh-secrets`
 * tool calls to take secrets added or changed since its sandbox started.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { env, SELF } from "cloudflare:test";
import { SERVICE_NAMES } from "@open-inspect/shared/service-auth";
import { GlobalSecretsStore } from "../../src/db/global-secrets";
import { cleanD1Tables } from "./cleanup";
import { initNamedSession, seedSandboxAuth, serviceFetch } from "./helpers";

const KEY = () => env.REPO_SECRETS_ENCRYPTION_KEY as string;

async function setupSession(): Promise<{ sessionName: string; sandboxToken: string }> {
  const sessionName = `sandbox-secrets-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
  const { stub } = await initNamedSession(sessionName, { repoOwner: "acme", repoName: "web" });
  const sandboxToken = `sb-tok-${sessionName}`;
  await seedSandboxAuth(stub, { authToken: sandboxToken, sandboxId: `sb-${Date.now()}` });
  return { sessionName, sandboxToken };
}

function refresh(sessionName: string, token?: string): Promise<Response> {
  return SELF.fetch(`https://test.local/sessions/${sessionName}/sandbox-secrets`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
}

describe("POST /sessions/:id/sandbox-secrets", () => {
  beforeEach(cleanD1Tables);
  afterEach(cleanD1Tables);

  it("returns the session's current secrets, withholding model provider credentials", async () => {
    const store = new GlobalSecretsStore(env.DB, KEY());
    await store.setSecrets({
      DATABASE_URL: "postgres://one",
      ANTHROPIC_BASE_URL: "https://gateway.example",
    });
    const { sessionName, sandboxToken } = await setupSession();

    const first = await refresh(sessionName, sandboxToken);
    expect(first.status).toBe(200);
    expect(first.headers.get("Cache-Control")).toContain("no-store");
    expect(await first.json()).toEqual({
      secrets: { DATABASE_URL: "postgres://one" },
      withheld: ["ANTHROPIC_BASE_URL"],
    });

    // A secret changed or added after the sandbox started reaches it on the next refresh.
    await store.setSecrets({ DATABASE_URL: "postgres://two", STRIPE_KEY: "sk_test" });
    const second = await refresh(sessionName, sandboxToken);
    expect(await second.json()).toEqual({
      secrets: { DATABASE_URL: "postgres://two", STRIPE_KEY: "sk_test" },
      withheld: ["ANTHROPIC_BASE_URL"],
    });
  });

  it("requires the session's own sandbox token", async () => {
    const { sessionName } = await setupSession();
    const other = await setupSession();

    expect((await refresh(sessionName)).status).toBe(401);
    expect((await refresh(sessionName, "not-the-real-token")).status).toBe(401);
    expect((await refresh(sessionName, other.sandboxToken)).status).toBe(401);

    for (const service of SERVICE_NAMES) {
      const rejected = await serviceFetch(
        `https://test.local/sessions/${sessionName}/sandbox-secrets`,
        { method: "POST", service }
      );
      expect(rejected.status, service).toBe(401);
      expect(await rejected.json(), service).not.toHaveProperty("secrets");
    }
  });
});
