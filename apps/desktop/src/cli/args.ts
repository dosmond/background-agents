/**
 * Splits a `--repo owner/name` value. Owners may be nested namespaces (group/subgroup), so the name
 * is the last segment.
 */
export function parseRepo(value: string): { repoOwner: string; repoName: string } {
  const at = value.lastIndexOf("/");
  if (at <= 0 || at === value.length - 1) {
    throw new Error(`--repo must look like owner/name, got "${value}"`);
  }
  return { repoOwner: value.slice(0, at), repoName: value.slice(at + 1) };
}
