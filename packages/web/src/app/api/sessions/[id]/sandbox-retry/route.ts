import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { controlPlaneUserFetch } from "@/lib/control-plane";

/** Start a fresh sandbox for a session whose sandbox failed to start. */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  try {
    const response = await controlPlaneUserFetch(
      `/sessions/${encodeURIComponent(id)}/sandbox/retry`,
      { method: "POST", body: JSON.stringify({}) }
    );
    const data = await response.json();
    return NextResponse.json(data, { status: response.ok ? 200 : response.status });
  } catch (error) {
    console.error("Retry sandbox start error:", error);
    return NextResponse.json({ error: "Failed to retry the sandbox" }, { status: 500 });
  }
}
