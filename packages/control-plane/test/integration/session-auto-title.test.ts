import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanD1Tables } from "./cleanup";
import { connectProviderApiKey } from "./connected-providers";
import { initSession, queryDO, seedMessage } from "./helpers";

const PROMPT = "Please fix the flaky login test in the auth package";
const ANTHROPIC_MESSAGES_URL = "https://api.anthropic.com/v1/messages";

/** Answer Anthropic Messages calls with `respond`; every other request goes to the real fetch. */
function stubAnthropic(respond: (init?: RequestInit) => Response) {
  const realFetch = globalThis.fetch;
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) =>
      String(input) === ANTHROPIC_MESSAGES_URL ? respond(init) : realFetch(input, init)
    );
}

function anthropicCalls(spy: ReturnType<typeof stubAnthropic>) {
  return spy.mock.calls.filter(([input]) => String(input) === ANTHROPIC_MESSAGES_URL);
}

async function completeFirstTurn(stub: DurableObjectStub): Promise<void> {
  const [participant] = await queryDO<{ id: string }>(
    stub,
    "SELECT id FROM participants WHERE user_id = 'user-1'"
  );
  const messageId = `msg-${crypto.randomUUID()}`;
  await seedMessage(stub, {
    id: messageId,
    authorId: participant.id,
    content: PROMPT,
    source: "web",
    status: "processing",
    createdAt: Date.now() - 1000,
    startedAt: Date.now() - 500,
  });
  const res = await stub.fetch("http://internal/internal/sandbox-event", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "execution_complete",
      messageId,
      success: true,
      sandboxId: "sb-1",
      timestamp: Date.now() / 1000,
    }),
  });
  expect(res.status).toBe(200);
}

async function sendPrompt(stub: DurableObjectStub, content = PROMPT): Promise<void> {
  const res = await stub.fetch("http://internal/internal/prompt", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content, authorId: "user-1", source: "web" }),
  });
  expect(res.status).toBe(200);
}

async function readTitles(stub: DurableObjectStub, sessionName: string) {
  const [session] = await queryDO<{ title: string | null }>(stub, "SELECT title FROM session");
  const indexed = await env.DB.prepare("SELECT title FROM sessions WHERE id = ?")
    .bind(sessionName)
    .first<{ title: string | null }>();
  return { session: session.title, index: indexed?.title ?? null };
}

describe("first-prompt session title", () => {
  beforeEach(cleanD1Tables);
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("falls back to the prompt text when no Anthropic key is connected", async () => {
    const fetchSpy = stubAnthropic(() => {
      throw new Error("No title request expected without a connected key");
    });
    const { stub, sessionName } = await initSession();

    await completeFirstTurn(stub);

    await vi.waitFor(async () => {
      expect(await readTitles(stub, sessionName)).toEqual({ session: PROMPT, index: PROMPT });
    });
    expect(anthropicCalls(fetchSpy)).toEqual([]);
  });

  it("uses a Claude-generated title when an Anthropic key is connected", async () => {
    await connectProviderApiKey("anthropic", { ANTHROPIC_API_KEY: "sk-ant-integration" });
    const fetchSpy = stubAnthropic((init) => {
      expect(new Headers(init?.headers).get("x-api-key")).toBe("sk-ant-integration");
      return Response.json({
        stop_reason: "end_turn",
        content: [{ type: "text", text: "Fix flaky login test" }],
      });
    });
    const { stub, sessionName } = await initSession();

    await completeFirstTurn(stub);

    await vi.waitFor(async () => {
      expect(await readTitles(stub, sessionName)).toEqual({
        session: "Fix flaky login test",
        index: "Fix flaky login test",
      });
    });
    expect(anthropicCalls(fetchSpy)).toHaveLength(1);
  });

  it("falls back to the prompt text when the title request fails", async () => {
    await connectProviderApiKey("anthropic", { ANTHROPIC_API_KEY: "sk-ant-integration" });
    const fetchSpy = stubAnthropic(() => new Response("overloaded", { status: 529 }));
    const { stub, sessionName } = await initSession();

    await completeFirstTurn(stub);

    await vi.waitFor(async () => {
      expect(await readTitles(stub, sessionName)).toEqual({ session: PROMPT, index: PROMPT });
    });
    expect(anthropicCalls(fetchSpy)).toHaveLength(1);
  });

  it("never replaces a title the session already has", async () => {
    await connectProviderApiKey("anthropic", { ANTHROPIC_API_KEY: "sk-ant-integration" });
    const fetchSpy = stubAnthropic(() => {
      throw new Error("No title request expected for a titled session");
    });
    const { stub } = await initSession({ title: "Manual title" });

    await completeFirstTurn(stub);

    const [session] = await queryDO<{ title: string }>(stub, "SELECT title FROM session");
    expect(session.title).toBe("Manual title");
    expect(anthropicCalls(fetchSpy)).toEqual([]);
  });

  describe("when the first prompt is sent", () => {
    it("names the session from the prompt before its turn finishes", async () => {
      await connectProviderApiKey("anthropic", { ANTHROPIC_API_KEY: "sk-ant-integration" });
      const fetchSpy = stubAnthropic((init) => {
        expect(String(init?.body)).toContain(PROMPT);
        return Response.json({
          stop_reason: "end_turn",
          content: [{ type: "text", text: "Fix flaky login test" }],
        });
      });
      const { stub, sessionName } = await initSession();

      await sendPrompt(stub);

      await vi.waitFor(async () => {
        expect(await readTitles(stub, sessionName)).toEqual({
          session: "Fix flaky login test",
          index: "Fix flaky login test",
        });
      });
      expect(anthropicCalls(fetchSpy)).toHaveLength(1);
    });

    it("asks once, for the first prompt only", async () => {
      await connectProviderApiKey("anthropic", { ANTHROPIC_API_KEY: "sk-ant-integration" });
      const fetchSpy = stubAnthropic(() =>
        Response.json({
          stop_reason: "end_turn",
          content: [{ type: "text", text: "Fix flaky login test" }],
        })
      );
      const { stub, sessionName } = await initSession();

      await sendPrompt(stub);
      await vi.waitFor(async () => {
        expect((await readTitles(stub, sessionName)).session).toBe("Fix flaky login test");
      });
      await sendPrompt(stub, "Now also update the changelog");
      await completeFirstTurn(stub);

      expect(anthropicCalls(fetchSpy)).toHaveLength(1);
      expect((await readTitles(stub, sessionName)).session).toBe("Fix flaky login test");
    });

    it("never replaces a title the session already has", async () => {
      await connectProviderApiKey("anthropic", { ANTHROPIC_API_KEY: "sk-ant-integration" });
      const fetchSpy = stubAnthropic(() => {
        throw new Error("No title request expected for a titled session");
      });
      const { stub } = await initSession({ title: "Manual title" });

      await sendPrompt(stub);

      const [session] = await queryDO<{ title: string }>(stub, "SELECT title FROM session");
      expect(session.title).toBe("Manual title");
      expect(anthropicCalls(fetchSpy)).toEqual([]);
    });

    it("leaves the prompt-text fallback to the finished turn, without asking again", async () => {
      await connectProviderApiKey("anthropic", { ANTHROPIC_API_KEY: "sk-ant-integration" });
      const fetchSpy = stubAnthropic(() => new Response("overloaded", { status: 529 }));
      const { stub, sessionName } = await initSession();

      await sendPrompt(stub);
      await vi.waitFor(() => expect(anthropicCalls(fetchSpy)).toHaveLength(1));
      expect((await readTitles(stub, sessionName)).session).toBeNull();

      await completeFirstTurn(stub);

      await vi.waitFor(async () => {
        expect(await readTitles(stub, sessionName)).toEqual({ session: PROMPT, index: PROMPT });
      });
      expect(anthropicCalls(fetchSpy)).toHaveLength(1);
    });
  });
});
