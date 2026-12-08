import { mobileCallbackTarget, NATIVE_AUTH_RESPONSE_HEADERS } from "@/lib/native-auth";

export const dynamic = "force-dynamic";

/**
 * The mobile app's registered redirect URI. The authorization server sends the code here (https
 * on the client's own origin), and this hands it to the app's URL scheme, which the app's
 * in-app browser session is waiting for.
 */
export function GET(request: Request): Response {
  const target = mobileCallbackTarget(new URL(request.url).searchParams);
  return new Response(null, {
    status: 302,
    headers: { ...NATIVE_AUTH_RESPONSE_HEADERS, Location: target },
  });
}
