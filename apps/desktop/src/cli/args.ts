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

/**
 * The harness for a session that names none: Claude Agent, which can use a connected Claude
 * subscription (the server's own default, OpenCode, needs an API key for Anthropic models). A
 * model from another provider goes to OpenCode, since Claude Agent runs Anthropic models only.
 * Matches the mobile app's default (apps/mobile/src/app/new.tsx).
 */
export function defaultHarness(model: string | undefined): "claude" | "opencode" {
  return model && !model.startsWith("anthropic/") ? "opencode" : "claude";
}
