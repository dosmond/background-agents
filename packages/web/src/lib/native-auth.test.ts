import { describe, expect, it } from "vitest";

import {
  CLI_LOOPBACK_REDIRECT_URI,
  cliAuthConfig,
  cliClientMetadata,
  cliRemoteCallbackPage,
  MOBILE_APP_CALLBACK_URL,
  mobileAuthConfig,
  mobileCallbackTarget,
  mobileClientMetadata,
  requestOrigin,
} from "./native-auth";

const ORIGIN = "https://agents.example.com";

describe("mobileClientMetadata", () => {
  it("is a public client whose redirect is https on its own origin", () => {
    const metadata = mobileClientMetadata(ORIGIN, "Acme");
    expect(metadata.client_id).toBe(`${ORIGIN}/native-auth/mobile/client.json`);
    expect(metadata.redirect_uris).toEqual([`${ORIGIN}/native-auth/mobile/callback`]);
    expect(metadata.token_endpoint_auth_method).toBe("none");
    expect(metadata).not.toHaveProperty("client_secret");
    for (const uri of metadata.redirect_uris) {
      expect(new URL(uri).origin).toBe(new URL(metadata.client_id).origin);
    }
  });
});

describe("cliClientMetadata", () => {
  it("is a public client that receives the code on a loopback listener", () => {
    const metadata = cliClientMetadata(ORIGIN, "Acme");
    expect(metadata.client_id).toBe(`${ORIGIN}/native-auth/cli/client.json`);
    expect(metadata.redirect_uris).toEqual([
      CLI_LOOPBACK_REDIRECT_URI,
      `${ORIGIN}/native-auth/cli/callback`,
    ]);
    expect(new URL(CLI_LOOPBACK_REDIRECT_URI).hostname).toBe("127.0.0.1");
    expect(metadata.token_endpoint_auth_method).toBe("none");
    expect(metadata.scope.split(" ")).toContain("sessions.local_start");
    expect(metadata.scope.split(" ")).not.toContain("sessions.sandbox_access");
  });

  it("asks for automations: read, create and run, but not change", () => {
    const scopes = cliClientMetadata(ORIGIN, "Acme").scope.split(" ");
    expect(scopes).toEqual(
      expect.arrayContaining(["automations.read", "automations.create", "automations.trigger.own"])
    );
    expect(scopes.filter((scope) => scope.startsWith("automations.manage"))).toEqual([]);
    expect(cliAuthConfig(ORIGIN, "Acme", "https://cp.example.workers.dev").scope).toBe(
      cliClientMetadata(ORIGIN, "Acme").scope
    );
  });

  it("is named apart from the mobile app", () => {
    expect(cliClientMetadata(ORIGIN, "Acme").client_id).not.toBe(
      mobileClientMetadata(ORIGIN, "Acme").client_id
    );
    expect(cliAuthConfig(ORIGIN, "Acme", "https://cp.example/").clientId).toBe(
      cliClientMetadata(ORIGIN, "Acme").client_id
    );
  });
});

describe("cliRemoteCallbackPage", () => {
  it("shows the code, escaped", () => {
    const page = cliRemoteCallbackPage(new URLSearchParams({ code: "abc<script>" }), "Acme");
    expect(page).toContain("abc&#60;script&#62;");
    expect(page).not.toContain("abc<script>");
  });

  it("shows why sign-in failed instead of a code", () => {
    const page = cliRemoteCallbackPage(
      new URLSearchParams({ error: "access_denied", error_description: "Denied", code: "x" }),
      "Acme"
    );
    expect(page).toContain("Denied");
    expect(page).not.toContain('id="code"');
  });
});

describe("mobileAuthConfig", () => {
  it("points the app at this origin's OAuth endpoints and the control plane", () => {
    const config = mobileAuthConfig(ORIGIN, "Acme", "https://cp.example.workers.dev/");
    expect(config).toMatchObject({
      appName: "Acme",
      controlPlaneUrl: "https://cp.example.workers.dev",
      authorizationEndpoint: `${ORIGIN}/oauth/authorize`,
      tokenEndpoint: `${ORIGIN}/oauth/token`,
    });
    expect(config.scope.split(" ")).toContain("sessions.read");
    // Starting sessions on the person's own computer, without being able to pose as it.
    expect(config.scope.split(" ")).toContain("sessions.local_start");
    expect(config.scope.split(" ")).not.toContain("sessions.sandbox_access");
    // The usage rings.
    expect(config.scope.split(" ")).toContain("provider_accounts.read");
    // Automations are the command-line tool's alone.
    expect(config.scope).not.toContain("automations.");
  });
});

describe("mobileCallbackTarget", () => {
  it("forwards only the authorization response parameters to the app scheme", () => {
    const target = mobileCallbackTarget(
      new URLSearchParams({ code: "abc", state: "s1", iss: ORIGIN, next: "https://evil.example" })
    );
    const url = new URL(target);
    expect(target.startsWith(`${MOBILE_APP_CALLBACK_URL}?`)).toBe(true);
    expect(url.searchParams.get("code")).toBe("abc");
    expect(url.searchParams.get("state")).toBe("s1");
    expect(url.searchParams.has("next")).toBe(false);
  });

  it("forwards errors so the app can show them", () => {
    const url = new URL(
      mobileCallbackTarget(
        new URLSearchParams({ error: "access_denied", error_description: "Denied", state: "s" })
      )
    );
    expect(url.searchParams.get("error")).toBe("access_denied");
    expect(url.searchParams.get("error_description")).toBe("Denied");
  });
});

describe("requestOrigin", () => {
  it("follows the forwarded host and protocol the caller used", () => {
    const request = new Request("http://localhost:3000/native-auth/mobile/config", {
      headers: { "x-forwarded-host": "agents.example.com", "x-forwarded-proto": "https" },
    });
    expect(requestOrigin(request)).toBe("https://agents.example.com");
  });

  it("falls back to the Host header, then the request URL", () => {
    const viaHost = new Request("http://localhost:3000/x", { headers: { host: "127.0.0.1:3000" } });
    expect(requestOrigin(viaHost)).toBe("http://127.0.0.1:3000");
    expect(requestOrigin(new Request("https://agents.example.com/x"))).toBe(
      "https://agents.example.com"
    );
  });
});
