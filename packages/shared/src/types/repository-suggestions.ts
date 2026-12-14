/**
 * A person's suggested repositories: the ones they want offered first when they start a new
 * session, in their own order. The mobile app's repository picker shows them at the top.
 */

import { z } from "zod";
import { validateRepositoryPathSegments, type RepositoryPair } from "./repositories";

/** Most repositories a person may keep as suggestions. */
export const MAX_SUGGESTED_REPOSITORIES = 20;

/** Longest accepted owner. Owners may be nested namespaces (`group/subgroup`), so it is generous. */
export const SUGGESTED_REPOSITORY_OWNER_MAX_LENGTH = 255;

/** Longest accepted repository name, a single path segment. */
export const SUGGESTED_REPOSITORY_NAME_MAX_LENGTH = 100;

/**
 * One suggestion. The owner may contain `/` (a nested namespace) but no empty segment; the name is
 * a single segment. Both are trimmed, and keep the case the person gave.
 */
export const suggestedRepositorySchema = z
  .object({
    repoOwner: z.string().trim().min(1).max(SUGGESTED_REPOSITORY_OWNER_MAX_LENGTH),
    repoName: z
      .string()
      .trim()
      .min(1)
      .max(SUGGESTED_REPOSITORY_NAME_MAX_LENGTH)
      .refine((name) => !name.includes("/"), { message: "repoName must not contain '/'" }),
  })
  .refine(
    (repository) =>
      validateRepositoryPathSegments(repository.repoOwner, repository.repoName) !== null,
    { message: "repoOwner must not have empty namespace segments" }
  );

export type SuggestedRepository = RepositoryPair;

/** Identity of a suggestion for duplicate detection: repository identities are case-insensitive. */
export function suggestedRepositoryKey(repository: SuggestedRepository): string {
  return `${repository.repoOwner.toLowerCase()}/${repository.repoName.toLowerCase()}`;
}

/** The suggestions in order, without later duplicates of an earlier entry. */
export function dedupeSuggestedRepositories(
  repositories: readonly SuggestedRepository[]
): SuggestedRepository[] {
  const seen = new Set<string>();
  const unique: SuggestedRepository[] = [];
  for (const repository of repositories) {
    const key = suggestedRepositoryKey(repository);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push({ repoOwner: repository.repoOwner, repoName: repository.repoName });
  }
  return unique;
}

/** A person's ordered suggestions: bounded, then de-duplicated keeping the first occurrence. */
export const suggestedRepositoriesSchema = z
  .array(suggestedRepositorySchema)
  .max(MAX_SUGGESTED_REPOSITORIES, {
    message: `repositories must contain at most ${MAX_SUGGESTED_REPOSITORIES} entries`,
  })
  .transform(dedupeSuggestedRepositories);

/** The body of `PUT /repository-suggestions`, and the shape both routes answer with. */
export const repositorySuggestionsPayloadSchema = z.strictObject({
  repositories: suggestedRepositoriesSchema,
});

export interface RepositorySuggestionsResponse {
  repositories: SuggestedRepository[];
}
