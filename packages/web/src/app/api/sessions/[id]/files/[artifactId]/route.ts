import { NextResponse } from "next/server";
import { generatedFileDownloadLinkSchema } from "@open-inspect/shared/types/session-api";
import { controlPlaneUserFetch } from "@/lib/control-plane";

const ID_PATTERN = /^[A-Za-z0-9-]+$/;

/** Sends the browser to a signed control-plane link, so a large file never passes through here. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; artifactId: string }> }
) {
  const { id: sessionId, artifactId } = await params;
  if (!ID_PATTERN.test(sessionId)) {
    return NextResponse.json({ error: "Invalid session ID" }, { status: 400 });
  }
  if (!ID_PATTERN.test(artifactId)) {
    return NextResponse.json({ error: "Invalid artifact ID" }, { status: 400 });
  }

  try {
    const response = await controlPlaneUserFetch(`/sessions/${sessionId}/files/${artifactId}`);
    if (!response.ok) {
      console.error(`Failed to get a download link: ${await response.text()}`);
      return NextResponse.json({ error: "Failed to download file" }, { status: response.status });
    }
    const { url } = generatedFileDownloadLinkSchema.parse(await response.json());
    return new Response(null, {
      status: 302,
      headers: { Location: url, "Cache-Control": "private, no-store", Vary: "Cookie" },
    });
  } catch (error) {
    console.error("Failed to get a download link:", error);
    return NextResponse.json({ error: "Failed to download file" }, { status: 500 });
  }
}
