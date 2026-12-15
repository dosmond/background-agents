import { decodeProtectedHeader, importJWK, jwtVerify, type JWK } from "jose";
import { WEBHOOK_KEY_CACHE_TTL_MS, WEBHOOK_MAX_AGE_SECONDS } from "./constants";

interface WebhookVerifierDeps {
  /** Fetches Plaid's public key for a key id. */
  getKey: (keyId: string) => Promise<JWK>;
  now: () => Date;
}

export type WebhookVerifier = (
  signature: string | null | undefined,
  rawBody: string,
  deps: WebhookVerifierDeps
) => Promise<boolean>;

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

/**
 * Builds a verifier for Plaid webhooks. Plaid signs each webhook with a JWT in the
 * `Plaid-Verification` header: ES256, issued within the last few minutes, and carrying the
 * SHA-256 of the exact request body. Fetched keys are cached for a day.
 */
export function createWebhookVerifier(): WebhookVerifier {
  const cache = new Map<string, { key: JWK; fetchedAtMs: number }>();

  return async (signature, rawBody, deps) => {
    if (!signature) return false;
    try {
      const header = decodeProtectedHeader(signature);
      if (header.alg !== "ES256" || typeof header.kid !== "string") return false;

      const nowMs = deps.now().getTime();
      let cached = cache.get(header.kid);
      if (!cached || nowMs - cached.fetchedAtMs > WEBHOOK_KEY_CACHE_TTL_MS) {
        cached = { key: await deps.getKey(header.kid), fetchedAtMs: nowMs };
        cache.set(header.kid, cached);
      }
      // Plaid marks a retired key with a non-null `expired_at`.
      const expiredAt = (cached.key as { expired_at?: number | null }).expired_at;
      if (expiredAt !== null && expiredAt !== undefined) return false;

      const { payload } = await jwtVerify(signature, await importJWK(cached.key, "ES256"), {
        algorithms: ["ES256"],
        maxTokenAge: `${WEBHOOK_MAX_AGE_SECONDS}s`,
        currentDate: deps.now(),
      });
      const claimed = payload.request_body_sha256;
      return typeof claimed === "string" && constantTimeEqual(claimed, await sha256Hex(rawBody));
    } catch {
      return false;
    }
  };
}
