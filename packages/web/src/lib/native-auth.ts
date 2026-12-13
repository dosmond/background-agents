/**
 * Sign-in support for the native apps (`apps/mobile`) and the `danstack` command-line tool that
 * ships with the desktop app. A native app signs in through this
 * deployment's OAuth authorization server like an MCP client does: it is a public client identified
 * by a client ID metadata document served from this origin, and its redirect URI is an https page
 * on this origin that hands the code to the app's URL scheme. The control plane only accepts https
 * redirects on the client's own origin (or loopback), so the scheme hop has to happen here.
 *
 * The app is allowed to sign in once an Owner adds `mobileClientId(origin)` to the API policy's
 * OAuth client list (Settings → Access tokens).
 */

/** The URL scheme the mobile app registers (`scheme` in apps/mobile/app.json). */
export const MOBILE_APP_CALLBACK_URL = "danstack://auth/callback";

const NATIVE_AUTH_BASE_PATH = "/native-auth/mobile";

const CLI_AUTH_BASE_PATH = "/native-auth/cli";

/**
 * Where the command-line tool receives the code: a loopback listener it opens on a free port. The
 * authorization server matches a registered loopback redirect whatever its port (RFC 8252 §7.3).
 */
export const CLI_LOOPBACK_REDIRECT_URI = "http://127.0.0.1/callback";

/**
 * Where the code goes when the person approves on another device (`danstack login --remote`): a
 * page on this origin that shows the code to copy back to the computer. The code is single-use,
 * short-lived and useless without the PKCE verifier that never leaves that computer.
 */
function cliRemoteRedirectUri(origin: string): string {
  return `${origin}${CLI_AUTH_BASE_PATH}/callback`;
}

/**
 * Permissions the mobile app and the command-line tool ask for: read and steer sessions, and start
 * them on repositories, in the cloud or on the person's own computer; and read how much of the
 * connected Claude subscription is used. A permission the person's role lacks is left out of the
 * token rather than refused, and a sign-in made before a permission was added here lacks it until
 * the person signs in again.
 */
const NATIVE_APP_PERMISSIONS = [
  "sessions.read",
  "sessions.create",
  "sessions.collaborate",
  "sessions.lifecycle",
  "repositories.read",
  "repositories.use",
  // Not sessions.sandbox_access: that would also let this sign-in pose as the person's computer.
  "sessions.local_start",
  // The usage rings: percentages and reset times only, never a credential.
  "provider_accounts.read",
];
const NATIVE_APP_SCOPE = NATIVE_APP_PERMISSIONS.join(" ");

/**
 * The command-line tool also sets up and runs automations: list and read them, create them (as
 * the signed-in person, who becomes their executor), and run its owner's automations by hand.
 * Changing, pausing or deleting one stays on the web.
 */
const CLI_SCOPE = [
  ...NATIVE_APP_PERMISSIONS,
  "automations.read",
  "automations.create",
  "automations.trigger.own",
].join(" ");

export const NATIVE_AUTH_RESPONSE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

/**
 * The origin the caller used to reach this deployment. The client ID document must name exactly the
 * URL it was fetched from, so this follows the forwarded host rather than the framework's
 * normalized `request.url`.
 */
export function requestOrigin(request: Request): string {
  const url = new URL(request.url);
  const host =
    request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    request.headers.get("host") ||
    url.host;
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const protocol =
    forwardedProto === "http" || forwardedProto === "https"
      ? forwardedProto
      : url.protocol.replace(":", "");
  return new URL(`${protocol}://${host}`).origin;
}

function mobileClientId(origin: string): string {
  return `${origin}${NATIVE_AUTH_BASE_PATH}/client.json`;
}

function mobileRedirectUri(origin: string): string {
  return `${origin}${NATIVE_AUTH_BASE_PATH}/callback`;
}

/** RFC 7591 client metadata for the mobile app, as a client ID metadata document. */
export function mobileClientMetadata(origin: string, appName: string) {
  return {
    client_id: mobileClientId(origin),
    client_name: `${appName} for iOS and Android`,
    redirect_uris: [mobileRedirectUri(origin)],
    grant_types: ["authorization_code"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    scope: NATIVE_APP_SCOPE,
  };
}

/** What the mobile app needs before sign-in: where to authorize, and where the API lives. */
export function mobileAuthConfig(origin: string, appName: string, controlPlaneUrl: string) {
  return {
    appName,
    controlPlaneUrl: controlPlaneUrl.replace(/\/+$/, ""),
    clientId: mobileClientId(origin),
    redirectUri: mobileRedirectUri(origin),
    authorizationEndpoint: `${origin}/oauth/authorize`,
    tokenEndpoint: `${origin}/oauth/token`,
    scope: NATIVE_APP_SCOPE,
  };
}

function cliClientId(origin: string): string {
  return `${origin}${CLI_AUTH_BASE_PATH}/client.json`;
}

/** RFC 7591 client metadata for the command-line tool, as a client ID metadata document. */
export function cliClientMetadata(origin: string, appName: string) {
  return {
    client_id: cliClientId(origin),
    client_name: `${appName} command line`,
    redirect_uris: [CLI_LOOPBACK_REDIRECT_URI, cliRemoteRedirectUri(origin)],
    grant_types: ["authorization_code"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    scope: CLI_SCOPE,
  };
}

/** What the command-line tool needs before sign-in. Same shape as the mobile app's. */
export function cliAuthConfig(origin: string, appName: string, controlPlaneUrl: string) {
  return {
    appName,
    controlPlaneUrl: controlPlaneUrl.replace(/\/+$/, ""),
    clientId: cliClientId(origin),
    redirectUri: CLI_LOOPBACK_REDIRECT_URI,
    remoteRedirectUri: cliRemoteRedirectUri(origin),
    authorizationEndpoint: `${origin}/oauth/authorize`,
    tokenEndpoint: `${origin}/oauth/token`,
    scope: CLI_SCOPE,
  };
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The page `/native-auth/cli/callback` shows: the code to copy, or why sign-in failed. */
export function cliRemoteCallbackPage(search: URLSearchParams, appName: string): string {
  const code = search.get("code");
  const error = search.get("error");
  const body =
    code && !error
      ? `<h1>Approved</h1><p>Copy this code into the terminal or chat that asked for it:</p>
<pre id="code">${escapeHtml(code)}</pre>
<button onclick="navigator.clipboard.writeText(document.getElementById('code').textContent).then(()=>this.textContent='Copied')">Copy code</button>
<p class="note">It works once, for a few minutes, and only on the computer that started the sign-in.</p>`
      : `<h1>Sign-in didn't finish</h1><p>${escapeHtml(search.get("error_description") ?? error ?? "No code was returned.")}</p>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(appName)} sign-in</title>
<style>body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:32px 20px;background:#0b0b0d;color:#ececec}main{max-width:32rem;margin:0 auto}h1{font-size:20px}pre{white-space:pre-wrap;word-break:break-all;background:#1a1b1f;border:1px solid #2a2b31;border-radius:10px;padding:14px;font-size:15px}button{font:inherit;padding:10px 16px;border-radius:8px;border:0;background:#ececec;color:#0b0b0d}.note{color:#9a9aa2;font-size:14px}</style></head>
<body><main>${body}</main></body></html>`;
}

/** Only these authorization-response parameters are forwarded to the app. */
const FORWARDED_PARAMS = ["code", "state", "error", "error_description", "iss"] as const;

/** The app URL that carries an authorization response received at the https redirect URI. */
export function mobileCallbackTarget(search: URLSearchParams): string {
  const forwarded = new URLSearchParams();
  for (const name of FORWARDED_PARAMS) {
    const value = search.get(name);
    if (value !== null) forwarded.set(name, value);
  }
  const query = forwarded.toString();
  return query ? `${MOBILE_APP_CALLBACK_URL}?${query}` : MOBILE_APP_CALLBACK_URL;
}
