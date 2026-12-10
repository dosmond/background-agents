import { cliRemoteCallbackPage, NATIVE_AUTH_RESPONSE_HEADERS } from "@/lib/native-auth";
import { APP_NAME } from "@/lib/site-config";

export const dynamic = "force-dynamic";

/**
 * The command-line tool's redirect URI for signing in from another device. Shows the code so the
 * person can carry it back to the computer running `danstack login --remote`.
 */
export function GET(request: Request): Response {
  const html = cliRemoteCallbackPage(new URL(request.url).searchParams, APP_NAME);
  return new Response(html, {
    headers: {
      ...NATIVE_AUTH_RESPONSE_HEADERS,
      "Content-Type": "text/html; charset=utf-8",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
    },
  });
}
