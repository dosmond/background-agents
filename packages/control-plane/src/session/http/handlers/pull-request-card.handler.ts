import { z } from "zod";
import type { SessionPullRequestStatusResponse } from "@open-inspect/shared/types/artifacts";
import type { PullRequestCardService } from "../../pull-request-card";

const mergeRequestSchema = z.object({
  artifactId: z.string().min(1),
  expectedHeadSha: z.string().regex(/^[0-9a-f]{40}$/i),
  /** The canonical user asking, so the merge can use their own GitHub token. */
  userId: z.string().min(1).nullable(),
});

/** HTTP boundary for the session view's pull-request cards: live status and merge. */
export class PullRequestCardHandler {
  constructor(private readonly service: () => PullRequestCardService) {}

  async status(): Promise<Response> {
    const body: SessionPullRequestStatusResponse = { pullRequests: await this.service().list() };
    return Response.json(body);
  }

  async merge(request: Request): Promise<Response> {
    const parsed = mergeRequestSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return Response.json({ error: "Invalid request body" }, { status: 400 });
    }
    const outcome = await this.service().merge(parsed.data);
    if (outcome.kind === "error") {
      return Response.json({ error: outcome.error }, { status: outcome.status });
    }
    return Response.json({ merged: true, sha: outcome.sha });
  }
}
