import { canvasPath, relayCanvas } from "@/lib/canvas-proxy";

/** The session's canvas: every board without its HTML, and the comments on current versions. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  const { id } = await params;
  const path = canvasPath(id);
  return typeof path === "string" ? relayCanvas(path) : path;
}
