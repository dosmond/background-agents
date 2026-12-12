import { canvasPath, relayCanvas } from "@/lib/canvas-proxy";

/** One board with its HTML. The HTML is untrusted: only `boardDocument` may render it. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; boardId: string }> }
): Promise<Response> {
  const { id, boardId } = await params;
  const path = canvasPath(id, boardId);
  return typeof path === "string" ? relayCanvas(path) : path;
}
