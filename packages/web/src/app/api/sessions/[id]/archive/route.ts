import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { archiveSessionRequestSchema } from "@open-inspect/shared/types/session-api";
import { controlPlaneUserFetch } from "@/lib/control-plane";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  // An empty body archives without options; `force` confirms cancelling running owned children.
  const raw = await request.text();
  let force = false;
  if (raw.trim()) {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const parsed = archiveSessionRequestSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return NextResponse.json({ error: "force must be a boolean" }, { status: 400 });
    }
    force = parsed.data.force === true;
  }

  try {
    // userId is derived by the control plane from the Bearer principal and
    // is rejected in the body under strict enforcement.
    const response = await controlPlaneUserFetch(`/sessions/${encodeURIComponent(id)}/archive`, {
      method: "POST",
      body: JSON.stringify(force ? { force } : {}),
    });

    const data = await response.json();

    if (!response.ok) {
      return NextResponse.json(data, { status: response.status });
    }

    return NextResponse.json(data);
  } catch (error) {
    console.error("Archive session error:", error);
    return NextResponse.json({ error: "Failed to archive session" }, { status: 500 });
  }
}
