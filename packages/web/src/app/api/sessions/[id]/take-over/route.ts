import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { controlPlaneUserFetch } from "@/lib/control-plane";

/** Take over a child session an agent owns: it becomes the person's own session. */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  try {
    const response = await controlPlaneUserFetch(`/sessions/${encodeURIComponent(id)}/take-over`, {
      method: "POST",
      body: JSON.stringify({}),
    });

    const data = await response.json();
    return NextResponse.json(data, { status: response.ok ? 200 : response.status });
  } catch (error) {
    console.error("Take over session error:", error);
    return NextResponse.json({ error: "Failed to take over session" }, { status: 500 });
  }
}
