/**
 * A person's suggested repositories: the list the mobile app offers first when starting a new
 * session, read and saved with the app's personal access token.
 */

import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { MAX_SUGGESTED_REPOSITORIES } from "@open-inspect/shared/types/repository-suggestions";
import { RepositorySuggestionPreferencesStore } from "../../src/db/repository-suggestion-preferences";
import {
  issueToken,
  OTHER,
  OWNER,
  seedTokenOwners,
  withToken,
} from "./personal-access-token-helpers";

beforeEach(seedTokenOwners);

async function save(token: string, repositories: unknown) {
  return withToken(token, "/repository-suggestions", {
    method: "PUT",
    body: { repositories },
  });
}

describe("GET and PUT /repository-suggestions", () => {
  it("returns no suggestions before any are saved", async () => {
    const token = await issueToken(OWNER, ["sessions.read"]);

    const response = await withToken(token, "/repository-suggestions");

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    await expect(response.json()).resolves.toEqual({ repositories: [] });
  });

  it("saves the caller's list in their order and reads it back", async () => {
    const token = await issueToken(OWNER, ["sessions.read"]);
    const repositories = [
      { repoOwner: "zeta", repoName: "web" },
      { repoOwner: "acme", repoName: "api" },
      { repoOwner: "group/sub", repoName: "app" },
    ];

    const saved = await save(token, repositories);
    expect(saved.status).toBe(200);
    await expect(saved.json()).resolves.toEqual({ repositories });

    const reread = await withToken(token, "/repository-suggestions");
    await expect(reread.json()).resolves.toEqual({ repositories });

    // Saving again replaces the list, including with an empty one.
    const reordered = [repositories[2], repositories[0]];
    await expect((await save(token, reordered)).json()).resolves.toEqual({
      repositories: reordered,
    });
    await expect((await save(token, [])).json()).resolves.toEqual({ repositories: [] });
    await expect((await withToken(token, "/repository-suggestions")).json()).resolves.toEqual({
      repositories: [],
    });
  });

  it("trims entries and drops case-insensitive duplicates, keeping the first", async () => {
    const token = await issueToken(OWNER, ["sessions.read"]);

    const saved = await save(token, [
      { repoOwner: " Acme ", repoName: "API" },
      { repoOwner: "group/sub", repoName: "app" },
      { repoOwner: "acme", repoName: "api" },
      { repoOwner: "GROUP/Sub", repoName: "App" },
    ]);

    const expected = [
      { repoOwner: "Acme", repoName: "API" },
      { repoOwner: "group/sub", repoName: "app" },
    ];
    expect(saved.status).toBe(200);
    await expect(saved.json()).resolves.toEqual({ repositories: expected });
    await expect(new RepositorySuggestionPreferencesStore(env.DB).get(OWNER)).resolves.toEqual(
      expected
    );
  });

  it("rejects more than MAX_SUGGESTED_REPOSITORIES entries and malformed ones", async () => {
    const token = await issueToken(OWNER, ["sessions.read"]);
    const tooMany = Array.from({ length: MAX_SUGGESTED_REPOSITORIES + 1 }, (_, index) => ({
      repoOwner: "acme",
      repoName: `repo-${index}`,
    }));

    expect((await save(token, tooMany)).status).toBe(400);
    for (const repositories of [
      [{ repoOwner: "acme", repoName: "a/b" }],
      [{ repoOwner: "", repoName: "api" }],
      [{ repoOwner: "group//sub", repoName: "api" }],
      [{ repoOwner: "acme" }],
      "acme/api",
    ]) {
      const response = await save(token, repositories);
      expect(response.status, JSON.stringify(repositories)).toBe(400);
    }
    const missing = await withToken(token, "/repository-suggestions", { method: "PUT", body: {} });
    expect(missing.status).toBe(400);

    await expect(new RepositorySuggestionPreferencesStore(env.DB).get(OWNER)).resolves.toEqual([]);
  });

  it("keeps each person's list to themselves", async () => {
    const ownerToken = await issueToken(OWNER, ["sessions.read"]);
    const otherToken = await issueToken(OTHER, ["sessions.read"]);

    await save(ownerToken, [{ repoOwner: "acme", repoName: "api" }]);
    await save(otherToken, [{ repoOwner: "other", repoName: "web" }]);

    await expect((await withToken(ownerToken, "/repository-suggestions")).json()).resolves.toEqual({
      repositories: [{ repoOwner: "acme", repoName: "api" }],
    });
    await expect((await withToken(otherToken, "/repository-suggestions")).json()).resolves.toEqual({
      repositories: [{ repoOwner: "other", repoName: "web" }],
    });
  });

  it("refuses a token without sessions.read", async () => {
    const token = await issueToken(OWNER, ["repositories.read"]);

    expect((await withToken(token, "/repository-suggestions")).status).toBe(403);
    expect((await save(token, [{ repoOwner: "acme", repoName: "api" }])).status).toBe(403);
    await expect(new RepositorySuggestionPreferencesStore(env.DB).get(OWNER)).resolves.toEqual([]);
  });

  it("reads unreadable stored data as no suggestions", async () => {
    await env.DB.prepare(
      `INSERT INTO repository_suggestion_preferences (user_id, repositories, updated_at)
       VALUES (?, ?, ?)`
    )
      .bind(OWNER, "not json", Date.now())
      .run();
    const token = await issueToken(OWNER, ["sessions.read"]);

    const response = await withToken(token, "/repository-suggestions");

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ repositories: [] });
  });
});
