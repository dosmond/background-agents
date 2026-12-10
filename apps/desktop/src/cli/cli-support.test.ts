import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { CLI_SHIM_MARKER, cliShim, installCli } from "../cli-install";
import { defaultHarness, parseRepo } from "./args";
import { normalizeOrigin, readCredentials, writeCredentials } from "./config";
import { authorizationUrl, createPkcePair, loopbackRedirectUri } from "./login";
import { createHash } from "node:crypto";

const tmp = () => mkdtempSync(path.join(os.tmpdir(), "danstack-cli-"));

describe("parseRepo", () => {
  it("splits on the last slash so nested owners keep their path", () => {
    expect(parseRepo("o/r")).toEqual({ repoOwner: "o", repoName: "r" });
    expect(parseRepo("group/sub/r")).toEqual({ repoOwner: "group/sub", repoName: "r" });
  });

  it("refuses values without both parts", () => {
    for (const bad of ["r", "/r", "o/"]) expect(() => parseRepo(bad)).toThrow(/owner\/name/);
  });
});

describe("defaultHarness", () => {
  it("uses Claude Agent unless the model is from another provider", () => {
    expect(defaultHarness(undefined)).toBe("claude");
    expect(defaultHarness("anthropic/claude-sonnet-5-5")).toBe("claude");
    expect(defaultHarness("openai/gpt-5.4")).toBe("opencode");
  });
});

describe("credentials", () => {
  it("round-trips and is readable by this user only", () => {
    const file = path.join(tmp(), "cli", "credentials.json");
    const credentials = {
      webOrigin: "https://a.example",
      controlPlaneUrl: "https://cp.example",
      appName: "A",
      token: "oi_pat_x",
    };
    writeCredentials(credentials, file);
    expect(readCredentials(file)).toEqual(credentials);
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("treats a missing or malformed file as signed out", () => {
    const dir = tmp();
    expect(readCredentials(path.join(dir, "none.json"))).toBeNull();
    const bad = path.join(dir, "bad.json");
    writeFileSync(bad, JSON.stringify({ token: "x" }));
    expect(readCredentials(bad)).toBeNull();
  });
});

describe("normalizeOrigin", () => {
  it("adds https and drops paths", () => {
    expect(normalizeOrigin("agents.example.com/")).toBe("https://agents.example.com");
    expect(normalizeOrigin("http://127.0.0.1:3000/x")).toBe("http://127.0.0.1:3000");
  });
});

describe("browser sign-in", () => {
  const config = {
    appName: "A",
    controlPlaneUrl: "https://cp.example",
    clientId: "https://a.example/native-auth/cli/client.json",
    redirectUri: "http://127.0.0.1/callback",
    authorizationEndpoint: "https://a.example/oauth/authorize",
    tokenEndpoint: "https://a.example/oauth/token",
    scope: "sessions.read",
  };

  it("uses an S256 challenge of the verifier", () => {
    const { verifier, challenge } = createPkcePair();
    expect(challenge).toBe(createHash("sha256").update(verifier).digest("base64url"));
  });

  it("asks for the code on the bound loopback port", () => {
    const redirect = loopbackRedirectUri(config.redirectUri, 51234);
    expect(redirect).toBe("http://127.0.0.1:51234/callback");
    const url = new URL(authorizationUrl(config, redirect, "chal", "st"));
    expect(url.origin + url.pathname).toBe(config.authorizationEndpoint);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: config.clientId,
      redirect_uri: redirect,
      code_challenge: "chal",
      code_challenge_method: "S256",
      state: "st",
      response_type: "code",
    });
  });
});

describe("installCli", () => {
  it("writes an executable script that runs the bundled CLI with the app's Node", () => {
    const target = path.join(tmp(), "bin", "danstack");
    const result = installCli(
      "/Applications/Danstack AI.app/Contents/MacOS/Danstack AI",
      "/x/dist/cli/main.js",
      { target, pathVariable: "" }
    );
    expect(result).toEqual({ kind: "installed", path: target, onPath: false });
    const script = readFileSync(target, "utf8");
    expect(script).toContain(CLI_SHIM_MARKER);
    expect(script).toContain(
      'ELECTRON_RUN_AS_NODE=1 exec "/Applications/Danstack AI.app/Contents/MacOS/Danstack AI" "/x/dist/cli/main.js" "$@"'
    );
    expect(statSync(target).mode & 0o111).not.toBe(0);
  });

  it("never overwrites a command it didn't install", () => {
    const target = path.join(tmp(), "danstack");
    writeFileSync(target, "#!/bin/sh\necho someone else\n");
    expect(installCli("/e", "/s", { target })).toEqual({ kind: "occupied", path: target });
    expect(readFileSync(target, "utf8")).toContain("someone else");
  });

  it("refreshes only a command it installed earlier", () => {
    const target = path.join(tmp(), "danstack");
    expect(installCli("/e", "/s", { target, refreshOnly: true })).toBeNull();
    installCli("/old", "/s", { target });
    installCli("/new", "/s", { target, refreshOnly: true });
    expect(readFileSync(target, "utf8")).toContain('"/new"');
  });

  it("quotes characters the shell would expand", () => {
    expect(cliShim('/a "b" $c', "/s")).toContain('"/a \\"b\\" \\$c"');
  });
});
