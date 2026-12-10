import { describe, expect, it, vi } from "vitest";
import { SourceControlProviderError, type PullRequestDetails } from "../source-control";
import {
  PullRequestCardService,
  describeMergeError,
  type PullRequestCardDeps,
} from "./pull-request-card";
import type { ArtifactRow, SessionRow } from "./types";

const HEAD = "a".repeat(40);

const session = {
  id: "session-1",
  session_name: "s1",
  repo_owner: "acme",
  repo_name: "web",
} as SessionRow;

const prArtifact: ArtifactRow = {
  id: "artifact-1",
  type: "pr",
  url: "https://github.com/acme/web/pull/7",
  metadata: JSON.stringify({ number: 7, repoOwner: "acme", repoName: "web" }),
  created_at: 1,
  updated_at: 1,
};

const details: PullRequestDetails = {
  snapshot: {
    number: 7,
    url: "https://github.com/acme/web/pull/7",
    lifecycleState: "open",
    isDraft: false,
    headBranch: "feature",
    baseBranch: "main",
    headSha: HEAD,
    repoOwner: "acme",
    repoName: "web",
  },
  title: "Add the card",
  additions: 10,
  deletions: 2,
  mergeable: true,
  checks: [{ name: "Test", state: "success", url: null }],
};

function setup(overrides: Partial<PullRequestCardDeps> = {}) {
  const provider = {
    getPullRequestDetails: vi.fn(async () => details),
    mergePullRequest: vi.fn(async () => ({ merged: true, sha: "b".repeat(40) })),
    generatePushAuth: vi.fn(async () => ({ authType: "app" as const, token: "app-token" })),
  };
  const deps: PullRequestCardDeps = {
    repository: { getSession: () => session },
    artifactRepository: {
      listArtifacts: () => [prArtifact, { ...prArtifact, id: "shot", type: "screenshot" }],
    },
    sourceControlProvider: provider,
    resolveCredentialScope: async () => ({ kind: "repositories", repositoryIds: [1] }),
    resolveUserGitHubToken: vi.fn(async () => "user-token"),
    onMerged: vi.fn(),
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as never,
    ...overrides,
  };
  return { service: new PullRequestCardService(deps), deps, provider };
}

describe("PullRequestCardService.list", () => {
  it("reads every PR artifact and nothing else", async () => {
    const { service, provider } = setup();
    const cards = await service.list();
    expect(provider.getPullRequestDetails).toHaveBeenCalledTimes(1);
    expect(cards).toEqual([
      {
        artifactId: "artifact-1",
        number: 7,
        url: "https://github.com/acme/web/pull/7",
        title: "Add the card",
        status: { lifecycleState: "open", isDraft: false },
        repoOwner: "acme",
        repoName: "web",
        headBranch: "feature",
        baseBranch: "main",
        headSha: HEAD,
        additions: 10,
        deletions: 2,
        mergeable: true,
        checks: [{ name: "Test", state: "success", url: null }],
      },
    ]);
  });

  it("leaves out a PR the provider couldn't read", async () => {
    const { service, provider } = setup();
    provider.getPullRequestDetails.mockRejectedValueOnce(new Error("boom"));
    expect(await service.list()).toEqual([]);
  });
});

describe("PullRequestCardService.merge", () => {
  it("merges as the person who asked, then refreshes the artifact", async () => {
    const { service, deps, provider } = setup();
    const outcome = await service.merge({
      artifactId: "artifact-1",
      expectedHeadSha: HEAD,
      userId: "user-1",
    });
    expect(outcome).toEqual({ kind: "merged", sha: "b".repeat(40) });
    expect(deps.resolveUserGitHubToken).toHaveBeenCalledWith("user-1");
    expect(provider.mergePullRequest).toHaveBeenCalledWith(
      { authType: "oauth", token: "user-token" },
      { owner: "acme", name: "web", number: 7, expectedHeadSha: HEAD }
    );
    expect(deps.onMerged).toHaveBeenCalled();
  });

  it("merges as the app when the person has no GitHub token", async () => {
    const { service, provider } = setup({ resolveUserGitHubToken: async () => null });
    await service.merge({ artifactId: "artifact-1", expectedHeadSha: HEAD, userId: "user-1" });
    expect(provider.mergePullRequest).toHaveBeenCalledWith(
      { authType: "app", token: "app-token" },
      expect.anything()
    );
  });

  it("only merges this session's own PR artifacts", async () => {
    const { service, provider } = setup();
    expect(
      await service.merge({ artifactId: "shot", expectedHeadSha: HEAD, userId: "user-1" })
    ).toEqual({ kind: "error", status: 404, error: "Pull request not found" });
    expect(provider.mergePullRequest).not.toHaveBeenCalled();
  });

  it("passes on why GitHub refused", async () => {
    const { service, provider, deps } = setup();
    provider.mergePullRequest.mockRejectedValueOnce(
      new SourceControlProviderError(
        'Failed to merge pull request: 405 {"message":"Required status check \\"Test\\" is expected."}',
        "permanent",
        405
      )
    );
    const outcome = await service.merge({
      artifactId: "artifact-1",
      expectedHeadSha: HEAD,
      userId: null,
    });
    expect(outcome).toEqual({
      kind: "error",
      status: 409,
      error: 'Required status check "Test" is expected.',
    });
    expect(deps.onMerged).not.toHaveBeenCalled();
  });
});

describe("describeMergeError", () => {
  it("explains a moved head and a refused credential", () => {
    expect(describeMergeError(new SourceControlProviderError("x", "permanent", 409)).status).toBe(
      409
    );
    expect(describeMergeError(new SourceControlProviderError("x", "permanent", 403)).status).toBe(
      403
    );
    expect(describeMergeError(new SourceControlProviderError("x", "transient", 502)).status).toBe(
      502
    );
  });
});
