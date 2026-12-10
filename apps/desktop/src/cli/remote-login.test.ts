import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { finishRemoteLogin, startRemoteLogin } from "./login";

const ORIGIN = "https://a.example";
const CONFIG = {
  appName: "A",
  controlPlaneUrl: "https://cp.example",
  clientId: `${ORIGIN}/native-auth/cli/client.json`,
  redirectUri: "http://127.0.0.1/callback",
  remoteRedirectUri: `${ORIGIN}/native-auth/cli/callback`,
  authorizationEndpoint: `${ORIGIN}/oauth/authorize`,
  tokenEndpoint: `${ORIGIN}/oauth/token`,
  scope: "sessions.read",
};

const pendingFile = () =>
  path.join(mkdtempSync(path.join(os.tmpdir(), "danstack-remote-")), "pending.json");

afterEach(() => vi.unstubAllGlobals());

function stubFetch(tokenBodies: unknown[] = []) {
  const calls: { url: string; body?: string }[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body as string | undefined });
    if (url.endsWith("/native-auth/cli/config")) return Response.json(CONFIG);
    return Response.json(tokenBodies.shift() ?? { access_token: "oi_pat_new" });
  });
  return calls;
}

describe("remote sign-in", () => {
  it("links to approval with the page redirect, and keeps the verifier on this computer only", async () => {
    stubFetch();
    const file = pendingFile();
    const url = new URL(await startRemoteLogin(ORIGIN, file));
    expect(url.searchParams.get("redirect_uri")).toBe(CONFIG.remoteRedirectUri);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const saved = JSON.parse(readFileSync(file, "utf8")) as { verifier: string };
    expect(url.toString()).not.toContain(saved.verifier);
  });

  it("exchanges the code with the saved verifier, once", async () => {
    const calls = stubFetch();
    const file = pendingFile();
    await startRemoteLogin(ORIGIN, file);
    const { verifier } = JSON.parse(readFileSync(file, "utf8")) as { verifier: string };
    const credentials = await finishRemoteLogin(" the-code \n", file);
    expect(credentials).toEqual({
      webOrigin: ORIGIN,
      controlPlaneUrl: CONFIG.controlPlaneUrl,
      appName: "A",
      token: "oi_pat_new",
    });
    const exchange = new URLSearchParams(calls.at(-1)?.body);
    expect(exchange.get("code")).toBe("the-code");
    expect(exchange.get("code_verifier")).toBe(verifier);
    expect(exchange.get("redirect_uri")).toBe(CONFIG.remoteRedirectUri);
    expect(existsSync(file)).toBe(false);
    await expect(finishRemoteLogin("again", file)).rejects.toThrow(/No sign-in is waiting/);
  });

  it("asks only for the settings scopes on an admin sign-in, and marks its token", async () => {
    stubFetch([{ access_token: "oi_pat_admin", expires_in: 86_400 }]);
    const file = pendingFile();
    const url = new URL(await startRemoteLogin(ORIGIN, file, { admin: true }));
    expect(url.searchParams.get("scope")).toBe("integrations.read integrations.manage");
    const before = Date.now();
    const credentials = await finishRemoteLogin("code", file);
    expect(credentials).toMatchObject({ token: "oi_pat_admin", admin: true });
    expect(credentials.expiresAt).toBeGreaterThanOrEqual(before + 86_400_000);
  });

  it("refuses an expired sign-in", async () => {
    stubFetch();
    const file = pendingFile();
    await startRemoteLogin(ORIGIN, file);
    const saved = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    writeFileSync(file, JSON.stringify({ ...saved, expiresAt: Date.now() - 1 }));
    await expect(finishRemoteLogin("code", file)).rejects.toThrow(/expired/);
  });

  it("reports a server that can't sign in remotely", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ ...CONFIG, remoteRedirectUri: undefined }));
    await expect(startRemoteLogin(ORIGIN, pendingFile())).rejects.toThrow(/another device/);
  });

  it("passes on the server's reason when the code is refused", async () => {
    vi.stubGlobal("fetch", async (url: string) =>
      url.endsWith("/config")
        ? Response.json(CONFIG)
        : Response.json(
            { error: "invalid_grant", error_description: "The code was already used" },
            { status: 400 }
          )
    );
    const file = pendingFile();
    await startRemoteLogin(ORIGIN, file);
    await expect(finishRemoteLogin("code", file)).rejects.toThrow("The code was already used");
  });
});
