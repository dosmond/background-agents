import type { BackgroundTasks } from "../platform-ports";
import { deriveFallbackSessionTitle } from "./title";

export interface SessionAutoTitleServiceDeps {
  /** Whether the session still has no title (null or blank). */
  isTitleUnset: () => boolean;
  /** Write `title` only while the session is still untitled; the write owns that rule atomically. */
  applyTitleIfUnset: (title: string) => void;
  /** An AI title for the prompt, or null when generation is unavailable or failed. */
  generateTitle: (promptContent: string) => Promise<string | null>;
  backgroundTasks: BackgroundTasks;
}

/**
 * Names a session the harness left untitled, in two steps:
 *
 * 1. When the session's first prompt is sent, ask for an AI title from it in the background, so
 *    the session is named while its first turn is still running. Only an AI title is written
 *    here: without one, a harness `session_title` suggested mid-turn may still name the session.
 * 2. Once a turn settles while the session is still untitled, fall back to the prompt text. The
 *    AI is asked again only if step 1 never ran in this runtime activation (a session from before
 *    this trigger existed, or an evicted runtime), so one session costs one title request.
 *
 * Every write lands only while the title is still unset, so a manual rename or a harness
 * `session_title` that arrived first wins.
 */
export class SessionAutoTitleService {
  // One title request per runtime activation. The atomic only-if-unset write keeps an evicted
  // runtime correct anyway.
  private inFlight = false;
  private generationAttempted = false;
  // Prompt text to write if the in-flight request yields no title: set once a turn has settled.
  private fallbackTitle: string | null = null;

  constructor(private readonly deps: SessionAutoTitleServiceDeps) {}

  /** The session's first prompt was admitted: start an AI title for it. */
  offerFirstPromptTitle(promptContent: string): void {
    if (!deriveFallbackSessionTitle(promptContent)) return;
    if (this.inFlight || this.generationAttempted || !this.deps.isTitleUnset()) return;
    this.generate(promptContent);
  }

  /** A turn settled: make sure an untitled session ends up named from this prompt. */
  offerPromptTitle(promptContent: string): void {
    const fallbackTitle = deriveFallbackSessionTitle(promptContent);
    if (!fallbackTitle || !this.deps.isTitleUnset()) return;

    if (this.inFlight) {
      // The first prompt's request is still running; let it write the fallback if it fails.
      this.fallbackTitle ??= fallbackTitle;
      return;
    }
    if (this.generationAttempted) {
      this.deps.applyTitleIfUnset(fallbackTitle);
      return;
    }
    this.fallbackTitle = fallbackTitle;
    this.generate(promptContent);
  }

  private generate(promptContent: string): void {
    this.inFlight = true;
    this.generationAttempted = true;
    this.deps.backgroundTasks.submit(
      async () => {
        try {
          const generated = await this.deps.generateTitle(promptContent).catch(() => null);
          const title = generated ?? this.fallbackTitle;
          if (title) this.deps.applyTitleIfUnset(title);
        } finally {
          this.inFlight = false;
          this.fallbackTitle = null;
        }
      },
      { name: "session_title.auto" }
    );
  }
}
