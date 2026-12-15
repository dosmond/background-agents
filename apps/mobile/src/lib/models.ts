/**
 * Which models a harness can run. Mirrors `harnessSupportsModel` in
 * `@open-inspect/shared/harnesses` (this app is outside the npm workspaces, so it can't import it):
 * Claude Agent runs Anthropic models, Codex OpenAI models, and OpenCode any. The control plane
 * refuses a prompt whose model the session's harness can't run, so this only narrows the picker.
 */
import type { HarnessId } from "./api-types";

export function harnessRuns(harness: HarnessId, model: string): boolean {
  if (harness === "claude") return model.startsWith("anthropic/");
  if (harness === "codex") return model.startsWith("openai/");
  return true;
}

/**
 * The models a running session can switch to: the enabled ones its harness runs, in their
 * enabled order. The session's own model is always offered, first if it isn't enabled any more,
 * so switching back to it is always possible.
 */
export function sessionModelChoices(
  harness: HarnessId,
  enabledModels: readonly string[],
  sessionModel: string | undefined
): string[] {
  const runnable = enabledModels.filter((model) => harnessRuns(harness, model));
  if (!sessionModel || runnable.includes(sessionModel)) return runnable;
  return [sessionModel, ...runnable];
}
