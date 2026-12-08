import {
  mobileClientMetadata,
  NATIVE_AUTH_RESPONSE_HEADERS,
  requestOrigin,
} from "@/lib/native-auth";
import { APP_NAME } from "@/lib/site-config";

export const dynamic = "force-dynamic";

/** Public: the mobile app's OAuth client ID metadata document. Its URL is the client id. */
export function GET(request: Request): Response {
  const origin = requestOrigin(request);
  return Response.json(mobileClientMetadata(origin, APP_NAME), {
    headers: NATIVE_AUTH_RESPONSE_HEADERS,
  });
}
