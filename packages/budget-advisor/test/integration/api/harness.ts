import { env } from "cloudflare:test";
import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import { createBudgetApi } from "../../../src/app";
import type { BudgetDeps, SyncMessage } from "../../../src/deps";
import { createWebhookVerifier } from "../../../src/plaid-webhook";
import type { RecurringAlertPush } from "../../../src/recurring/store";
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

/** A runner that records the turns it is given and answers nothing by itself. */
export interface FakeAdvisor {
  /** Advisor turns the runner was asked to answer. */
  started: Array<{ turnId: string; token: string }>;
  /** Agent runs the runner was asked to work on. */
  runs: Array<{ runId: string; token: string }>;
  /** What `credential()` returns. */
  credential: string | null;
  /** Make `startRun` throw. */
  failStart: boolean;
}

export interface TestApp {
  plaid: FakePlaid;
  advisor: FakeAdvisor;
  /** Messages the app put on the sync queue. */
  queued: SyncMessage[];
  /** Each batch of recurring alerts handed to the host to push. */
  pushes: RecurringAlertPush[][];
  /** Make `notify` throw. */
  failPush: boolean;
  /** The dependencies the app runs with, for calling jobs directly. */
  deps: BudgetDeps;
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
  /** Run as a host that cannot run the advisor. */
  withoutAdvisor?: boolean;
  /** Defaults to `NOW`. */
  now?: Date;
  /** Run as a host that cannot push. */
  withoutPush?: boolean;
}

export function testApp(script: FakePlaidScript = {}, options: TestAppOptions = {}): TestApp {
  const plaid = fakePlaid({ webhookKey: webhookPublicJwk, ...script });
  const queued: SyncMessage[] = [];
  const pushes: RecurringAlertPush[][] = [];
  const pushState = { fail: false };
  const advisor: FakeAdvisor = {
    started: [],
    runs: [],
    credential: "claude-setup-token",
    failStart: false,
  };
  const deps: BudgetDeps = {
    db: env.DB,
    plaid: options.withoutPlaid
      ? null
      : {
          client: plaid.client,
          environment: options.plaidEnvironment ?? "sandbox",
          tokenEncryptionKey: env.TEST_TOKEN_ENCRYPTION_KEY,
        },
    advisor: options.withoutAdvisor
      ? null
      : {
          model: "claude-test",
          async startRun({ runPath, token }) {
            if (advisor.failStart) throw new Error("runner down");
            const turn = /^\/budget\/advisor\/turns\/([^/]+)$/.exec(runPath);
            const run = /^\/budget\/agent-runs\/([^/]+)$/.exec(runPath);
            if (turn) advisor.started.push({ turnId: turn[1]!, token });
            else if (run) advisor.runs.push({ runId: run[1]!, token });
            else throw new Error(`Unexpected run path ${runPath}`);
          },
          async credential() {
            return advisor.credential;
          },
        },
    async enqueueSync(message) {
      queued.push(message);
    },
    verifyWebhook: createWebhookVerifier(),
    now: () => options.now ?? NOW,
  };
  if (!options.withoutPush) {
    deps.notify = async (batch) => {
      pushes.push([...batch]);
      if (pushState.fail) throw new Error("push service down");
    };
  }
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
    advisor,
    queued,
    pushes,
    get failPush() {
      return pushState.fail;
    },
    set failPush(value: boolean) {
      pushState.fail = value;
    },
    deps,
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
