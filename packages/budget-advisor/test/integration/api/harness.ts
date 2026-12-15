import { env } from "cloudflare:test";
import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import { createBudgetApi } from "../../../src/app";
import type { BudgetDeps, SyncMessage } from "../../../src/deps";
import { createWebhookVerifier } from "../../../src/plaid-webhook";
import type { PlaidEnvironment } from "../../../src/plaid/client";
import { fakePlaid, type FakePlaid, type FakePlaidScript } from "../fake-plaid";

export const NOW = new Date("2026-03-20T12:00:00Z");
const NOW_SECONDS = Math.floor(NOW.getTime() / 1000);

type SigningKey = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

const webhook = await generateKeyPair("ES256");
const otherWebhook = await generateKeyPair("ES256");

export const WEBHOOK_KEY_ID = "webhook-key-1";
export const webhookPublicJwk = {
  ...(await exportJWK(webhook.publicKey)),
  alg: "ES256",
  use: "sig",
  kid: WEBHOOK_KEY_ID,
  expired_at: null,
} as JWK;

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export interface WebhookSignatureOptions {
  /** Seconds before `NOW` that the webhook was signed. */
  ageSeconds?: number;
  wrongKey?: boolean;
  /** Sign a different body from the one sent. */
  signedBody?: string;
  algorithm?: "ES256" | "HS256";
}

/** The `Plaid-Verification` header Plaid would send for this body. */
export async function webhookSignature(
  body: string,
  options: WebhookSignatureOptions = {}
): Promise<string> {
  const algorithm = options.algorithm ?? "ES256";
  const key: SigningKey | Uint8Array =
    algorithm === "HS256"
      ? new TextEncoder().encode("a-shared-secret-of-sufficient-length")
      : options.wrongKey
        ? otherWebhook.privateKey
        : webhook.privateKey;
  return new SignJWT({ request_body_sha256: await sha256Hex(options.signedBody ?? body) })
    .setProtectedHeader({ alg: algorithm, kid: WEBHOOK_KEY_ID })
    .setIssuedAt(NOW_SECONDS - (options.ageSeconds ?? 5))
    .sign(key);
}

export interface TestApp {
  plaid: FakePlaid;
  /** Messages the app put on the sync queue. */
  queued: SyncMessage[];
  /** A request to the API, as the host forwards it after its own sign-in check. */
  api(path: string, init?: RequestInit): Promise<Response>;
  /** A signed Plaid webhook. */
  webhook(payload: unknown, options?: WebhookSignatureOptions): Promise<Response>;
}

export interface TestAppOptions {
  /** Run as a host with no Plaid settings. */
  withoutPlaid?: boolean;
  /** Defaults to the sandbox. */
  plaidEnvironment?: PlaidEnvironment;
}

export function testApp(script: FakePlaidScript = {}, options: TestAppOptions = {}): TestApp {
  const plaid = fakePlaid({ webhookKey: webhookPublicJwk, ...script });
  const queued: SyncMessage[] = [];
  const deps: BudgetDeps = {
    db: env.DB,
    plaid: options.withoutPlaid
      ? null
      : {
          client: plaid.client,
          environment: options.plaidEnvironment ?? "sandbox",
          tokenEncryptionKey: env.TEST_TOKEN_ENCRYPTION_KEY,
        },
    async enqueueSync(message) {
      queued.push(message);
    },
    verifyWebhook: createWebhookVerifier(),
    now: () => NOW,
  };
  const app = createBudgetApi();
  const api = async (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (init.body !== undefined && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    return app.request(`https://control-plane.test${path}`, { ...init, headers }, deps);
  };

  return {
    plaid,
    queued,
    api,
    async webhook(payload, options) {
      const body = typeof payload === "string" ? payload : JSON.stringify(payload);
      return api("/budget/webhooks/plaid", {
        method: "POST",
        headers: { "Plaid-Verification": await webhookSignature(body, options) },
        body,
      });
    },
  };
}

export function json(body: unknown): { method: string; body: string } {
  return { method: "POST", body: JSON.stringify(body) };
}
