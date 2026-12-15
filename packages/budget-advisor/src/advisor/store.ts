import type {
  AdvisorBlock,
  AdvisorChatKind,
  AdvisorTurnStatus,
  ApiAdvisorChatSummary,
  ApiAdvisorTurn,
} from "../api-types";
import { ADVISOR_TURN_DEADLINE_MS, MAX_ADVISOR_FOLLOW_UPS } from "../constants";
import { newId, type LedgerDatabase } from "../ledger/db";

interface ChatRow {
  id: string;
  kind: AdvisorChatKind;
  title: string;
  week_of: string | null;
  created_at: string;
  updated_at: string;
  answering: number;
}

export interface TurnRow {
  id: string;
  chat_id: string;
  position: number;
  question: string;
  today: string;
  status: AdvisorTurnStatus;
  answer: string | null;
  follow_ups: string;
  error_code: string | null;
  token_hash: string | null;
  deadline_at: string;
  created_at: string;
  finished_at: string | null;
}

/** Thrown when a chat already has a question being answered. */
export class TurnInProgressError extends Error {
  constructor() {
    super("The advisor is still answering the last question");
    this.name = "TurnInProgressError";
  }
}

const OPEN_STATUSES = "('pending', 'running')";

const CHAT_COLUMNS = `c.id, c.kind, c.title, c.week_of, c.created_at, c.updated_at,
  EXISTS (SELECT 1 FROM advisor_turns t WHERE t.chat_id = c.id AND t.status IN ${OPEN_STATUSES})
    AS answering`;

function chatSummary(row: ChatRow): ApiAdvisorChatSummary {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    weekOf: row.week_of,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    answering: row.answering === 1,
  };
}

/** A random token for the runner, and the hash that is stored in its place. */
export async function newTurnToken(): Promise<{ token: string; hash: string }> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return { token, hash: await sha256Hex(token) };
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Marks turns the runner never finished as failed, so a chat cannot stay "answering" forever. */
export async function failOverdueTurns(db: LedgerDatabase, now: Date): Promise<void> {
  await db
    .prepare(
      `UPDATE advisor_turns
       SET status = 'failed', error_code = 'timed_out', token_hash = NULL, finished_at = ?1
       WHERE status IN ${OPEN_STATUSES} AND deadline_at < ?1`
    )
    .bind(now.toISOString())
    .run();
}

export async function listChats(db: LedgerDatabase): Promise<ApiAdvisorChatSummary[]> {
  const { results } = await db
    .prepare(`SELECT ${CHAT_COLUMNS} FROM advisor_chats c ORDER BY c.updated_at DESC, c.id DESC`)
    .all<ChatRow>();
  return results.map(chatSummary);
}

export async function getChat(
  db: LedgerDatabase,
  chatId: string
): Promise<ApiAdvisorChatSummary | null> {
  const row = await db
    .prepare(`SELECT ${CHAT_COLUMNS} FROM advisor_chats c WHERE c.id = ?`)
    .bind(chatId)
    .first<ChatRow>();
  return row ? chatSummary(row) : null;
}

export async function getBriefForWeek(
  db: LedgerDatabase,
  weekOf: string
): Promise<ApiAdvisorChatSummary | null> {
  const row = await db
    .prepare(`SELECT ${CHAT_COLUMNS} FROM advisor_chats c WHERE c.week_of = ?`)
    .bind(weekOf)
    .first<ChatRow>();
  return row ? chatSummary(row) : null;
}

export async function createChat(
  db: LedgerDatabase,
  chat: { kind: AdvisorChatKind; title: string; weekOf?: string; now: Date }
): Promise<string> {
  const id = newId();
  const now = chat.now.toISOString();
  await db
    .prepare(
      `INSERT INTO advisor_chats (id, kind, title, week_of, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .bind(id, chat.kind, chat.title, chat.weekOf ?? null, now, now)
    .run();
  return id;
}

export async function deleteChat(db: LedgerDatabase, chatId: string): Promise<boolean> {
  const result = await db.prepare("DELETE FROM advisor_chats WHERE id = ?").bind(chatId).run();
  return result.meta.changes > 0;
}

/**
 * Adds a question to a chat and returns the token the runner answers it with. Refused while the
 * chat's previous question is still open, so turns are answered one at a time and in order.
 */
export async function addTurn(
  db: LedgerDatabase,
  chatId: string,
  turn: { question: string; today: string; now: Date }
): Promise<{ turnId: string; token: string }> {
  const { question, today, now } = turn;
  const turnId = newId();
  const { token, hash } = await newTurnToken();
  const nowIso = now.toISOString();
  const deadline = new Date(now.getTime() + ADVISOR_TURN_DEADLINE_MS).toISOString();
  const [inserted] = await db.batch([
    db
      .prepare(
        `INSERT INTO advisor_turns
           (id, chat_id, position, question, today, status, token_hash, deadline_at, created_at)
         SELECT ?1, ?2,
                (SELECT COALESCE(MAX(position), 0) + 1 FROM advisor_turns WHERE chat_id = ?2),
                ?3, ?7, 'pending', ?4, ?5, ?6
         WHERE EXISTS (SELECT 1 FROM advisor_chats WHERE id = ?2)
           AND NOT EXISTS (
             SELECT 1 FROM advisor_turns WHERE chat_id = ?2 AND status IN ${OPEN_STATUSES}
           )`
      )
      .bind(turnId, chatId, question, hash, deadline, nowIso, today),
    db
      .prepare(
        `UPDATE advisor_chats SET updated_at = ?2
         WHERE id = ?1 AND EXISTS (SELECT 1 FROM advisor_turns WHERE id = ?3)`
      )
      .bind(chatId, nowIso, turnId),
  ]);
  if (!inserted || inserted.meta.changes === 0) throw new TurnInProgressError();
  return { turnId, token };
}

export async function getTurn(db: LedgerDatabase, turnId: string): Promise<TurnRow | null> {
  return db.prepare("SELECT * FROM advisor_turns WHERE id = ?").bind(turnId).first<TurnRow>();
}

/**
 * The open turn the token belongs to, or null. A finished or overdue turn has no token, so a
 * runner can act only while its turn is open.
 */
export async function authorizeTurn(
  db: LedgerDatabase,
  turnId: string,
  token: string,
  now: Date
): Promise<TurnRow | null> {
  const turn = await getTurn(db, turnId);
  if (!turn || turn.token_hash === null) return null;
  if (turn.status !== "pending" && turn.status !== "running") return null;
  if (turn.deadline_at < now.toISOString()) return null;
  return (await sha256Hex(token)) === turn.token_hash ? turn : null;
}

export async function markRunning(db: LedgerDatabase, turnId: string): Promise<void> {
  await db
    .prepare("UPDATE advisor_turns SET status = 'running' WHERE id = ? AND status = 'pending'")
    .bind(turnId)
    .run();
}

/** The questions and answers before this turn, oldest first. */
export async function earlierTurns(
  db: LedgerDatabase,
  turn: TurnRow
): Promise<Array<{ question: string; answer: string | null }>> {
  const { results } = await db
    .prepare(
      `SELECT question, answer FROM advisor_turns
       WHERE chat_id = ? AND position < ? ORDER BY position`
    )
    .bind(turn.chat_id, turn.position)
    .all<{ question: string; answer: string | null }>();
  return results;
}

export async function recordStep(
  db: LedgerDatabase,
  turnId: string,
  step: { summary: string; transactionCount: number }
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO advisor_steps (turn_id, position, summary, transaction_count)
       SELECT ?1, COALESCE(MAX(position), 0) + 1, ?2, ?3 FROM advisor_steps WHERE turn_id = ?1`
    )
    .bind(turnId, step.summary, step.transactionCount)
    .run();
}

/** Stores a block and returns its number within the turn. */
export async function addBlock(
  db: LedgerDatabase,
  turnId: string,
  block: AdvisorBlock
): Promise<number> {
  const row = await db
    .prepare(
      `INSERT INTO advisor_blocks (turn_id, number, data)
       SELECT ?1, COALESCE(MAX(number), 0) + 1, ?2 FROM advisor_blocks WHERE turn_id = ?1
       RETURNING number`
    )
    .bind(turnId, JSON.stringify(block))
    .first<{ number: number }>();
  if (!row) throw new Error("Block was not stored");
  return row.number;
}

export async function setFollowUps(
  db: LedgerDatabase,
  turnId: string,
  questions: string[]
): Promise<void> {
  await db
    .prepare("UPDATE advisor_turns SET follow_ups = ? WHERE id = ?")
    .bind(JSON.stringify(questions.slice(0, MAX_ADVISOR_FOLLOW_UPS)), turnId)
    .run();
}

/** Closes an open turn with its answer or its failure, and forgets the runner's token. */
export async function finishTurn(
  db: LedgerDatabase,
  turnId: string,
  outcome: { answer: string } | { errorCode: string },
  now: Date
): Promise<boolean> {
  const answer = "answer" in outcome ? outcome.answer : null;
  const errorCode = "errorCode" in outcome ? outcome.errorCode : null;
  const result = await db
    .prepare(
      `UPDATE advisor_turns
       SET status = ?2, answer = ?3, error_code = ?4, token_hash = NULL, finished_at = ?5
       WHERE id = ?1 AND status IN ${OPEN_STATUSES}`
    )
    .bind(turnId, answer === null ? "failed" : "done", answer, errorCode, now.toISOString())
    .run();
  return result.meta.changes > 0;
}

export async function chatTurns(db: LedgerDatabase, chatId: string): Promise<ApiAdvisorTurn[]> {
  const [turns, steps, blocks] = await db.batch([
    db.prepare("SELECT * FROM advisor_turns WHERE chat_id = ? ORDER BY position").bind(chatId),
    db
      .prepare(
        `SELECT s.turn_id, s.summary, s.transaction_count FROM advisor_steps s
         JOIN advisor_turns t ON t.id = s.turn_id
         WHERE t.chat_id = ? ORDER BY s.turn_id, s.position`
      )
      .bind(chatId),
    db
      .prepare(
        `SELECT b.turn_id, b.number, b.data FROM advisor_blocks b
         JOIN advisor_turns t ON t.id = b.turn_id
         WHERE t.chat_id = ? ORDER BY b.turn_id, b.number`
      )
      .bind(chatId),
  ]);
  const stepsByTurn = groupBy(
    (steps?.results ?? []) as Array<{
      turn_id: string;
      summary: string;
      transaction_count: number;
    }>
  );
  const blocksByTurn = groupBy(
    (blocks?.results ?? []) as Array<{ turn_id: string; number: number; data: string }>
  );
  return ((turns?.results ?? []) as TurnRow[]).map((turn) => ({
    id: turn.id,
    question: turn.question,
    status: turn.status,
    answer: turn.answer,
    blocks: (blocksByTurn.get(turn.id) ?? []).map((row) => ({
      number: row.number,
      block: JSON.parse(row.data) as AdvisorBlock,
    })),
    steps: (stepsByTurn.get(turn.id) ?? []).map((row) => ({
      summary: row.summary,
      transactionCount: row.transaction_count,
    })),
    followUps: parseStringArray(turn.follow_ups),
    errorCode: turn.error_code,
    createdAt: turn.created_at,
    finishedAt: turn.finished_at,
  }));
}

function groupBy<T extends { turn_id: string }>(rows: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.turn_id);
    if (group) group.push(row);
    else groups.set(row.turn_id, [row]);
  }
  return groups;
}

function parseStringArray(text: string): string[] {
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}
