import { canvasPath, relayCanvas } from "@/lib/canvas-proxy";

/** Swap a board's page with the one it replaced, as a new version. */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string; boardId: string }> }
): Promise<Response> {
  const { id, boardId } = await params;
  const path = canvasPath(id, boardId);
  return typeof path === "string" ? relayCanvas(`${path}/undo`, { method: "POST" }) : path;
}
