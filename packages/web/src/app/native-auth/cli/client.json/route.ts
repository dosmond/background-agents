import { cliClientMetadata, NATIVE_AUTH_RESPONSE_HEADERS, requestOrigin } from "@/lib/native-auth";
import { APP_NAME } from "@/lib/site-config";

export const dynamic = "force-dynamic";

/** Public: the command-line tool's OAuth client ID metadata document. Its URL is the client id. */
export function GET(request: Request): Response {
  const origin = requestOrigin(request);
  return Response.json(cliClientMetadata(origin, APP_NAME), {
    headers: NATIVE_AUTH_RESPONSE_HEADERS,
  });
}
