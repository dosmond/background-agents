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
 * Names a session the harness left untitled. Once a turn settles while the session is still
 * untitled, ask for an AI title from that turn's prompt in the background; if generation is
 * unavailable or fails, use the prompt text instead. Either way the write lands only while the
 * title is still unset, so a manual rename or a harness `session_title` that arrived first wins.
 */
export class SessionAutoTitleService {
  // One title request per runtime activation; a later turn settling while it runs must not start
  // a second paid request. The atomic only-if-unset write keeps an evicted runtime correct anyway.
  private inFlight = false;

  constructor(private readonly deps: SessionAutoTitleServiceDeps) {}

  offerPromptTitle(promptContent: string): void {
    const fallbackTitle = deriveFallbackSessionTitle(promptContent);
    if (!fallbackTitle || this.inFlight || !this.deps.isTitleUnset()) return;

    this.inFlight = true;
    this.deps.backgroundTasks.submit(
      async () => {
        try {
          const generated = await this.deps.generateTitle(promptContent).catch(() => null);
          this.deps.applyTitleIfUnset(generated ?? fallbackTitle);
        } finally {
          this.inFlight = false;
        }
      },
      { name: "session_title.auto" }
    );
  }
}
