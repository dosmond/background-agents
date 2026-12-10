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

/** Permissions the mobile app asks for: read and steer sessions, start them on repositories. */
const MOBILE_APP_SCOPE = [
  "sessions.read",
  "sessions.create",
  "sessions.collaborate",
  "sessions.lifecycle",
  "repositories.read",
  "repositories.use",
].join(" ");

/** The command-line tool also starts sessions on this computer's local sandbox. */
const CLI_SCOPE = `${MOBILE_APP_SCOPE} sessions.sandbox_access`;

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
    scope: MOBILE_APP_SCOPE,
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
    scope: MOBILE_APP_SCOPE,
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
    redirect_uris: [CLI_LOOPBACK_REDIRECT_URI],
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
    authorizationEndpoint: `${origin}/oauth/authorize`,
    tokenEndpoint: `${origin}/oauth/token`,
    scope: CLI_SCOPE,
  };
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
