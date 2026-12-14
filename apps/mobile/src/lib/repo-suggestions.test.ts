import { describe, expect, it } from "vitest";

import type { InstallationRepository } from "./api-types";
import {
  greeting,
  isSuggested,
  MAX_SUGGESTED_REPOSITORIES,
  offeredRepos,
  recentRepos,
  RECENT_SUGGESTION_LIMIT,
  resolveRepos,
  searchRepos,
  toggleSuggestion,
} from "./repo-suggestions";

let nextId = 1;
function repo(fullName: string): InstallationRepository {
  const slash = fullName.lastIndexOf("/");
  return {
    id: nextId++,
    owner: fullName.slice(0, slash),
    name: fullName.slice(slash + 1),
    fullName,
    description: null,
    private: false,
    defaultBranch: "main",
    archived: false,
  };
}

const api = repo("acme/api");
const web = repo("acme/web");
const nested = repo("group/sub/tool");
const all = [web, nested, api];

describe("toggleSuggestion", () => {
  it("adds to the end and removes regardless of case", () => {
    const added = toggleSuggestion([{ repoOwner: "acme", repoName: "web" }], {
      repoOwner: "acme",
      repoName: "api",
    });
    expect(added).toEqual([
      { repoOwner: "acme", repoName: "web" },
      { repoOwner: "acme", repoName: "api" },
    ]);
    expect(toggleSuggestion(added, { repoOwner: "ACME", repoName: "Web" })).toEqual([
      { repoOwner: "acme", repoName: "api" },
    ]);
  });

  it("stops adding at the limit but still removes", () => {
    const full = Array.from({ length: MAX_SUGGESTED_REPOSITORIES }, (_, index) => ({
      repoOwner: "acme",
      repoName: `repo-${index}`,
    }));
    expect(toggleSuggestion(full, { repoOwner: "acme", repoName: "extra" })).toHaveLength(
      MAX_SUGGESTED_REPOSITORIES
    );
    expect(toggleSuggestion(full, { repoOwner: "acme", repoName: "repo-0" })).toHaveLength(
      MAX_SUGGESTED_REPOSITORIES - 1
    );
  });
});

describe("resolveRepos", () => {
  it("keeps the given order, matches case-insensitively and drops unreachable ones", () => {
    expect(
      resolveRepos(all, [
        { repoOwner: "Group/Sub", repoName: "tool" },
        { repoOwner: "acme", repoName: "gone" },
        { repoOwner: "acme", repoName: "api" },
      ])
    ).toEqual([nested, api]);
  });
});

describe("recentRepos", () => {
  it("lists each repository once, most recent first, skipping sessions without one", () => {
    expect(
      recentRepos([
        { repoOwner: "acme", repoName: "web" },
        { repoOwner: null, repoName: null },
        { repoOwner: "acme", repoName: "api" },
        { repoOwner: "ACME", repoName: "WEB" },
      ])
    ).toEqual([
      { repoOwner: "acme", repoName: "web" },
      { repoOwner: "acme", repoName: "api" },
    ]);
  });
});

describe("offeredRepos", () => {
  it("offers the person's suggestions when they have any", () => {
    expect(
      offeredRepos(
        all,
        [{ repoOwner: "acme", repoName: "api" }],
        [{ repoOwner: "acme", repoName: "web" }]
      )
    ).toEqual({ repos: [api], source: "suggested" });
  });

  it("falls back to recent repositories, capped", () => {
    const many = Array.from({ length: RECENT_SUGGESTION_LIMIT + 2 }, (_, index) =>
      repo(`acme/r${index}`)
    );
    const offered = offeredRepos(
      many,
      [],
      recentRepos(
        many.map((item) => ({
          repoOwner: item.owner,
          repoName: item.name,
        }))
      )
    );
    expect(offered.source).toBe("recent");
    expect(offered.repos).toHaveLength(RECENT_SUGGESTION_LIMIT);
  });
});

describe("searchRepos", () => {
  it("filters by full name, sorts and excludes", () => {
    expect(searchRepos(all, "")).toEqual([api, web, nested]);
    expect(searchRepos(all, "SUB")).toEqual([nested]);
    expect(searchRepos(all, "acme", { exclude: [api] })).toEqual([web]);
    expect(searchRepos(all, "", { limit: 1 })).toEqual([api]);
  });
});

describe("isSuggested", () => {
  it("compares without regard to case", () => {
    expect(isSuggested([{ repoOwner: "Acme", repoName: "API" }], api)).toBe(true);
    expect(isSuggested([], api)).toBe(false);
  });
});

describe("greeting", () => {
  it("follows the hour", () => {
    expect(greeting(new Date(2026, 0, 1, 3))).toBe("Good evening");
    expect(greeting(new Date(2026, 0, 1, 9))).toBe("Good morning");
    expect(greeting(new Date(2026, 0, 1, 14))).toBe("Good afternoon");
    expect(greeting(new Date(2026, 0, 1, 20))).toBe("Good evening");
  });
});
