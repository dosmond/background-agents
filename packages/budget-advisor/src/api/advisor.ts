import type { Context } from "hono";
import {
  advisorSystemPrompt,
  briefQuestion,
  briefTitle,
  mondayOf,
  turnPrompt,
} from "../advisor/prompts";
import {
  addTurn,
  authorizeTurn,
  chatTurns,
  createChat,
  deleteChat,
  earlierTurns,
  failOverdueTurns,
  finishTurn,
  getBriefForWeek,
  getChat,
  listChats,
  markRunning,
  type TurnRow,
} from "../advisor/store";
import { ADVISOR_TOOLS, advisorTool, toolInput } from "../advisor/tools";
import type { AdvisorChatResponse, AdvisorChatsResponse } from "../api-types";
import { MAX_ADVISOR_ANSWER_LENGTH, MAX_ADVISOR_QUESTION_LENGTH } from "../constants";
import { requireAdvisor, type BudgetDeps } from "../deps";
import { UnknownCategoryError } from "../ledger/categorize";
import { addDays, toIsoDate } from "../ledger/db";
import type { App } from "./deps";
import { BadRequest, NotFound, readJsonObject, requireIsoDate, requireString } from "./validation";

/** Paths the advisor runner calls. The host leaves them open: each checks the turn's token. */
export const ADVISOR_RUNNER_PATHS = [
  "/budget/advisor/turns/:id/context",
  "/budget/advisor/turns/:id/tools/:name",
  "/budget/advisor/turns/:id/finish",
] as const;

/** Longest chat title, cut from the first question. */
const MAX_TITLE_LENGTH = 80;

const ERROR_CODE = /^[a-z][a-z0-9_]{0,39}$/;

function question(body: Record<string, unknown>): string {
  const text = requireString(body.question, "question").trim();
  if (text.length > MAX_ADVISOR_QUESTION_LENGTH) {
    throw new BadRequest(`question must be at most ${MAX_ADVISOR_QUESTION_LENGTH} characters`);
  }
  return text;
}

/** The asker's date, within a day of the server's either way, as the Overview accepts it. */
function askerToday(body: Record<string, unknown>, now: Date): string {
  const serverToday = toIsoDate(now);
  if (body.today === undefined) return serverToday;
  const today = requireIsoDate(body.today, "today");
  if (today < addDays(serverToday, -1) || today > addDays(serverToday, 1)) {
    throw new BadRequest("today must be within a day of the server's date");
  }
  return today;
}

function titleFrom(text: string): string {
  const line = text.split("\n")[0]!.trim();
  return line.length <= MAX_TITLE_LENGTH
    ? line
    : `${line.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…`;
}

/**
 * Hands a new turn to the runner. When the runner cannot take it the turn is closed as failed,
 * so the chat is not left waiting, and the failure is rethrown.
 */
async function startTurn(deps: BudgetDeps, turn: { turnId: string; token: string }): Promise<void> {
  const advisor = requireAdvisor(deps);
  try {
    await advisor.startRun({ runPath: `/budget/advisor/turns/${turn.turnId}`, token: turn.token });
  } catch (error) {
    await finishTurn(deps.db, turn.turnId, { errorCode: "runner_unavailable" }, deps.now());
    console.log(
      JSON.stringify({
        event: "budget.advisor_start_failed",
        name: error instanceof Error ? error.name : "unknown",
      })
    );
    throw new RunnerUnavailable();
  }
}

/** The runner did not accept a turn. Turned into a 502. */
export class RunnerUnavailable extends Error {
  constructor() {
    super("The advisor could not start. Try again in a minute.");
    this.name = "RunnerUnavailable";
  }
}

/**
 * Starts this week's brief unless it exists. Returns what happened, for the host's log. The
 * week is the server's: the host runs this on Monday, when every US date is Monday too.
 */
export async function createWeeklyBrief(
  deps: BudgetDeps
): Promise<"created" | "exists" | "unavailable" | "failed"> {
  if (!deps.advisor) return "unavailable";
  const now = deps.now();
  const today = toIsoDate(now);
  const weekOf = mondayOf(today);
  if (await getBriefForWeek(deps.db, weekOf)) return "exists";
  let chatId: string;
  try {
    chatId = await createChat(deps.db, { kind: "brief", title: briefTitle(weekOf), weekOf, now });
  } catch {
    // Another run created it first: the week is unique.
    return "exists";
  }
  const turn = await addTurn(deps.db, chatId, { question: briefQuestion(weekOf), today, now });
  try {
    await startTurn(deps, turn);
  } catch {
    return "failed";
  }
  return "created";
}

function bearer(c: Context): string | null {
  const header = c.req.header("Authorization");
  const match = header ? /^Bearer (\S+)$/.exec(header) : null;
  return match ? match[1]! : null;
}

/** The open turn a runner request is for, or null when its token does not open it. */
async function runnerTurn(c: Context<{ Bindings: BudgetDeps }>): Promise<TurnRow | null> {
  const token = bearer(c);
  if (!token) return null;
  return authorizeTurn(c.env.db, c.req.param("id")!, token, c.env.now());
}

const UNAUTHORIZED = { error: "This turn is not open to that token" } as const;

export function registerAdvisorRoutes(app: App): void {
  // --- the owner's routes -------------------------------------------------------------------

  app.get("/budget/advisor/chats", async (c) => {
    await failOverdueTurns(c.env.db, c.env.now());
    const response: AdvisorChatsResponse = {
      chats: await listChats(c.env.db),
      unavailable: c.env.advisor ? null : "not_configured",
    };
    return c.json(response);
  });

  /** Starts a chat with its first question. */
  app.post("/budget/advisor/chats", async (c) => {
    requireAdvisor(c.env);
    const body = await readJsonObject(c);
    const text = question(body);
    const now = c.env.now();
    const today = askerToday(body, now);
    const chatId = await createChat(c.env.db, { kind: "chat", title: titleFrom(text), now });
    const turn = await addTurn(c.env.db, chatId, { question: text, today, now });
    await startTurn(c.env, turn);
    return c.json({ chatId, turnId: turn.turnId }, 201);
  });

  app.get("/budget/advisor/chats/:id", async (c) => {
    await failOverdueTurns(c.env.db, c.env.now());
    const chat = await getChat(c.env.db, c.req.param("id"));
    if (!chat) throw new NotFound("No such chat");
    const response: AdvisorChatResponse = { chat, turns: await chatTurns(c.env.db, chat.id) };
    return c.json(response);
  });

  /** Asks a follow-up question in a chat or a brief. */
  app.post("/budget/advisor/chats/:id/turns", async (c) => {
    requireAdvisor(c.env);
    await failOverdueTurns(c.env.db, c.env.now());
    const chat = await getChat(c.env.db, c.req.param("id"));
    if (!chat) throw new NotFound("No such chat");
    const body = await readJsonObject(c);
    const text = question(body);
    const now = c.env.now();
    const turn = await addTurn(c.env.db, chat.id, {
      question: text,
      today: askerToday(body, now),
      now,
    });
    await startTurn(c.env, turn);
    return c.json({ turnId: turn.turnId }, 201);
  });

  app.delete("/budget/advisor/chats/:id", async (c) => {
    if (!(await deleteChat(c.env.db, c.req.param("id")))) throw new NotFound("No such chat");
    return c.json({ ok: true });
  });

  // --- the runner's routes ------------------------------------------------------------------

  /**
   * Everything the runner needs for one turn, the Claude token included. Fetched once, at the
   * start: the token is never part of the request that starts the runner.
   */
  app.get(ADVISOR_RUNNER_PATHS[0], async (c) => {
    c.header("Cache-Control", "no-store");
    const turn = await runnerTurn(c);
    if (!turn) return c.json(UNAUTHORIZED, 401);
    const advisor = c.env.advisor;
    const credential = advisor ? await advisor.credential() : null;
    if (!advisor || !credential) {
      await finishTurn(c.env.db, turn.id, { errorCode: "subscription_unavailable" }, c.env.now());
      return c.json({ error: "No Claude subscription is connected" }, 409);
    }
    await markRunning(c.env.db, turn.id);
    return c.json({
      model: advisor.model,
      systemPrompt: advisorSystemPrompt(turn.today),
      prompt: turnPrompt(await earlierTurns(c.env.db, turn), turn.question),
      tools: ADVISOR_TOOLS.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      })),
      claudeToken: credential,
    });
  });

  /**
   * Runs one tool for the runner. A mistake in the input is the model's to correct, so it comes
   * back as the tool's error rather than as a failed request.
   */
  app.post(ADVISOR_RUNNER_PATHS[1], async (c) => {
    const turn = await runnerTurn(c);
    if (!turn) return c.json(UNAUTHORIZED, 401);
    const tool = advisorTool(c.req.param("name")!);
    if (!tool) return c.json({ error: "No such tool" }, 404);
    let input: Record<string, unknown>;
    try {
      input = toolInput(await c.req.json().catch(() => ({})));
      const result = await tool.run({ db: c.env.db, turnId: turn.id, today: turn.today }, input);
      return c.json({ result });
    } catch (error) {
      if (error instanceof BadRequest || error instanceof UnknownCategoryError) {
        return c.json({ toolError: error.message });
      }
      throw error;
    }
  });

  /** The runner's answer, or why it has none. Closes the turn and retires its token. */
  app.post(ADVISOR_RUNNER_PATHS[2], async (c) => {
    const turn = await runnerTurn(c);
    if (!turn) return c.json(UNAUTHORIZED, 401);
    const body = await readJsonObject(c);
    let outcome: { answer: string } | { errorCode: string };
    if (typeof body.answer === "string" && body.answer.trim() !== "") {
      outcome = { answer: body.answer.trim().slice(0, MAX_ADVISOR_ANSWER_LENGTH) };
    } else if (typeof body.errorCode === "string" && ERROR_CODE.test(body.errorCode)) {
      outcome = { errorCode: body.errorCode };
    } else {
      throw new BadRequest("Send an answer or an errorCode");
    }
    await finishTurn(c.env.db, turn.id, outcome, c.env.now());
    return c.json({ ok: true });
  });
}
