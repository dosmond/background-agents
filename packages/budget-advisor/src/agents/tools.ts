import type { LedgerDatabase } from "../ledger/db";

/**
 * A tool an agent run may call. Like the advisor's tools (advisor/tools.ts), each runs here, in
 * the host, against the ledger: the runner only relays the call. A mistake in the input is
 * thrown as a `BadRequest` and goes back to the model as the tool's error.
 */
export interface AgentToolContext {
  db: LedgerDatabase;
  runId: string;
  now: Date;
}

export interface AgentTool {
  name: string;
  description: string;
  /** JSON Schema of the tool's input. */
  inputSchema: Record<string, unknown>;
  run(context: AgentToolContext, input: Record<string, unknown>): Promise<unknown>;
}
