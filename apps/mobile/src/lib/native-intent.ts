/** Path part of APP_AUTH_CALLBACK_URL, which the web app's native callback opens. */
const AUTH_CALLBACK_PATH = "auth/callback";

/**
 * Keeps the sign-in redirect from being routed as a screen. The browser session that started
 * sign-in reads the redirect itself; when the app was restarted meanwhile, start from the root.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  const withoutScheme = path.replace(/^[a-z][a-z0-9+.-]*:\/*/i, "").replace(/^\/+/, "");
  if (!withoutScheme.startsWith(AUTH_CALLBACK_PATH)) return path;
  return initial ? "/" : null;
}
