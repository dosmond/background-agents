/**
 * Suggested repositories: the ones a person wants offered first when they start a session, in
 * their own order. Mirrors `@open-inspect/shared/types/repository-suggestions` (this app is outside
 * the npm workspaces, so it can't import it). The list is kept on the server, so every device a
 * person signs in on offers the same ones.
 */

import type { InstallationRepository } from "./api-types";

/** Most repositories a person may keep as suggestions; the server rejects more. */
export const MAX_SUGGESTED_REPOSITORIES = 20;

/** Recent repositories offered when someone hasn't chosen any suggestions yet. */
export const RECENT_SUGGESTION_LIMIT = 5;

/** Repositories listed below the suggestions before a search narrows them. */
export const REPO_LIST_LIMIT = 50;

export interface RepoRef {
  repoOwner: string;
  repoName: string;
}

/** Repository identities are case-insensitive; the server compares them the same way. */
export function repoKey(repo: RepoRef): string {
  return `${repo.repoOwner.toLowerCase()}/${repo.repoName.toLowerCase()}`;
}

export function refOf(repo: InstallationRepository): RepoRef {
  return { repoOwner: repo.owner, repoName: repo.name };
}

export function isSuggested(
  suggestions: readonly RepoRef[],
  repo: InstallationRepository
): boolean {
  const key = repoKey(refOf(repo));
  return suggestions.some((item) => repoKey(item) === key);
}

/** Adds a repository to the end of the suggestions, or takes it out; the limit stops additions. */
export function toggleSuggestion(suggestions: readonly RepoRef[], repo: RepoRef): RepoRef[] {
  const key = repoKey(repo);
  if (suggestions.some((item) => repoKey(item) === key)) {
    return suggestions.filter((item) => repoKey(item) !== key);
  }
  if (suggestions.length >= MAX_SUGGESTED_REPOSITORIES) return [...suggestions];
  return [...suggestions, { repoOwner: repo.repoOwner, repoName: repo.repoName }];
}

/** The repositories sessions ran in, most recent first, each once. */
export function recentRepos(
  sessions: readonly { repoOwner: string | null; repoName: string | null }[]
): RepoRef[] {
  const seen = new Set<string>();
  const recent: RepoRef[] = [];
  for (const session of sessions) {
    if (!session.repoOwner || !session.repoName) continue;
    const ref = { repoOwner: session.repoOwner, repoName: session.repoName };
    const key = repoKey(ref);
    if (seen.has(key)) continue;
    seen.add(key);
    recent.push(ref);
  }
  return recent;
}

/** `refs` resolved against the repositories the app can reach, in order; unreachable ones drop. */
export function resolveRepos(
  all: readonly InstallationRepository[],
  refs: readonly RepoRef[]
): InstallationRepository[] {
  const byKey = new Map(all.map((repo) => [repoKey(refOf(repo)), repo]));
  const resolved: InstallationRepository[] = [];
  for (const ref of refs) {
    const repo = byKey.get(repoKey(ref));
    if (repo) resolved.push(repo);
  }
  return resolved;
}

/**
 * What the new-session screen offers first: the person's own suggestions, or, until they choose
 * some, the repositories they worked in recently.
 */
export function offeredRepos(
  all: readonly InstallationRepository[],
  suggestions: readonly RepoRef[],
  recent: readonly RepoRef[]
): { repos: InstallationRepository[]; source: "suggested" | "recent" } {
  if (suggestions.length) return { repos: resolveRepos(all, suggestions), source: "suggested" };
  return { repos: resolveRepos(all, recent).slice(0, RECENT_SUGGESTION_LIMIT), source: "recent" };
}

/** Repositories whose full name contains `query`, alphabetically, at most `limit` of them. */
export function searchRepos(
  all: readonly InstallationRepository[],
  query: string,
  options: { limit?: number; exclude?: readonly InstallationRepository[] } = {}
): InstallationRepository[] {
  const needle = query.trim().toLowerCase();
  const excluded = new Set((options.exclude ?? []).map((repo) => repo.id));
  return all
    .filter((repo) => !excluded.has(repo.id))
    .filter((repo) => !needle || repo.fullName.toLowerCase().includes(needle))
    .sort((a, b) => a.fullName.localeCompare(b.fullName, undefined, { sensitivity: "base" }))
    .slice(0, options.limit ?? REPO_LIST_LIMIT);
}

/** "Good morning" and so on, for the hour of `now`. Before 5am still counts as evening. */
export function greeting(now: Date): string {
  const hour = now.getHours();
  if (hour < 5) return "Good evening";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}
