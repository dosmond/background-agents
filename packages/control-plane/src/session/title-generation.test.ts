import { describe, expect, it, vi } from "vitest";
import type { Logger } from "../logger";
import {
  SESSION_TITLE_GENERATION_MAX_TOKENS,
  SESSION_TITLE_PROMPT_MAX_CHARS,
  createSessionTitleGenerator,
  sanitizeGeneratedTitle,
} from "./title-generation";

function createLog(): Logger {
  const log = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: vi.fn(),
  };
  log.child.mockReturnValue(log);
  return log as unknown as Logger;
}

function messagesResponse(text: string, stopReason = "end_turn"): Response {
  return Response.json({ stop_reason: stopReason, content: [{ type: "text", text }] });
}

function makeGenerator(
  options: {
    apiKey?: string | null;
    fetchImpl?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  } = {}
) {
  const fetchImpl = vi.fn(options.fetchImpl ?? (async () => messagesResponse("Fix flaky login")));
  const log = createLog();
  const generate = createSessionTitleGenerator({
    readAnthropicApiKey: async () =>
      options.apiKey === undefined ? "sk-ant-test" : options.apiKey,
    fetchImpl: fetchImpl as unknown as typeof fetch,
    log,
    baseUrl: "https://anthropic.test",
  });
  return { generate, fetchImpl, log };
}

describe("createSessionTitleGenerator", () => {
  it("asks Claude Haiku for a title with the connected Anthropic key", async () => {
    const h = makeGenerator();

    await expect(h.generate("Please fix the flaky login test")).resolves.toBe("Fix flaky login");

    expect(h.fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = h.fetchImpl.mock.calls[0];
    expect(url).toBe("https://anthropic.test/v1/messages");
    const headers = init?.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("sk-ant-test");
    expect(headers["anthropic-version"]).toEqual(expect.any(String));
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({
      model: "claude-haiku-5-5",
      max_tokens: SESSION_TITLE_GENERATION_MAX_TOKENS,
      thinking: { type: "disabled" },
    });
    expect(body.messages).toEqual([
      { role: "user", content: "<request>\nPlease fix the flaky login test\n</request>" },
    ]);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("caps the prompt sent to the model", async () => {
    const h = makeGenerator();

    await h.generate("x".repeat(SESSION_TITLE_PROMPT_MAX_CHARS + 500));

    const body = JSON.parse(String(h.fetchImpl.mock.calls[0][1]?.body));
    expect(body.messages[0].content).toHaveLength(
      SESSION_TITLE_PROMPT_MAX_CHARS + "<request>\n\n</request>".length
    );
  });

  it("makes no request when no Anthropic key is connected", async () => {
    const h = makeGenerator({ apiKey: null });

    await expect(h.generate("prompt")).resolves.toBeNull();
    expect(h.fetchImpl).not.toHaveBeenCalled();
  });

  it("resolves null when the key cannot be read", async () => {
    const log = createLog();
    const generate = createSessionTitleGenerator({
      readAnthropicApiKey: async () => {
        throw new Error("decrypt failed");
      },
      fetchImpl: vi.fn() as unknown as typeof fetch,
      log,
    });

    await expect(generate("prompt")).resolves.toBeNull();
    expect(log.info).toHaveBeenCalledWith(
      "session_title.generate",
      expect.objectContaining({ outcome: "credential_unavailable" })
    );
  });

  it.each([
    ["an HTTP error", async () => new Response("bad key sk-ant-…abcd", { status: 401 })],
    ["a network error", async () => Promise.reject(new TypeError("fetch failed"))],
    [
      "a timeout",
      async () => Promise.reject(new DOMException("The operation timed out", "TimeoutError")),
    ],
    ["a non-JSON body", async () => new Response("<html>", { status: 200 })],
    ["a malformed body", async () => Response.json({ nope: true })],
    ["a refusal", async () => messagesResponse("", "refusal")],
    ["an empty reply", async () => messagesResponse("  \n ")],
  ])("resolves null on %s", async (_label, fetchImpl) => {
    const h = makeGenerator({ fetchImpl });

    await expect(h.generate("prompt")).resolves.toBeNull();
  });

  it("never logs the prompt or the key", async () => {
    const h = makeGenerator({
      fetchImpl: async () => new Response("echo sk-ant-test", { status: 401 }),
    });

    await h.generate("secret prompt text");

    const logged = JSON.stringify(vi.mocked(h.log.info).mock.calls);
    expect(logged).not.toContain("secret prompt text");
    expect(logged).not.toContain("sk-ant-test");
    expect(logged).toContain('"upstream_status":401');
  });
});

describe("sanitizeGeneratedTitle", () => {
  it.each([
    ['"Fix flaky login test"', "Fix flaky login test"],
    ["Title: Fix flaky login test.", "Fix flaky login test"],
    ["**Fix flaky login test**", "Fix flaky login test"],
    ["\n\nFix flaky login test\nBecause the test is flaky", "Fix flaky login test"],
    ["   ", null],
  ])("cleans %j", (input, expected) => {
    expect(sanitizeGeneratedTitle(input)).toBe(expected);
  });

  it("truncates an overlong reply on a word boundary", () => {
    const title = sanitizeGeneratedTitle("word ".repeat(40));
    expect(title).not.toBeNull();
    expect(title!.length).toBeLessThanOrEqual(81);
    expect(title!.endsWith("…")).toBe(true);
  });
});
