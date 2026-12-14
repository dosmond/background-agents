import { describe, expect, it } from "vitest";
import {
  MAX_SUGGESTED_REPOSITORIES,
  repositorySuggestionsPayloadSchema,
  suggestedRepositoriesSchema,
} from "./repository-suggestions";

describe("suggested repositories", () => {
  it("keeps the given order and trims identifiers", () => {
    expect(
      suggestedRepositoriesSchema.parse([
        { repoOwner: " zeta ", repoName: "web " },
        { repoOwner: "acme", repoName: "api" },
      ])
    ).toEqual([
      { repoOwner: "zeta", repoName: "web" },
      { repoOwner: "acme", repoName: "api" },
    ]);
  });

  it("drops later case-insensitive duplicates, keeping the first", () => {
    expect(
      suggestedRepositoriesSchema.parse([
        { repoOwner: "Acme", repoName: "API" },
        { repoOwner: "acme", repoName: "web" },
        { repoOwner: "acme", repoName: "api" },
      ])
    ).toEqual([
      { repoOwner: "Acme", repoName: "API" },
      { repoOwner: "acme", repoName: "web" },
    ]);
  });

  it("accepts a nested owner but not a name with a slash or an empty segment", () => {
    expect(
      suggestedRepositoriesSchema.parse([{ repoOwner: "group/sub", repoName: "app" }])
    ).toEqual([{ repoOwner: "group/sub", repoName: "app" }]);
    for (const repository of [
      { repoOwner: "acme", repoName: "a/b" },
      { repoOwner: "group//sub", repoName: "app" },
      { repoOwner: "/group", repoName: "app" },
      { repoOwner: "group/", repoName: "app" },
      { repoOwner: " ", repoName: "app" },
      { repoOwner: "acme", repoName: "" },
      { repoOwner: "acme" },
    ]) {
      expect(
        suggestedRepositoriesSchema.safeParse([repository]).success,
        JSON.stringify(repository)
      ).toBe(false);
    }
  });

  it("allows at most MAX_SUGGESTED_REPOSITORIES entries", () => {
    const repositories = Array.from({ length: MAX_SUGGESTED_REPOSITORIES + 1 }, (_, index) => ({
      repoOwner: "acme",
      repoName: `repo-${index}`,
    }));
    expect(suggestedRepositoriesSchema.safeParse(repositories.slice(0, -1)).success).toBe(true);
    expect(suggestedRepositoriesSchema.safeParse(repositories).success).toBe(false);
  });

  it("requires the repositories field and nothing else in the payload", () => {
    expect(repositorySuggestionsPayloadSchema.safeParse({ repositories: [] }).success).toBe(true);
    expect(repositorySuggestionsPayloadSchema.safeParse({}).success).toBe(false);
    expect(
      repositorySuggestionsPayloadSchema.safeParse({ repositories: [], other: true }).success
    ).toBe(false);
  });
});
