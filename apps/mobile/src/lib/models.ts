/**
 * Which models a harness can run. Mirrors `harnessSupportsModel` in
 * `@open-inspect/shared/harnesses` (this app is outside the npm workspaces, so it can't import it):
 * Claude Agent runs Anthropic models, Codex OpenAI models, and OpenCode any. The control plane
 * refuses a prompt whose model the session's harness can't run, so this only narrows the picker.
 */
import type { HarnessId, TimelineEnvelope } from "./api-types";

export function harnessRuns(harness: HarnessId, model: string): boolean {
  if (harness === "claude") return model.startsWith("anthropic/");
  if (harness === "codex") return model.startsWith("openai/");
  return true;
}

/**
 * The models a running session can switch to: the enabled ones its harness runs, in their
 * enabled order. The models it uses (its own, and the one its latest prompt ran on) are always
 * offered, first if they aren't enabled any more, so switching back to them is always possible.
 */
export function sessionModelChoices(
  harness: HarnessId,
  enabledModels: readonly string[],
  inUse: readonly (string | undefined)[]
): string[] {
  const runnable = enabledModels.filter((model) => harnessRuns(harness, model));
  const missing = inUse.filter(
    (model, index): model is string =>
      Boolean(model) && !runnable.includes(model!) && inUse.indexOf(model) === index
  );
  return [...missing, ...runnable];
}

/**
 * The model the session's latest prompt ran on, which a prompt can switch from the session's own,
 * or undefined when the latest prompt (or an older event) doesn't record one.
 */
export function latestPromptModel(envelopes: readonly TimelineEnvelope[]): string | undefined {
  let latestSequence = -Infinity;
  let model: string | undefined;
  for (const { event, timelineSequence } of envelopes) {
    if (event.type !== "user_message" || timelineSequence < latestSequence) continue;
    latestSequence = timelineSequence;
    model = typeof event.model === "string" ? event.model : undefined;
  }
  return model;
}
