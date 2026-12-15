import { D1_BATCH_STATEMENTS } from "../constants";

/**
 * The SQL database the ledger runs on. It is the same shape as the control plane's
 * `SqlDatabase` port, so Cloudflare D1 and the Node host's SQLite both satisfy it without a
 * wrapper. Members use method syntax on purpose: method parameters are checked bivariantly,
 * which is what lets D1's `batch(LedgerStatement[])` satisfy `batch(LedgerStatement[])`.
 */
export interface LedgerStatement {
  bind(...values: unknown[]): LedgerStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run<T = Record<string, unknown>>(): Promise<LedgerResult<T>>;
  all<T = Record<string, unknown>>(): Promise<LedgerResult<T>>;
}

interface LedgerResult<T = unknown> {
  results: T[];
  meta: { changes: number };
}

export interface LedgerDatabase {
  prepare(query: string): LedgerStatement;
  /** Runs the statements in order as one transaction. */
  batch<T = unknown>(statements: LedgerStatement[]): Promise<LedgerResult<T>[]>;
}

/** D1 allows 100 bound parameters per statement; id lists stay under that. */
export const ID_CHUNK_SIZE = 90;

export function newId(): string {
  return crypto.randomUUID();
}

export function placeholders(count: number): string {
  return Array.from({ length: count }, () => "?").join(", ");
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

/**
 * Runs statements in order, `D1_BATCH_STATEMENTS` per `db.batch()` call. Each batch is one
 * transaction; the whole run is not, so callers must make their statements safe to repeat.
 */
export async function runInBatches(
  db: LedgerDatabase,
  statements: LedgerStatement[]
): Promise<void> {
  for (const group of chunk(statements, D1_BATCH_STATEMENTS)) await db.batch(group);
}

/** Runs one query per chunk of ids and concatenates the rows. */
export async function queryByIds<T>(
  db: LedgerDatabase,
  ids: readonly string[],
  build: (idChunk: string[]) => LedgerStatement
): Promise<T[]> {
  const rows: T[] = [];
  for (const idChunk of chunk(ids, ID_CHUNK_SIZE)) {
    const { results } = await build(idChunk).all<T>();
    rows.push(...results);
  }
  return rows;
}

/** Shifts an ISO date by whole days. */
export function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}
