/**
 * The control-plane routes the command-line tool calls with its access token. The same routes the
 * mobile app uses (apps/mobile/src/lib/api.ts); the wire types here are the subset it reads.
 */

/** How long one request may take before the tool reports it as failed. */
export const API_REQUEST_TIMEOUT_MS = 20_000;

export type SessionStatus =
  "created" | "active" | "completed" | "failed" | "archived" | "cancelled";

export interface SessionListItem {
  id: string;
  title: string | null;
  repoOwner: string | null;
  repoName: string | null;
  status: SessionStatus;
  parentSessionId: string | null;
  createdAt: number;
  updatedAt: number;
  harness?: string;
  model?: string;
  sandboxBackend?: string;
}

export interface TimelineEnvelope {
  eventId: string;
  timelineSequence: number;
  event: { type: string; timestamp?: number; [key: string]: unknown };
}

export interface SessionSnapshot {
  session: {
    id: string;
    title: string | null;
    repoOwner: string | null;
    repoName: string | null;
    branchName: string | null;
    status: SessionStatus;
    sandboxStatus: string;
    harness: string;
    model?: string;
    isProcessing?: boolean;
    totalCost?: number;
  };
  artifacts: { id: string; type: string; url: string | null }[];
  timeline: { events: TimelineEnvelope[]; hasMore: boolean };
  spawnError?: string | null;
  promptQueue: { messageId: string; content: string; status: string }[];
}

export interface Repository {
  owner: string;
  name: string;
  fullName?: string;
  defaultBranch?: string;
  private?: boolean;
}

export interface CreateSessionInput {
  repoOwner?: string;
  repoName?: string;
  branch?: string;
  harness?: string;
  model?: string;
  title?: string;
  sandboxBackend?: "cloud" | "local";
}

/** The automation fields the tool shows; the control plane sends more. */
export interface Automation {
  id: string;
  name: string;
  instructions: string;
  triggerType: string;
  scheduleCron: string | null;
  scheduleOnceAt: number | null;
  scheduleTz: string;
  harness: string;
  model: string;
  enabled: boolean;
  nextRunAt: number | null;
  consecutiveFailures: number;
  repositories: { repoOwner: string; repoName: string; baseBranch: string | null }[];
}

/** A scheduled or webhook automation, as `POST /automations` takes it (a subset of its fields). */
export interface CreateAutomationInput {
  name: string;
  instructions: string;
  triggerType: "schedule" | "webhook";
  scheduleCron?: string;
  scheduleOnceAt?: number;
  /** Schedules only; the server refuses it on a webhook. */
  scheduleTz?: string;
  harness?: string;
  model?: string;
  repositories?: { repoOwner: string; repoName: string; baseBranch?: string }[];
}

export interface AutomationRun {
  id: string;
  sessionId: string | null;
  status: string;
}

/** An integration's global settings; the tool edits only `defaults` and passes the rest through. */
export interface IntegrationSettings {
  defaults?: Record<string, unknown>;
  [key: string]: unknown;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function errorFrom(response: Response): Promise<ApiError> {
  let message = `Request failed (${response.status})`;
  try {
    const body = (await response.json()) as { error?: unknown; message?: unknown };
    if (typeof body.error === "string") message = body.error;
    else if (typeof body.message === "string") message = body.message;
  } catch {
    // Not JSON; keep the status message.
  }
  if (response.status === 401) {
    message = `${message}. Sign in again with \`danstack login\`.`;
  }
  return new ApiError(message, response.status);
}

export interface ApiConnection {
  controlPlaneUrl: string;
  token: string;
}

export function createApi(connection: ApiConnection, fetcher: typeof fetch = fetch) {
  async function json<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await fetcher(`${connection.controlPlaneUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${connection.token}`,
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(API_REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw await errorFrom(response);
    return (await response.json()) as T;
  }
  const id = (value: string) => encodeURIComponent(value);

  return {
    listSessions(options: { status?: SessionStatus; limit?: number } = {}) {
      const query = new URLSearchParams({ limit: String(options.limit ?? 20) });
      if (options.status) query.set("status", options.status);
      return json<{ sessions: SessionListItem[]; hasMore: boolean }>("GET", `/sessions?${query}`);
    },
    getSession(sessionId: string) {
      return json<SessionSnapshot>("GET", `/sessions/${id(sessionId)}`);
    },
    createSession(input: CreateSessionInput) {
      return json<{ sessionId: string }>("POST", "/sessions", input);
    },
    sendPrompt(sessionId: string, content: string, options: { model?: string } = {}) {
      return json<{ messageId?: string }>("POST", `/sessions/${id(sessionId)}/prompt`, {
        content,
        model: options.model,
      });
    },
    stop(sessionId: string) {
      return json<unknown>("POST", `/sessions/${id(sessionId)}/stop`, {});
    },
    /** `force` also stops and archives child sessions that are still running for this one. */
    archive(sessionId: string, options: { force?: boolean } = {}) {
      return json<unknown>(
        "POST",
        `/sessions/${id(sessionId)}/archive`,
        options.force ? { force: true } : {}
      );
    },
    getIntegrationSettings(integrationId: string) {
      return json<{ integrationId: string; settings: IntegrationSettings | null }>(
        "GET",
        `/integration-settings/${id(integrationId)}`
      );
    },
    /** Replaces the integration's global settings; read them first to change one field. */
    setIntegrationSettings(integrationId: string, settings: IntegrationSettings) {
      return json<unknown>("PUT", `/integration-settings/${id(integrationId)}`, { settings });
    },
    listRepos() {
      return json<{ repos: Repository[] }>("GET", "/repos");
    },
    listAutomations() {
      return json<{ automations: Automation[]; hasMore: boolean }>("GET", "/automations");
    },
    getAutomation(automationId: string) {
      return json<{ automation: Automation }>("GET", `/automations/${id(automationId)}`);
    },
    createAutomation(input: CreateAutomationInput) {
      return json<{
        automation: Automation;
        warning?: string;
        /** Webhook automations only. The key is never sent again. */
        webhookUrl?: string;
        webhookApiKey?: string;
      }>("POST", "/automations", input);
    },
    /** Runs the automation now, outside its schedule. */
    triggerAutomation(automationId: string) {
      return json<{ invocationId: string; runs: AutomationRun[] }>(
        "POST",
        `/automations/${id(automationId)}/trigger`,
        {}
      );
    },
  };
}

export type Api = ReturnType<typeof createApi>;
