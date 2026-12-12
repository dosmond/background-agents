import { describe, expect, it, vi } from "vitest";
import { createTestBackgroundTasks } from "../background-tasks.test-support";
import { SessionAutoTitleService } from "./auto-title-service";

function makeHarness(
  options: {
    titleUnset?: boolean;
    generateTitle?: (prompt: string) => Promise<string | null>;
  } = {}
) {
  let unset = options.titleUnset ?? true;
  const backgroundTasks = createTestBackgroundTasks();
  const applyTitleIfUnset = vi.fn((_title: string) => {
    unset = false;
  });
  const generateTitle = vi.fn(options.generateTitle ?? (async () => "Generated title"));
  const service = new SessionAutoTitleService({
    isTitleUnset: () => unset,
    applyTitleIfUnset,
    generateTitle,
    backgroundTasks,
  });
  return { service, backgroundTasks, applyTitleIfUnset, generateTitle };
}

describe("SessionAutoTitleService", () => {
  it("applies the generated title in the background", async () => {
    const h = makeHarness();

    h.service.offerPromptTitle("Fix the flaky login test");

    expect(h.backgroundTasks.submissions.map((s) => s.name)).toEqual(["session_title.auto"]);
    await h.backgroundTasks.settle();
    expect(h.generateTitle).toHaveBeenCalledWith("Fix the flaky login test");
    expect(h.applyTitleIfUnset).toHaveBeenCalledExactlyOnceWith("Generated title");
  });

  it("falls back to the prompt text when generation is unavailable", async () => {
    const h = makeHarness({ generateTitle: async () => null });

    h.service.offerPromptTitle("  Fix the flaky\n\nlogin test");
    await h.backgroundTasks.settle();

    expect(h.applyTitleIfUnset).toHaveBeenCalledExactlyOnceWith("Fix the flaky");
  });

  it("falls back to the prompt text when generation throws", async () => {
    const h = makeHarness({
      generateTitle: async () => {
        throw new Error("boom");
      },
    });

    h.service.offerPromptTitle("Fix the flaky login test");
    await h.backgroundTasks.settle();

    expect(h.applyTitleIfUnset).toHaveBeenCalledExactlyOnceWith("Fix the flaky login test");
    expect(h.backgroundTasks.failures).toEqual([]);
  });

  it("does nothing when the session already has a title", async () => {
    const h = makeHarness({ titleUnset: false });

    h.service.offerPromptTitle("Fix the flaky login test");
    await h.backgroundTasks.settle();

    expect(h.backgroundTasks.submissions).toEqual([]);
    expect(h.generateTitle).not.toHaveBeenCalled();
    expect(h.applyTitleIfUnset).not.toHaveBeenCalled();
  });

  it("does nothing for a prompt with no usable text", () => {
    const h = makeHarness();

    h.service.offerPromptTitle("  \n\t ");

    expect(h.backgroundTasks.submissions).toEqual([]);
    expect(h.generateTitle).not.toHaveBeenCalled();
  });

  it("starts one request while another is in flight, and writes the fallback without asking again", async () => {
    let resolveFirst!: (title: string | null) => void;
    const h = makeHarness({
      generateTitle: () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
    });
    // Keep the title unset after the first apply, as when a write loses its race.
    h.applyTitleIfUnset.mockImplementation(() => {});

    h.service.offerPromptTitle("First prompt");
    h.service.offerPromptTitle("Second prompt");
    expect(h.generateTitle).toHaveBeenCalledTimes(1);

    resolveFirst(null);
    await h.backgroundTasks.settle();
    h.service.offerPromptTitle("Third prompt");

    expect(h.generateTitle).toHaveBeenCalledTimes(1);
    expect(h.applyTitleIfUnset.mock.calls).toEqual([["First prompt"], ["Third prompt"]]);
  });

  describe("first prompt", () => {
    it("applies the generated title in the background, before any turn settles", async () => {
      const h = makeHarness();

      h.service.offerFirstPromptTitle("Fix the flaky login test");

      expect(h.backgroundTasks.submissions.map((s) => s.name)).toEqual(["session_title.auto"]);
      await h.backgroundTasks.settle();
      expect(h.generateTitle).toHaveBeenCalledExactlyOnceWith("Fix the flaky login test");
      expect(h.applyTitleIfUnset).toHaveBeenCalledExactlyOnceWith("Generated title");
    });

    it("does nothing when the session already has a title, such as a manual one", async () => {
      const h = makeHarness({ titleUnset: false });

      h.service.offerFirstPromptTitle("Fix the flaky login test");
      await h.backgroundTasks.settle();

      expect(h.generateTitle).not.toHaveBeenCalled();
      expect(h.applyTitleIfUnset).not.toHaveBeenCalled();
    });

    it("writes no prompt-text title itself when generation yields none", async () => {
      const h = makeHarness({ generateTitle: async () => null });

      h.service.offerFirstPromptTitle("Fix the flaky login test");
      await h.backgroundTasks.settle();

      expect(h.applyTitleIfUnset).not.toHaveBeenCalled();
    });

    it("lets the settled turn fall back to the prompt text without generating twice", async () => {
      const h = makeHarness({ generateTitle: async () => null });

      h.service.offerFirstPromptTitle("Fix the flaky login test");
      await h.backgroundTasks.settle();
      h.service.offerPromptTitle("Fix the flaky login test");
      await h.backgroundTasks.settle();

      expect(h.generateTitle).toHaveBeenCalledTimes(1);
      expect(h.applyTitleIfUnset).toHaveBeenCalledExactlyOnceWith("Fix the flaky login test");
    });

    it("does not generate again when the turn settles after the title landed", async () => {
      const h = makeHarness();

      h.service.offerFirstPromptTitle("Fix the flaky login test");
      await h.backgroundTasks.settle();
      h.service.offerPromptTitle("Fix the flaky login test");
      await h.backgroundTasks.settle();

      expect(h.generateTitle).toHaveBeenCalledTimes(1);
      expect(h.applyTitleIfUnset).toHaveBeenCalledExactlyOnceWith("Generated title");
    });

    it("hands the fallback to a request still in flight when the turn settles first", async () => {
      let resolveTitle!: (title: string | null) => void;
      const h = makeHarness({
        generateTitle: () =>
          new Promise((resolve) => {
            resolveTitle = resolve;
          }),
      });

      h.service.offerFirstPromptTitle("Fix the flaky login test");
      h.service.offerPromptTitle("Fix the flaky login test");
      expect(h.applyTitleIfUnset).not.toHaveBeenCalled();
      resolveTitle(null);
      await h.backgroundTasks.settle();

      expect(h.generateTitle).toHaveBeenCalledTimes(1);
      expect(h.applyTitleIfUnset).toHaveBeenCalledExactlyOnceWith("Fix the flaky login test");
    });

    it("starts only one request when offered again", async () => {
      const h = makeHarness({ generateTitle: async () => null });

      h.service.offerFirstPromptTitle("First");
      h.service.offerFirstPromptTitle("First");
      await h.backgroundTasks.settle();
      h.service.offerFirstPromptTitle("First");
      await h.backgroundTasks.settle();

      expect(h.generateTitle).toHaveBeenCalledTimes(1);
    });
  });
});
