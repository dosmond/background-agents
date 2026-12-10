import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { controlPlaneUserFetch } from "@/lib/control-plane";

/** Merge one of the session's pull requests at the head commit the person saw. */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; artifactId: string }> }
) {
  const { id, artifactId } = await params;
  const body = (await request.json().catch(() => null)) as { expectedHeadSha?: unknown } | null;
  if (!body || typeof body.expectedHeadSha !== "string") {
    return NextResponse.json({ error: "expectedHeadSha is required" }, { status: 400 });
  }

  try {
    const response = await controlPlaneUserFetch(
      `/sessions/${encodeURIComponent(id)}/pull-requests/${encodeURIComponent(artifactId)}/merge`,
      {
        method: "POST",
        body: JSON.stringify({ expectedHeadSha: body.expectedHeadSha }),
      }
    );
    const data = await response.json();
    return NextResponse.json(data, { status: response.status });
  } catch (error) {
    console.error("Merge pull request error:", error);
    return NextResponse.json({ error: "Failed to merge the pull request" }, { status: 500 });
  }
}
