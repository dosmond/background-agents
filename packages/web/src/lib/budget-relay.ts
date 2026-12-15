import { readBodyCapped } from "@open-inspect/shared/http-body";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { rejectMissingBrowserSessionCookie } from "@/lib/browser-session-guard";
import { controlPlaneUserFetch } from "@/lib/control-plane";
import { PRIVATE_NO_STORE_HEADERS, relayJsonResponse } from "@/lib/control-plane-json-proxy";
import { buildControlPlanePath } from "@/lib/control-plane-query";

type Method = "GET" | "POST" | "PATCH" | "DELETE";
type Handler<P> = (request: NextRequest, context: { params: Promise<P> }) => Promise<NextResponse>;

/** Budget's request bodies are a few fields; anything larger is refused before it is read. */
const BUDGET_MAX_BODY_BYTES = 64 * 1024;

function failure(error: string, status: number): NextResponse {
  return NextResponse.json({ error }, { status, headers: PRIVATE_NO_STORE_HEADERS });
}

/** The request's JSON body re-serialised, `null` for no body, or a response refusing it. */
async function readJsonBody(request: NextRequest): Promise<string | null | NextResponse> {
  const declared = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(declared) && declared > BUDGET_MAX_BODY_BYTES) {
    return failure("Request body is too large", 413);
  }
  const bytes = await readBodyCapped(request.body, BUDGET_MAX_BODY_BYTES);
  if (!bytes) return failure("Request body is too large", 413);
  const text = new TextDecoder().decode(bytes);
  if (text.trim() === "") return null;
  try {
    return JSON.stringify(JSON.parse(text));
  } catch {
    return failure("Request body must be JSON", 400);
  }
}

/**
 * Route handlers that relay a Budget resource to the control plane's `/budget` routes, which check
 * the `budget.access` permission. A write needs a session cookie before its body is read, and a
 * body that is not JSON is refused here. GETs and DELETEs pass on only the query keys listed. Every response is
 * `private, no-store`.
 */
export function budgetRelay<P = Record<string, never>>(
  path: (params: P) => string,
  label: string,
  queryKeys: readonly string[] = []
): Record<Method, Handler<P>> {
  const handler =
    (method: Method): Handler<P> =>
    async (request, context) => {
      let init: RequestInit | undefined;
      if (method === "POST" || method === "PATCH") {
        const rejection = rejectMissingBrowserSessionCookie(request, PRIVATE_NO_STORE_HEADERS);
        if (rejection) return rejection;
        const body = await readJsonBody(request);
        if (body instanceof NextResponse) return body;
        init = {
          method,
          ...(body === null ? {} : { body, headers: { "Content-Type": "application/json" } }),
        };
      } else if (method === "DELETE") {
        init = { method };
      }
      try {
        const target = buildControlPlanePath(
          `/budget${path(await context.params)}`,
          request.nextUrl.searchParams,
          method === "GET" || method === "DELETE" ? queryKeys : []
        );
        return relayJsonResponse(await controlPlaneUserFetch(target, init));
      } catch (error) {
        console.error(`Budget relay failed for ${label}:`, error);
        return failure(`Failed to reach Budget (${label})`, 500);
      }
    };
  return {
    GET: handler("GET"),
    POST: handler("POST"),
    PATCH: handler("PATCH"),
    DELETE: handler("DELETE"),
  };
}

export const BUDGET_TRANSACTION_QUERY = [
  "q",
  "accountId",
  "categoryId",
  "from",
  "to",
  "uncategorised",
  "cursor",
  "limit",
] as const;

export const BUDGET_RANGE_QUERY = ["from", "to"] as const;
