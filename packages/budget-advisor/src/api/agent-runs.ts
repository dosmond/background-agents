import type { Context } from "hono";
import {
  CATEGORISER_TOOLS,
  categoriserPrompt,
  categoriserSystemPrompt,
} from "../agents/categoriser";
import { afterRunFinished } from "../agents/jobs";
import { RECURRING_REVIEW_TOOLS, reviewPrompt, reviewSystemPrompt } from "../recurring/review";
import {
  authorizeRun,
  finishRun,
  markRunRunning,
  runItemIds,
  type AgentRunKind,
  type AgentRunRow,
} from "../agents/runs";
import type { AgentTool } from "../agents/tools";
import { toolInput } from "../advisor/tools";
import { MAX_AGENT_RUN_SUMMARY_LENGTH } from "../constants";
import type { BudgetDeps } from "../deps";
import type { App } from "./deps";
import { BadRequest, readJsonObject } from "./validation";

/**
 * Paths the runner calls for an agent run, as it does for an advisor turn. The host leaves them
 * open: each checks the run's token.
 */
export const AGENT_RUNNER_PATHS = [
  "/budget/agent-runs/:id/context",
  "/budget/agent-runs/:id/tools/:name",
  "/budget/agent-runs/:id/finish",
] as const;

const UNAUTHORIZED = { error: "This run is not open to that token" } as const;

const ERROR_CODE = /^[a-z][a-z0-9_]{0,39}$/;

interface AgentKindSpec {
  tools: readonly AgentTool[];
  systemPrompt(): string;
  prompt(run: AgentRunRow, itemCount: number): string;
}

const KINDS: Record<AgentRunKind, AgentKindSpec> = {
  categorise: {
    tools: CATEGORISER_TOOLS,
    systemPrompt: categoriserSystemPrompt,
    prompt: (_run, count) => categoriserPrompt(count),
  },
  recurring_review: {
    tools: RECURRING_REVIEW_TOOLS,
    systemPrompt: reviewSystemPrompt,
    prompt: (_run, count) => reviewPrompt(count),
  },
};

function bearer(c: Context): string | null {
  const header = c.req.header("Authorization");
  const match = header ? /^Bearer (\S+)$/.exec(header) : null;
  return match ? match[1]! : null;
}

async function runnerRun(c: Context<{ Bindings: BudgetDeps }>): Promise<AgentRunRow | null> {
  const token = bearer(c);
  if (!token) return null;
  return authorizeRun(c.env.db, c.req.param("id")!, token, c.env.now());
}

export function registerAgentRunRoutes(app: App): void {
  /** Everything the runner needs for one run, the Claude token included. */
  app.get(AGENT_RUNNER_PATHS[0], async (c) => {
    c.header("Cache-Control", "no-store");
    const run = await runnerRun(c);
    if (!run) return c.json(UNAUTHORIZED, 401);
    const spec = KINDS[run.kind];
    const credential = c.env.advisor ? await c.env.advisor.credential() : null;
    if (!spec || !credential) {
      await finishRun(
        c.env.db,
        run.id,
        { errorCode: spec ? "subscription_unavailable" : "unsupported_kind" },
        c.env.now()
      );
      return c.json({ error: "This run cannot be worked on" }, 409);
    }
    await markRunRunning(c.env.db, run.id);
    const itemCount = (await runItemIds(c.env.db, run.id)).length;
    return c.json({
      model: run.model,
      systemPrompt: spec.systemPrompt(),
      prompt: spec.prompt(run, itemCount),
      tools: spec.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      })),
      claudeToken: credential,
    });
  });

  /** Runs one tool. A mistake in the input goes back to the model as the tool's error. */
  app.post(AGENT_RUNNER_PATHS[1], async (c) => {
    const run = await runnerRun(c);
    if (!run) return c.json(UNAUTHORIZED, 401);
    const tool = KINDS[run.kind]?.tools.find((candidate) => candidate.name === c.req.param("name"));
    if (!tool) return c.json({ error: "No such tool" }, 404);
    try {
      const input = toolInput(await c.req.json().catch(() => ({})));
      const result = await tool.run({ db: c.env.db, runId: run.id, now: c.env.now() }, input);
      return c.json({ result });
    } catch (error) {
      if (error instanceof BadRequest) return c.json({ toolError: error.message });
      throw error;
    }
  });

  /** The runner's closing message, or why it has none. Closes the run and retires its token. */
  app.post(AGENT_RUNNER_PATHS[2], async (c) => {
    const run = await runnerRun(c);
    if (!run) return c.json(UNAUTHORIZED, 401);
    const body = await readJsonObject(c);
    let outcome: { summary: string } | { errorCode: string };
    if (typeof body.answer === "string" && body.answer.trim() !== "") {
      outcome = { summary: body.answer.trim().slice(0, MAX_AGENT_RUN_SUMMARY_LENGTH) };
    } else if (typeof body.errorCode === "string" && ERROR_CODE.test(body.errorCode)) {
      outcome = { errorCode: body.errorCode };
    } else {
      throw new BadRequest("Send an answer or an errorCode");
    }
    if (await finishRun(c.env.db, run.id, outcome, c.env.now())) {
      console.log(
        JSON.stringify({
          event: "budget.agent_finished",
          kind: run.kind,
          runId: run.id,
          outcome: "summary" in outcome ? "done" : outcome.errorCode,
        })
      );
      try {
        await afterRunFinished(c.env, run);
      } catch (error) {
        // The run is closed either way; the next agents job picks up what this one left.
        console.log(
          JSON.stringify({
            event: "budget.agent_follow_up_failed",
            kind: run.kind,
            runId: run.id,
            name: error instanceof Error ? error.name : "unknown",
          })
        );
      }
    }
    return c.json({ ok: true });
  });
}
