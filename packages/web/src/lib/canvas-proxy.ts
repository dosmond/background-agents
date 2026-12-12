import { CANVAS_BOARD_ID_PATTERN } from "@open-inspect/shared/canvas/schema";
import { SESSION_DIFF_ID_PATTERN } from "@open-inspect/shared/types/session-diffs";
import { NextResponse } from "next/server";
import { controlPlaneUserFetch } from "@/lib/control-plane";

/**
 * The control-plane path of a session's canvas, or the response refusing ids that are not one URL
 * segment. `boardId` is checked only when the route names a board.
 */
export function canvasPath(sessionId: string, boardId?: string): string | Response {
  if (!SESSION_DIFF_ID_PATTERN.test(sessionId)) {
    return NextResponse.json({ error: "Invalid session ID" }, { status: 400 });
  }
  if (boardId === undefined) return `/sessions/${sessionId}/canvas`;
  if (!CANVAS_BOARD_ID_PATTERN.test(boardId)) {
    return NextResponse.json({ error: "Board not found on this canvas" }, { status: 404 });
  }
  return `/sessions/${sessionId}/canvas/boards/${boardId}`;
}

/**
 * Relay a canvas request to the control plane with the server-held credentials, passing its
 * status and body through. A canvas changes whenever the agent draws, so nothing is cacheable.
 */
export async function relayCanvas(path: string, init?: RequestInit): Promise<Response> {
  try {
    const upstream = await controlPlaneUserFetch(path, init);
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        "Content-Type": upstream.headers.get("Content-Type") ?? "application/json",
        "Cache-Control": "private, no-store",
        Vary: "Cookie",
      },
    });
  } catch (error) {
    console.error("Failed to reach the session canvas:", error);
    return NextResponse.json({ error: "Failed to reach the session canvas" }, { status: 500 });
  }
}
