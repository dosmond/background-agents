/**
 * Which models a harness can run. Mirrors `harnessSupportsModel` in
 * `@open-inspect/shared/harnesses` (this app is outside the npm workspaces, so it can't import it):
 * Claude Agent runs Anthropic models, Codex OpenAI models, and OpenCode any. The control plane
 * refuses a prompt whose model the session's harness can't run, so this only narrows the picker.
 */
import type { HarnessId, ReasoningConfig, TimelineEnvelope } from "./api-types";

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

/** The first of `candidates` the model offers, else its default; undefined without reasoning. */
export function resolveEffort(
  config: ReasoningConfig | undefined,
  ...candidates: readonly (string | null | undefined)[]
): string | undefined {
  return (
    candidates.find((effort): effort is string =>
      Boolean(effort && config?.efforts.includes(effort))
    ) ?? config?.default
  );
}

/**
 * The model and reasoning effort the session's latest prompt ran on, which a prompt can switch
 * from the session's own. Each is undefined when the latest prompt (or an older event) doesn't
 * record it.
 */
export function latestPromptSelection(envelopes: readonly TimelineEnvelope[]): {
  model?: string;
  effort?: string;
} {
  let latestSequence = -Infinity;
  let latest: { model?: string; effort?: string } = {};
  for (const { event, timelineSequence } of envelopes) {
    if (event.type !== "user_message" || timelineSequence < latestSequence) continue;
    latestSequence = timelineSequence;
    latest = {
      model: typeof event.model === "string" ? event.model : undefined,
      effort: typeof event.reasoningEffort === "string" ? event.reasoningEffort : undefined,
    };
  }
  return latest;
}
