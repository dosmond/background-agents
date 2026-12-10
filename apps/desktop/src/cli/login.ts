/**
 * Browser sign-in for the command-line tool: OAuth with PKCE against the deployment's own
 * authorization server, receiving the code on a loopback listener (RFC 8252). The token it gets is
 * an ordinary personal access token, listed and revocable in Settings → Access tokens.
 */
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { API_REQUEST_TIMEOUT_MS } from "./api";
import { writePrivateFile, type Credentials } from "./config";

/** How long to wait for the person to finish signing in in the browser. */
export const LOGIN_TIMEOUT_MS = 5 * 60_000;

/** What the web app's `/native-auth/cli/config` returns. */
export interface CliAuthConfig {
  appName: string;
  controlPlaneUrl: string;
  clientId: string;
  redirectUri: string;
  /** For approving on another device. Absent on deployments from before it existed. */
  remoteRedirectUri?: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  scope: string;
}

/**
 * What an admin sign-in asks for, and nothing else: reading and changing integration settings.
 * The server lets a token hold `integrations.manage` for a day at most.
 */
export const ADMIN_SCOPES = ["integrations.read", "integrations.manage"] as const;

/** The sign-in settings asking for the admin scopes instead of the everyday grant. */
export function withAdminScope(config: CliAuthConfig): CliAuthConfig {
  return { ...config, scope: ADMIN_SCOPES.join(" ") };
}

export async function fetchCliAuthConfig(webOrigin: string): Promise<CliAuthConfig> {
  const response = await fetch(`${webOrigin}/native-auth/cli/config`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(API_REQUEST_TIMEOUT_MS),
  });
  if (response.status === 404) {
    throw new Error(
      `${webOrigin} does not support command-line sign-in yet. Deploy the web app from this repository first.`
    );
  }
  if (!response.ok) throw new Error(`Could not read sign-in settings (${response.status})`);
  return (await response.json()) as CliAuthConfig;
}

const base64url = (bytes: Buffer) => bytes.toString("base64url");

export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = base64url(randomBytes(32));
  const challenge = base64url(createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
}

/** The authorization URL for a request whose code comes back to `redirectUri`. */
export function authorizationUrl(
  config: CliAuthConfig,
  redirectUri: string,
  pkceChallenge: string,
  state: string
): string {
  const url = new URL(config.authorizationEndpoint);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: redirectUri,
    code_challenge: pkceChallenge,
    code_challenge_method: "S256",
    state,
    scope: config.scope,
  }).toString();
  return url.toString();
}

/** The loopback address to receive the code at: the registered URI on the port we bound. */
export function loopbackRedirectUri(registered: string, port: number): string {
  const url = new URL(registered);
  url.port = String(port);
  return url.toString();
}

function openBrowser(url: string): void {
  const command =
    process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
  const child = spawn(command, [url], { stdio: "ignore", detached: true });
  child.on("error", () => undefined);
  child.unref();
}

const PAGE = (message: string) =>
  `<!doctype html><meta charset="utf-8"><title>Danstack AI</title><body style="font:15px system-ui;padding:48px;background:#111;color:#eee">${message}</body>`;

/** Wait on a loopback listener for the authorization response; resolve with its parameters. */
function receiveAuthorizationResponse(
  expectedPath: string,
  onListening: (port: number) => void
): Promise<URLSearchParams> {
  return new Promise((resolve, reject) => {
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (url.pathname !== expectedPath) {
        response.writeHead(404).end();
        return;
      }
      const failed = url.searchParams.has("error");
      response
        .writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
        .end(
          PAGE(
            failed
              ? "Sign-in didn't finish. You can close this tab and check the terminal."
              : "Signed in. You can close this tab and go back to the terminal."
          )
        );
      clearTimeout(timer);
      server.close();
      resolve(url.searchParams);
    });
    const timer = setTimeout(() => {
      server.close();
      reject(new Error("Sign-in timed out. Run `danstack login` again."));
    }, LOGIN_TIMEOUT_MS);
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => onListening((server.address() as AddressInfo).port));
  });
}

export async function loginWithBrowser(
  webOrigin: string,
  log: (line: string) => void,
  options: { admin?: boolean } = {}
): Promise<Credentials> {
  const fetched = await fetchCliAuthConfig(webOrigin);
  const config = options.admin ? withAdminScope(fetched) : fetched;
  const pkce = createPkcePair();
  const state = base64url(randomBytes(16));
  let redirectUri = "";
  const params = await receiveAuthorizationResponse(
    new URL(config.redirectUri).pathname,
    (port) => {
      redirectUri = loopbackRedirectUri(config.redirectUri, port);
      const url = authorizationUrl(config, redirectUri, pkce.challenge, state);
      log(
        `Opening your browser to sign in to ${config.appName}. If it doesn't open, visit:\n${url}`
      );
      log(
        `If the page says this app isn't allowed, a workspace Owner adds\n${config.clientId}\nin Settings → Access tokens, then run \`danstack login\` again.`
      );
      openBrowser(url);
    }
  );

  const error = params.get("error");
  if (error) {
    const description = params.get("error_description");
    if (error === "access_denied") throw new Error(description ?? "Sign-in was cancelled.");
    throw new Error(description ?? `Sign-in failed: ${error}`);
  }
  if (params.get("state") !== state) throw new Error("Sign-in returned an unexpected response.");
  const code = params.get("code");
  if (!code) throw new Error("Sign-in returned no authorization code.");

  return exchangeCode(webOrigin, config, code, redirectUri, pkce.verifier, options.admin);
}

async function exchangeCode(
  webOrigin: string,
  config: CliAuthConfig,
  code: string,
  redirectUri: string,
  verifier: string,
  admin = false
): Promise<Credentials> {
  const response = await fetch(config.tokenEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: config.clientId,
      code_verifier: verifier,
    }).toString(),
    signal: AbortSignal.timeout(API_REQUEST_TIMEOUT_MS),
  });
  const body = (await response.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!response.ok || !body.access_token) {
    throw new Error(body.error_description ?? body.error ?? "The server did not issue a token.");
  }
  return {
    webOrigin,
    controlPlaneUrl: config.controlPlaneUrl,
    appName: config.appName,
    token: body.access_token,
    ...(admin ? { admin: true as const } : {}),
    ...(typeof body.expires_in === "number"
      ? { expiresAt: Date.now() + body.expires_in * 1000 }
      : {}),
  };
}

/** How long a started remote sign-in waits for its code. */
export const REMOTE_LOGIN_TTL_MS = 10 * 60_000;

/** A remote sign-in waiting for the code: kept on this computer only, with the PKCE verifier. */
interface PendingLogin {
  webOrigin: string;
  config: CliAuthConfig;
  redirectUri: string;
  verifier: string;
  expiresAt: number;
  /** An admin sign-in (`danstack login --admin --remote`). */
  admin?: boolean;
}

/**
 * Step one of signing in from another device: returns the link to open there. Its approval page
 * shows a one-time code, which `finishRemoteLogin` exchanges using the verifier saved here.
 */
export async function startRemoteLogin(
  webOrigin: string,
  pendingFile: string,
  options: { admin?: boolean } = {}
): Promise<string> {
  const fetched = await fetchCliAuthConfig(webOrigin);
  const config = options.admin ? withAdminScope(fetched) : fetched;
  if (!config.remoteRedirectUri) {
    throw new Error(`${webOrigin} does not support signing in from another device yet.`);
  }
  const pkce = createPkcePair();
  const pending: PendingLogin = {
    webOrigin,
    config,
    redirectUri: config.remoteRedirectUri,
    verifier: pkce.verifier,
    expiresAt: Date.now() + REMOTE_LOGIN_TTL_MS,
    ...(options.admin ? { admin: true } : {}),
  };
  writePrivateFile(pendingFile, JSON.stringify(pending));
  return authorizationUrl(
    config,
    config.remoteRedirectUri,
    pkce.challenge,
    base64url(randomBytes(16))
  );
}

export async function finishRemoteLogin(code: string, pendingFile: string): Promise<Credentials> {
  let pending: PendingLogin;
  try {
    pending = JSON.parse(readFileSync(pendingFile, "utf8")) as PendingLogin;
  } catch {
    throw new Error("No sign-in is waiting for a code. Run `danstack login --remote` first.");
  }
  rmSync(pendingFile, { force: true });
  if (Date.now() > pending.expiresAt) {
    throw new Error("That sign-in expired. Run `danstack login --remote` again.");
  }
  return exchangeCode(
    pending.webOrigin,
    pending.config,
    code.trim(),
    pending.redirectUri,
    pending.verifier,
    pending.admin === true
  );
}

/** Sign in with a token the person created in Settings → Access tokens. */
export async function loginWithToken(webOrigin: string, token: string): Promise<Credentials> {
  const config = await fetchCliAuthConfig(webOrigin);
  return {
    webOrigin,
    controlPlaneUrl: config.controlPlaneUrl,
    appName: config.appName,
    token: token.trim(),
  };
}
