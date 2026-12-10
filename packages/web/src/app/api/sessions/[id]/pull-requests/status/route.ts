import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { controlPlaneUserFetch } from "@/lib/control-plane";

/** Live title, size, mergeability and CI checks for each of the session's pull requests. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  try {
    const response = await controlPlaneUserFetch(
      `/sessions/${encodeURIComponent(id)}/pull-requests/status`
    );
    const data = await response.json();
    return NextResponse.json(data, {
      status: response.status,
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    console.error("Pull request status error:", error);
    return NextResponse.json({ error: "Failed to load pull requests" }, { status: 500 });
  }
}
