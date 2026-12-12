// @vitest-environment jsdom
/// <reference types="@testing-library/jest-dom" />

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as matchers from "@testing-library/jest-dom/matchers";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionPullRequestStatus } from "@open-inspect/shared/types/artifacts";
import { PullRequestCard, PullRequestCards, summarizeChecks } from "./pull-request-card";
import { PullRequestsSection } from "./sidebar/pull-requests-section";

expect.extend(matchers);

const HEAD = "a".repeat(40);

const PR: SessionPullRequestStatus = {
  artifactId: "artifact-1",
  number: 27,
  url: "https://github.com/acme/web/pull/27",
  title: "Add the PR card",
  status: { lifecycleState: "open", isDraft: false },
  repoOwner: "acme",
  repoName: "web",
  headBranch: "feat/pr-card",
  baseBranch: "main",
  headSha: HEAD,
  additions: 120,
  deletions: 7,
  mergeable: true,
  checks: [
    { name: "Test", state: "success", url: "https://ci/test" },
    { name: "Lint", state: "success", url: null },
  ],
};

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("summarizeChecks", () => {
  it("leads with failures, then running checks, then the pass count", () => {
    expect(summarizeChecks(PR.checks).label).toBe("2 of 2 checks passed");
    expect(
      summarizeChecks([...PR.checks!, { name: "Build", state: "pending", url: null }])
    ).toEqual({ state: "pending", label: "1 check running" });
    expect(
      summarizeChecks([
        { name: "Build", state: "pending", url: null },
        { name: "Deploy", state: "failure", url: null },
      ])
    ).toEqual({ state: "failure", label: "1 check failed" });
    expect(summarizeChecks(null).label).toBe("Checks unavailable");
    expect(summarizeChecks([]).label).toBe("No checks");
  });
});

describe("PullRequestCard", () => {
  it("shows the PR, its size and checks, and lists the checks when expanded", () => {
    render(<PullRequestCard sessionId="s1" pr={PR} canMerge onChanged={() => {}} />);

    expect(screen.getByRole("link", { name: /Add the PR card/ })).toHaveAttribute("href", PR.url);
    expect(screen.getByText("feat/pr-card → main")).toBeInTheDocument();
    expect(screen.getByText("+120")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /2 of 2 checks passed/ }));
    expect(screen.getByText("Test")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Details" })).toHaveAttribute(
      "href",
      "https://ci/test"
    );
  });

  it("asks before merging, then merges at the head it showed", async () => {
    const onChanged = vi.fn();
    fetchMock.mockResolvedValueOnce(Response.json({ merged: true, sha: "b".repeat(40) }));
    render(<PullRequestCard sessionId="s1" pr={PR} canMerge onChanged={onChanged} />);

    fireEvent.click(screen.getByRole("button", { name: "Merge" }));
    expect(screen.getByText("Merge #27 into main?")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Merge" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Merged into main"));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/sessions/s1/pull-requests/artifact-1/merge");
    expect(JSON.parse(String(init?.body))).toEqual({ expectedHeadSha: HEAD });
    expect(onChanged).toHaveBeenCalled();
  });

  it("shows why GitHub refused a merge", async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({ error: "Required status check is expected." }, { status: 409 })
    );
    render(<PullRequestCard sessionId="s1" pr={PR} canMerge onChanged={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Merge" }));
    fireEvent.click(screen.getByRole("button", { name: "Merge" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Required status check is expected.")
    );
  });

  it("disables Merge while checks fail or the branch conflicts", () => {
    const { rerender } = render(
      <PullRequestCard
        sessionId="s1"
        pr={{ ...PR, checks: [{ name: "Test", state: "failure", url: null }] }}
        canMerge
        onChanged={() => {}}
      />
    );
    expect(screen.getByRole("button", { name: "Merge" })).toBeDisabled();
    rerender(
      <PullRequestCard
        sessionId="s1"
        pr={{ ...PR, mergeable: false }}
        canMerge
        onChanged={() => {}}
      />
    );
    expect(screen.getByRole("button", { name: "Merge" })).toBeDisabled();
  });

  it("offers no Merge to someone who can't manage the session, or on a merged PR", () => {
    const { rerender } = render(
      <PullRequestCard sessionId="s1" pr={PR} canMerge={false} onChanged={() => {}} />
    );
    expect(screen.queryByRole("button", { name: "Merge" })).not.toBeInTheDocument();
    rerender(
      <PullRequestCard
        sessionId="s1"
        pr={{ ...PR, status: { lifecycleState: "merged", isDraft: false } }}
        canMerge
        onChanged={() => {}}
      />
    );
    expect(screen.queryByRole("button", { name: "Merge" })).not.toBeInTheDocument();
    expect(screen.getByText("merged")).toBeInTheDocument();
  });
});

describe("PullRequestCard compact", () => {
  it("keeps the checks, merge and link for a narrow column", () => {
    render(<PullRequestCard sessionId="s1" pr={PR} canMerge onChanged={() => {}} compact />);
    expect(screen.getByRole("link", { name: /Add the PR card/ })).toHaveAttribute("href", PR.url);
    expect(screen.getByText("2 of 2 checks passed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Merge" })).toBeEnabled();
  });
});

describe("PullRequestsSection", () => {
  it("titles the section with the count once the session has a pull request", async () => {
    fetchMock.mockResolvedValue(Response.json({ pullRequests: [PR] }));
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <PullRequestsSection
          sessionId="s1"
          artifacts={[{ id: "artifact-1", type: "pr", metadata: { number: 27 } }]}
          canMerge
        />
      </SWRConfig>
    );
    expect(await screen.findByText("Pull requests (1)")).toBeInTheDocument();
    expect(screen.getByText("Add the PR card")).toBeInTheDocument();
  });

  it("renders nothing without a pull request", () => {
    const { container } = render(<PullRequestsSection sessionId="s1" artifacts={[]} canMerge />);
    expect(container).toBeEmptyDOMElement();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("PullRequestCards", () => {
  function renderCards(artifacts: Array<{ id: string; type: string; metadata?: unknown }>) {
    return render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <PullRequestCards sessionId="s1" artifacts={artifacts} canMerge />
      </SWRConfig>
    );
  }

  it("asks for nothing until the session has a pull request", () => {
    renderCards([{ id: "shot", type: "screenshot" }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("loads the session's pull requests once it has one", async () => {
    fetchMock.mockResolvedValue(Response.json({ pullRequests: [PR] }));
    renderCards([{ id: "artifact-1", type: "pr", metadata: { number: 27 } }]);
    expect(await screen.findByText("Add the PR card")).toBeInTheDocument();
    expect(String(fetchMock.mock.calls[0][0])).toBe("/api/sessions/s1/pull-requests/status");
  });
});
