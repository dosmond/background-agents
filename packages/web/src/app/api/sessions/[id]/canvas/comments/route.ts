import { createCanvasCommentRequestSchema } from "@open-inspect/shared/canvas/schema";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { rejectMissingBrowserSessionCookie } from "@/lib/browser-session-guard";
import { canvasPath, relayCanvas } from "@/lib/canvas-proxy";

/**
 * Send a comment on a board to the agent: the control plane stores it and enqueues it as the
 * session's next message in one step, so its refusal (a removed board, a session that cannot take
 * a message) is passed through as it is.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  const rejection = rejectMissingBrowserSessionCookie(request);
  if (rejection) return rejection;

  const { id } = await params;
  const path = canvasPath(id);
  if (typeof path !== "string") return path;

  const parsed = createCanvasCommentRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path.join(".");
    return NextResponse.json(
      { error: field ? `${field}: ${issue.message}` : (issue?.message ?? "Invalid comment") },
      { status: 400 }
    );
  }
  return relayCanvas(`${path}/comments`, {
    method: "POST",
    body: JSON.stringify(parsed.data),
  });
}
