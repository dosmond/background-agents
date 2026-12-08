import { getControlPlaneUrl } from "@/lib/control-plane-transport";
import { mobileAuthConfig, NATIVE_AUTH_RESPONSE_HEADERS, requestOrigin } from "@/lib/native-auth";
import { APP_NAME } from "@/lib/site-config";

export const dynamic = "force-dynamic";

/** Public: what the mobile app needs to sign in to this deployment and reach its API. */
export function GET(request: Request): Response {
  const origin = requestOrigin(request);
  return Response.json(mobileAuthConfig(origin, APP_NAME, getControlPlaneUrl()), {
    headers: NATIVE_AUTH_RESPONSE_HEADERS,
  });
}
