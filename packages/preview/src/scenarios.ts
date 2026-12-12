import { DEFAULT_MODEL } from "@open-inspect/shared/models";
import { FIXTURE_REPOSITORY, PREVIEW_INERT_ANTHROPIC_KEY } from "./github-fixture";
import { waitFor } from "./process";
import type { Persona, Scenario } from "./ready";

export type PreviewRequest = (
  path: string,
  init?: { method?: string; body?: unknown; persona?: Persona }
) => Promise<Response>;

export async function expectJson<T>(response: Response): Promise<T> {
  if (!response.ok)
    throw new Error(
      `Request failed: ${response.status} ${new URL(response.url || "http://preview").pathname}`
    );
  return response.json() as Promise<T>;
}

/**
 * Sessions refuse a model whose provider has no stored API key, though the sandbox stand-in never
 * calls a provider. Connecting each provider the picker offers lets every model start a turn.
 */
const INERT_PROVIDER_API_KEYS = {
  anthropic: { ANTHROPIC_API_KEY: PREVIEW_INERT_ANTHROPIC_KEY },
  openai: { OPENAI_API_KEY: "preview-inert-openai-key" },
  xai: { XAI_API_KEY: "preview-inert-xai-key" },
};

const board = (title: string, body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>
body{margin:0;font:16px/1.5 system-ui,sans-serif;color:#1c1917;background:#fafaf9}
main{padding:48px;display:grid;gap:24px}h1{margin:0;font-size:40px}
button,a.step{font:inherit;padding:12px 20px;border-radius:8px;border:1px solid #d6d3d1;background:#fff;color:inherit;text-decoration:none;cursor:pointer}
section{display:none}section:target,section.first:not(:has(~ section:target)){display:grid;gap:16px}
</style></head><body><main><h1>${title}</h1>${body}</main></body></html>`;

/**
 * The sandbox stand-in runs no tools, so the canvas is drawn here through the same routes the
 * agent's canvas tools call: a page saved twice, a clickable flow with starts, and a page with a
 * script.
 */
const CANVAS_BOARDS = [
  {
    name: "Sign in",
    width: 1440,
    height: 900,
    html: board(
      "Sign in",
      "<p>Welcome back. Enter your email to continue.</p><button>Continue</button>"
    ),
  },
  {
    name: "Checkout flow",
    width: 1440,
    height: 900,
    starts: [
      { name: "Cart" },
      { name: "Payment", hash: "#payment" },
      { name: "Done", hash: "#done" },
    ],
    html: board(
      "Checkout",
      `<section class="first" id="cart"><p>Two items in your cart.</p><a class="step" href="#payment">Pay</a></section>
<section id="payment"><p>Card ending 4242.</p><a class="step" href="#done">Place order</a></section>
<section id="done"><p>Order placed.</p><a class="step" href="#cart">Start over</a></section>`
    ),
  },
  {
    name: "Counter",
    width: 390,
    height: 844,
    html: board(
      "Counter",
      `<button id="count">Clicked 0 times</button><script>
let clicks = 0;
document.getElementById("count").addEventListener("click", (event) => {
  event.currentTarget.textContent = "Clicked " + ++clicks + " times";
});
</script>`
    ),
  },
];

const SIGN_IN_REVISED = board(
  "Sign in",
  "<p>Welcome back. Enter your email to continue.</p><button>Continue</button><button>Use a passkey</button>"
);

export async function populateScenario(
  scenario: Scenario,
  request: PreviewRequest
): Promise<Record<string, string>> {
  const aliases: Record<string, string> = { fixtureRepository: FIXTURE_REPOSITORY.full_name };
  for (const [provider, fields] of Object.entries(INERT_PROVIDER_API_KEYS)) {
    await expectJson(
      await request(`/model-providers/${provider}/api-keys`, {
        method: "POST",
        body: { fields },
        persona: "owner",
      })
    );
  }
  await expectJson(await request("/repos"));
  await expectJson(await request(`/repos/${FIXTURE_REPOSITORY.full_name}/branches`));
  if (scenario === "empty") return aliases;
  const created = await expectJson<{ sessionId: string }>(
    await request("/sessions", {
      method: "POST",
      body: {
        name: "Preview conversation",
        repoOwner: "preview-org",
        repoName: "preview-app",
        model: DEFAULT_MODEL,
      },
    })
  );
  aliases.completedSession = created.sessionId;
  const prompt = await expectJson<{ messageId: string }>(
    await request(`/sessions/${created.sessionId}/prompt`, {
      method: "POST",
      body: { content: "Show me a verified preview conversation." },
    })
  );
  aliases.completedMessage = prompt.messageId;
  await waitFor("persisted preview completion", async () => {
    const data = await expectJson<{ messages: Array<{ id: string; status: string }> }>(
      await request(`/sessions/${created.sessionId}/messages`)
    );
    return (
      data.messages?.some(
        (message) => message.id === prompt.messageId && message.status === "completed"
      ) || false
    );
  });
  const boards = `/sessions/${created.sessionId}/canvas/boards`;
  for (const body of CANVAS_BOARDS) {
    const saved = await expectJson<{ id: string }>(await request(boards, { method: "POST", body }));
    // A second version, so the board has an earlier page for Undo to go back to.
    if (body === CANVAS_BOARDS[0])
      await expectJson(
        await request(`${boards}/${saved.id}`, { method: "PUT", body: { html: SIGN_IN_REVISED } })
      );
  }
  return aliases;
}
