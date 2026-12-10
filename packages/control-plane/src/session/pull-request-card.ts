/**
 * The live view behind a session's pull-request cards: title, size,
 * mergeability and CI checks for each PR artifact, and merging one from the
 * session view.
 *
 * Reads are app-authenticated, like the read-through refresh. A merge uses the
 * requesting person's own GitHub token when they have one, so GitHub records
 * them as the merger and applies their own branch-protection rights; without
 * one it falls back to the app, as PR creation does.
 */

import type { SessionPullRequestStatus } from "@open-inspect/shared/types/artifacts";
import type { Logger } from "../logger";
import {
  SourceControlProviderError,
  type CredentialScope,
  type SourceControlAuthContext,
  type SourceControlProvider,
} from "../source-control";
import type { ArtifactRepository } from "./artifact-repository";
import { resolveRefreshTarget, type PullRequestRefreshRepository } from "./pull-request-refresh";
import { parsePullRequestArtifactMetadata } from "./pull-request-snapshot";

export interface PullRequestCardDeps {
  repository: PullRequestRefreshRepository;
  artifactRepository: Pick<ArtifactRepository, "listArtifacts">;
  sourceControlProvider: Pick<
    SourceControlProvider,
    "getPullRequestDetails" | "mergePullRequest" | "generatePushAuth"
  >;
  resolveCredentialScope: (sessionId: string) => Promise<CredentialScope>;
  /** The person's current GitHub OAuth token, or null when they have none usable. */
  resolveUserGitHubToken: (userId: string) => Promise<string | null>;
  /** Runs after a merge so the PR artifact (and every client) picks up the new state. */
  onMerged: () => void;
  log: Logger;
}

export type MergePullRequestOutcome =
  { kind: "merged"; sha: string | null } | { kind: "error"; status: number; error: string };

export class PullRequestCardService {
  constructor(private readonly deps: PullRequestCardDeps) {}

  /** Every PR artifact the provider could read; one that fails is left out and logged. */
  async list(): Promise<SessionPullRequestStatus[]> {
    const session = this.deps.repository.getSession();
    if (!session) return [];
    const sessionId = session.session_name || session.id;

    const targets = this.deps.artifactRepository
      .listArtifacts()
      .filter((artifact) => artifact.type === "pr")
      .flatMap((artifact) => {
        const target = resolveRefreshTarget(
          parsePullRequestArtifactMetadata(artifact.metadata),
          session
        );
        return target ? [{ artifactId: artifact.id, target }] : [];
      });
    if (targets.length === 0) return [];

    const scope = await this.deps.resolveCredentialScope(sessionId);
    const cards = await Promise.all(
      targets.map(async ({ artifactId, target }): Promise<SessionPullRequestStatus | null> => {
        try {
          const details = await this.deps.sourceControlProvider.getPullRequestDetails(
            {
              owner: target.repoOwner,
              name: target.repoName,
              number: target.prNumber,
              repositoryExternalId: target.repositoryExternalId,
            },
            scope
          );
          const { snapshot } = details;
          return {
            artifactId,
            number: snapshot.number,
            url: snapshot.url,
            title: details.title,
            status: { lifecycleState: snapshot.lifecycleState, isDraft: snapshot.isDraft },
            repoOwner: snapshot.repoOwner,
            repoName: snapshot.repoName,
            headBranch: snapshot.headBranch,
            baseBranch: snapshot.baseBranch,
            headSha: snapshot.headSha ?? null,
            additions: details.additions,
            deletions: details.deletions,
            mergeable: details.mergeable,
            checks: details.checks,
          };
        } catch (error) {
          this.deps.log.warn("Pull request card read failed", {
            artifact_id: artifactId,
            pr_number: target.prNumber,
            repo_owner: target.repoOwner,
            repo_name: target.repoName,
            error: error instanceof Error ? error : String(error),
          });
          return null;
        }
      })
    );
    return cards.filter((card): card is SessionPullRequestStatus => card !== null);
  }

  /**
   * Merge one of the session's pull requests at the head the person saw. Only
   * a PR artifact of this session can be merged here.
   */
  async merge(input: {
    artifactId: string;
    expectedHeadSha: string;
    userId: string | null;
  }): Promise<MergePullRequestOutcome> {
    const session = this.deps.repository.getSession();
    if (!session) return { kind: "error", status: 404, error: "Session not found" };
    const sessionId = session.session_name || session.id;

    const artifact = this.deps.artifactRepository
      .listArtifacts()
      .find((candidate) => candidate.id === input.artifactId && candidate.type === "pr");
    const target = artifact
      ? resolveRefreshTarget(parsePullRequestArtifactMetadata(artifact.metadata), session)
      : null;
    if (!target) return { kind: "error", status: 404, error: "Pull request not found" };

    try {
      const auth = await this.mergeAuth(sessionId, input.userId);
      const result = await this.deps.sourceControlProvider.mergePullRequest(auth, {
        owner: target.repoOwner,
        name: target.repoName,
        number: target.prNumber,
        expectedHeadSha: input.expectedHeadSha,
      });
      if (!result.merged) {
        return { kind: "error", status: 409, error: "GitHub did not merge the pull request" };
      }
      this.deps.log.info("Pull request merged from the session view", {
        artifact_id: input.artifactId,
        pr_number: target.prNumber,
        repo_owner: target.repoOwner,
        repo_name: target.repoName,
        as: auth.authType,
      });
      this.deps.onMerged();
      return { kind: "merged", sha: result.sha };
    } catch (error) {
      this.deps.log.warn("Pull request merge failed", {
        artifact_id: input.artifactId,
        pr_number: target.prNumber,
        error: error instanceof Error ? error : String(error),
      });
      return { kind: "error", ...describeMergeError(error) };
    }
  }

  private async mergeAuth(
    sessionId: string,
    userId: string | null
  ): Promise<SourceControlAuthContext> {
    if (userId) {
      try {
        const token = await this.deps.resolveUserGitHubToken(userId);
        if (token) return { authType: "oauth", token };
      } catch (error) {
        this.deps.log.warn("Could not resolve the person's GitHub token; merging as the app", {
          error: error instanceof Error ? error : String(error),
        });
      }
    }
    const scope = await this.deps.resolveCredentialScope(sessionId);
    const pushAuth = await this.deps.sourceControlProvider.generatePushAuth(scope);
    return { authType: "app", token: pushAuth.token };
  }
}

/** The "message" of the JSON body a provider error carries after its status, if any. */
function providerReason(message: string): string | undefined {
  const start = message.indexOf("{");
  if (start === -1) return undefined;
  try {
    const body: unknown = JSON.parse(message.slice(start));
    if (body && typeof body === "object" && "message" in body) {
      const reason = (body as { message: unknown }).message;
      return typeof reason === "string" && reason ? reason : undefined;
    }
  } catch {
    // Not JSON: no reason to pass on.
  }
  return undefined;
}

/** What to tell the person when GitHub refuses a merge. */
export function describeMergeError(error: unknown): { status: number; error: string } {
  const httpStatus = error instanceof SourceControlProviderError ? error.httpStatus : undefined;
  // GitHub explains a refusal in the body's "message" (for example, required checks pending).
  const reason = providerReason(error instanceof Error ? error.message : "");
  if (httpStatus === 409) {
    return { status: 409, error: "The branch changed since you looked. Refresh and try again." };
  }
  if (httpStatus === 403 || httpStatus === 404) {
    return { status: 403, error: "GitHub didn't allow this merge with the available credentials." };
  }
  if (httpStatus !== undefined && httpStatus >= 400 && httpStatus < 500) {
    return { status: 409, error: reason ?? "GitHub says this pull request can't be merged yet." };
  }
  if (error instanceof SourceControlProviderError && error.errorType === "permanent") {
    return { status: 400, error: error.message };
  }
  return { status: 502, error: "Couldn't reach GitHub to merge. Try again." };
}
