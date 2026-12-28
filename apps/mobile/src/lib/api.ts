import type {
  ChildSessionKind,
  ChildSessionSummary,
  HarnessId,
  InstallationRepository,
  ListEventsResponse,
  ModelPreferences,
  ProviderUsageResponse,
  SandboxBackend,
  SessionDiffState,
  SessionListResponse,
  SessionMessageMode,
  SessionSnapshot,
  SessionStatus,
} from "./api-types";
import type { PendingImage } from "./attachments";
import { transactionsPath, type TransactionQuery } from "./budget";
import type {
  AdvisorAskResponse,
  AdvisorChatResponse,
  AdvisorChatsResponse,
  InstitutionsResponse,
  MonthOverviewResponse,
  RecurringResponse,
  RecurringSeriesPatch,
  RecurringSeriesResponse,
  RuleSuggestionsResponse,
  TransactionsResponse,
} from "./budget-types";
import type { CanvasBoard, CanvasState } from "./canvas";
import type { NotificationPreferences } from "./notifications";
import type { RepoRef } from "./repo-suggestions";

/** How long one control-plane request may take before the app reports it as failed. */
export const API_REQUEST_TIMEOUT_MS = 20_000;

/** How long one image upload may take; a phone on a slow network needs longer than a request. */
export const ATTACHMENT_UPLOAD_TIMEOUT_MS = 60_000;

/** An uploaded image, as a prompt refers to it. */
export interface AttachmentReference {
  attachmentId: string;
  name: string;
}

/** The largest page `GET /sessions/:id/events` returns. */
export const EVENTS_PAGE_LIMIT = 200;

/** Pages `listAllEvents` reads before it stops, so one huge session cannot stall a poll. */
export const EVENTS_MAX_PAGES = 5;

/** A deployment this app has signed in to. */
export interface Connection {
  /** The web app's origin, e.g. https://agents.example.com. Sign-in happens here. */
  webOrigin: string;
  /** The control plane's origin. The API is called here directly with the token. */
  controlPlaneUrl: string;
  /** The deployment's display name (APP_NAME). */
  appName: string;
  /** A personal access token (`oi_pat_…`), issued by OAuth sign-in or pasted. */
  token: string;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string
  ) {
    super(message);
    this.name = "ApiError";
  }

  /** The token no longer works: expired, revoked, or the owner was suspended. */
  get isUnauthorized(): boolean {
    return this.status === 401;
  }
}

async function errorFrom(response: Response): Promise<ApiError> {
  let message = `Request failed (${response.status})`;
  let code: string | undefined;
  try {
    const body = (await response.json()) as { error?: unknown; message?: unknown; code?: unknown };
    if (typeof body.error === "string") message = body.error;
    else if (typeof body.message === "string") message = body.message;
    if (typeof body.code === "string") code = body.code;
    else if (typeof body.error === "string" && /^[a-z_]+$/.test(body.error)) code = body.error;
  } catch {
    // Not JSON; keep the status message.
  }
  return new ApiError(message, response.status, code);
}

async function request(
  connection: Pick<Connection, "controlPlaneUrl" | "token">,
  method: string,
  path: string,
  body?: unknown
): Promise<Response> {
  const response = await fetch(`${connection.controlPlaneUrl}${path}`, {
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
  return response;
}

async function json<T>(
  connection: Pick<Connection, "controlPlaneUrl" | "token">,
  method: string,
  path: string,
  body?: unknown
): Promise<T> {
  const response = await request(connection, method, path, body);
  return (await response.json()) as T;
}

const id = (value: string) => encodeURIComponent(value);

export interface CreateSessionInput {
  repoOwner: string;
  repoName: string;
  branch?: string;
  harness?: HarnessId;
  model?: string;
  reasoningEffort?: string;
  title?: string;
  sandboxBackend?: SandboxBackend;
}

/** The control-plane routes a personal access token may call (see the control plane README). */
export function createApi(connection: Pick<Connection, "controlPlaneUrl" | "token">) {
  /** One page of stored events, newest first. `type` and `messageId` narrow it. */
  const listEvents = (
    sessionId: string,
    options: { type?: string; messageId?: string; limit?: number; cursor?: string } = {}
  ) => {
    const query = new URLSearchParams();
    if (options.type) query.set("type", options.type);
    if (options.messageId) query.set("message_id", options.messageId);
    query.set("limit", String(options.limit ?? EVENTS_PAGE_LIMIT));
    if (options.cursor) query.set("cursor", options.cursor);
    return json<ListEventsResponse>(
      connection,
      "GET",
      `/sessions/${id(sessionId)}/events?${query}`
    );
  };

  /** Upload images to a session, one at a time, for the prompt that will refer to them. */
  const uploadAttachments = async (
    sessionId: string,
    images: readonly PendingImage[]
  ): Promise<AttachmentReference[]> => {
    if (!images.length) return [];
    // Loaded here so the native module stays out of everything that only reads from the API.
    const { File } = await import("expo-file-system");
    const uploaded: AttachmentReference[] = [];
    for (const image of images) {
      const form = new FormData();
      // The app's `fetch` (expo/fetch) takes a file part as an expo-file-system `File`, which
      // carries the file's own name and type; it rejects React Native's `{ uri, name, type }` part.
      form.append("file", new File(image.uri) as unknown as Blob);
      const response = await fetch(
        `${connection.controlPlaneUrl}/sessions/${id(sessionId)}/attachments`,
        {
          method: "POST",
          // No Content-Type: fetch sets the multipart boundary itself.
          headers: { Authorization: `Bearer ${connection.token}`, Accept: "application/json" },
          body: form,
          signal: AbortSignal.timeout(ATTACHMENT_UPLOAD_TIMEOUT_MS),
        }
      );
      if (!response.ok) throw await errorFrom(response);
      const { attachmentId } = (await response.json()) as { attachmentId: string };
      uploaded.push({ attachmentId, name: image.name });
    }
    return uploaded;
  };

  return {
    listSessions(options: { status?: SessionStatus; limit?: number; offset?: number } = {}) {
      const query = new URLSearchParams();
      if (options.status) query.set("status", options.status);
      query.set("limit", String(options.limit ?? 50));
      if (options.offset) query.set("offset", String(options.offset));
      // A draft warming a sandbox on another device isn't a session yet.
      query.set("excludeDrafts", "true");
      return json<SessionListResponse>(connection, "GET", `/sessions?${query}`);
    },
    getSession(sessionId: string) {
      return json<SessionSnapshot>(connection, "GET", `/sessions/${id(sessionId)}`);
    },
    sendPrompt(
      sessionId: string,
      content: string,
      options: {
        model?: string;
        reasoningEffort?: string;
        attachments?: AttachmentReference[];
      } = {}
    ) {
      return json<unknown>(connection, "POST", `/sessions/${id(sessionId)}/prompt`, {
        content,
        model: options.model,
        reasoningEffort: options.reasoningEffort,
        attachments: options.attachments?.length ? options.attachments : undefined,
      });
    },
    uploadAttachments,
    stop(sessionId: string) {
      return json<unknown>(connection, "POST", `/sessions/${id(sessionId)}/stop`, {});
    },
    /** Run a queued prompt next: the turn in progress stops, as Stop would. */
    sendPromptNow(sessionId: string, messageId: string) {
      return json<unknown>(connection, "POST", `/sessions/${id(sessionId)}/queue/send-now`, {
        messageId,
      });
    },
    /** `force` confirms cancelling the owned child sessions still running for this one. */
    archive(sessionId: string, options: { force?: boolean } = {}) {
      return json<unknown>(
        connection,
        "POST",
        `/sessions/${id(sessionId)}/archive`,
        options.force ? { force: true } : {}
      );
    },
    /** Take over a child session an agent owns: it becomes the person's own session. */
    takeOver(sessionId: string) {
      return json<{ sessionId: string; childKind: ChildSessionKind; changed: boolean }>(
        connection,
        "POST",
        `/sessions/${id(sessionId)}/take-over`,
        {}
      );
    },
    unarchive(sessionId: string) {
      return json<unknown>(connection, "POST", `/sessions/${id(sessionId)}/unarchive`, {});
    },
    rename(sessionId: string, title: string) {
      return json<unknown>(connection, "PATCH", `/sessions/${id(sessionId)}/title`, { title });
    },
    listEvents,
    /**
     * Every stored event matching `options`, oldest first, following the cursor for at most
     * `maxPages` pages (the newest ones).
     */
    async listAllEvents(
      sessionId: string,
      options: { type?: string; messageId?: string },
      maxPages = EVENTS_MAX_PAGES
    ) {
      const rows: ListEventsResponse["events"] = [];
      let cursor: string | undefined;
      for (let page = 0; page < maxPages; page++) {
        const result = await listEvents(sessionId, { ...options, cursor });
        rows.push(...result.events);
        if (!result.hasMore || !result.cursor) break;
        cursor = result.cursor;
      }
      return rows.reverse();
    },
    /** Sessions this one spawned with `spawn_child`. */
    listChildren(sessionId: string) {
      return json<{ children: ChildSessionSummary[] }>(
        connection,
        "GET",
        `/sessions/${id(sessionId)}/children`
      );
    },
    /** How much of the connected Claude subscription is used; needs `provider_accounts.read`. */
    getClaudeUsage() {
      return json<ProviderUsageResponse>(connection, "GET", "/model-provider-usage/anthropic");
    },
    getDiff(sessionId: string) {
      return json<SessionDiffState>(connection, "GET", `/sessions/${id(sessionId)}/diff`);
    },
    async getDiffFile(sessionId: string, revisionId: string, fileId: string): Promise<string> {
      const response = await request(
        connection,
        "GET",
        `/sessions/${id(sessionId)}/diff/${id(revisionId)}/files/${id(fileId)}`
      );
      return response.text();
    },
    /** The boards on a session's design canvas, without their HTML. */
    getCanvas(sessionId: string) {
      return json<CanvasState>(connection, "GET", `/sessions/${id(sessionId)}/canvas`);
    },
    /** One board with its HTML, which is untrusted: only `boardDocument` may render it. */
    async getCanvasBoard(sessionId: string, boardId: string): Promise<CanvasBoard> {
      const body = await json<CanvasBoard | { board: CanvasBoard }>(
        connection,
        "GET",
        `/sessions/${id(sessionId)}/canvas/boards/${id(boardId)}`
      );
      // The board arrives bare; one wrapped as `{ board }` is read the same way.
      return "board" in body ? body.board : body;
    },
    /** Create a session and send its first prompt, with any images uploaded to it first. */
    async createSession(
      input: CreateSessionInput,
      prompt: string,
      images: readonly PendingImage[] = []
    ): Promise<{ sessionId: string }> {
      const created = await json<{ sessionId: string }>(connection, "POST", "/sessions", input);
      const attachments = await uploadAttachments(created.sessionId, images);
      await json<unknown>(connection, "POST", `/sessions/${id(created.sessionId)}/prompt`, {
        content: prompt,
        attachments: attachments.length ? attachments : undefined,
      });
      return created;
    },
    /** Where to load a screenshot or video from. The request needs the token as a header. */
    mediaSource(sessionId: string, artifactId: string) {
      return {
        uri: `${connection.controlPlaneUrl}/sessions/${id(sessionId)}/media/${id(artifactId)}`,
        headers: { Authorization: `Bearer ${connection.token}` },
      };
    },
    /** A short-lived link to a file the agent uploaded, which opens without the token. */
    getFileDownloadLink(sessionId: string, artifactId: string) {
      return json<{ url: string; expiresAt: number }>(
        connection,
        "GET",
        `/sessions/${id(sessionId)}/files/${id(artifactId)}`
      );
    },
    /** Where to load an image attached to a prompt from. The request needs the token as a header. */
    attachmentSource(sessionId: string, attachmentId: string) {
      return {
        uri: `${connection.controlPlaneUrl}/sessions/${id(sessionId)}/attachments/${id(attachmentId)}`,
        headers: { Authorization: `Bearer ${connection.token}` },
      };
    },
    /** Whether the signed-in person's Mac is ready to run a session. */
    getLocalHostStatus() {
      return json<{ online: boolean }>(connection, "GET", "/local-host/status");
    },
    listRepos() {
      return json<{ repos: InstallationRepository[] }>(connection, "GET", "/repos");
    },
    getModelPreferences() {
      return json<ModelPreferences>(connection, "GET", "/model-preferences");
    },
    /** The repositories the person wants offered first when they start a session. */
    getRepositorySuggestions() {
      return json<{ repositories: RepoRef[] }>(connection, "GET", "/repository-suggestions");
    },
    setRepositorySuggestions(repositories: RepoRef[]) {
      return json<{ repositories: RepoRef[] }>(connection, "PUT", "/repository-suggestions", {
        repositories,
      });
    },
    /** Receive push notifications about your sessions on this device. */
    registerPushDevice(token: string, platform: "android" | "ios") {
      return json<{ registered: boolean }>(connection, "POST", "/push-devices", {
        token,
        platform,
      });
    },
    unregisterPushDevice(token: string) {
      return json<{ removed: boolean }>(connection, "DELETE", `/push-devices/${id(token)}`);
    },
    getNotificationPreferences() {
      return json<{ preferences: NotificationPreferences }>(
        connection,
        "GET",
        "/notification-preferences"
      );
    },
    setNotificationPreferences(preferences: NotificationPreferences) {
      return json<{ preferences: NotificationPreferences }>(
        connection,
        "PUT",
        "/notification-preferences",
        { preferences }
      );
    },
    getSessionMessagePreferences() {
      return json<{ mode: SessionMessageMode }>(connection, "GET", "/session-message-preferences");
    },
    setSessionMessagePreferences(mode: SessionMessageMode) {
      return json<{ mode: SessionMessageMode }>(connection, "PUT", "/session-message-preferences", {
        mode,
      });
    },

    // Budget: the Owner's, and only with a token whose grant names budget.access.
    getBudgetInstitutions() {
      return json<InstitutionsResponse>(connection, "GET", "/budget/institutions");
    },
    getBudgetMonth(today: string) {
      return json<MonthOverviewResponse>(
        connection,
        "GET",
        `/budget/overview/month?today=${encodeURIComponent(today)}`
      );
    },
    listBudgetTransactions(query: TransactionQuery) {
      return json<TransactionsResponse>(connection, "GET", transactionsPath(query));
    },
    listRuleSuggestions() {
      return json<RuleSuggestionsResponse>(connection, "GET", "/budget/rule-suggestions");
    },
    acceptRuleSuggestion(suggestionId: string) {
      return json<{ ok: true }>(
        connection,
        "POST",
        `/budget/rule-suggestions/${id(suggestionId)}/accept`
      );
    },
    dismissRuleSuggestion(suggestionId: string) {
      return json<{ ok: true }>(
        connection,
        "POST",
        `/budget/rule-suggestions/${id(suggestionId)}/dismiss`
      );
    },
    getRecurring(today: string) {
      return json<RecurringResponse>(
        connection,
        "GET",
        `/budget/recurring?today=${encodeURIComponent(today)}`
      );
    },
    getRecurringSeries(seriesId: string) {
      return json<RecurringSeriesResponse>(connection, "GET", `/budget/recurring/${id(seriesId)}`);
    },
    updateRecurringSeries(seriesId: string, patch: RecurringSeriesPatch) {
      return json<{ ok: true }>(connection, "PATCH", `/budget/recurring/${id(seriesId)}`, patch);
    },
    dismissRecurringAlert(alertId: string) {
      return json<{ ok: true }>(
        connection,
        "POST",
        `/budget/recurring/alerts/${id(alertId)}/dismiss`
      );
    },
    listAdvisorChats() {
      return json<AdvisorChatsResponse>(connection, "GET", "/budget/advisor/chats");
    },
    getAdvisorChat(chatId: string) {
      return json<AdvisorChatResponse>(connection, "GET", `/budget/advisor/chats/${id(chatId)}`);
    },
    startAdvisorChat(question: string, today: string) {
      return json<AdvisorAskResponse>(connection, "POST", "/budget/advisor/chats", {
        question,
        today,
      });
    },
    askAdvisor(chatId: string, question: string, today: string) {
      return json<{ turnId: string }>(
        connection,
        "POST",
        `/budget/advisor/chats/${id(chatId)}/turns`,
        { question, today }
      );
    },
  };
}

export type Api = ReturnType<typeof createApi>;

/** What a deployment's web app tells a native client before sign-in. */
export interface NativeAuthConfig {
  appName: string;
  controlPlaneUrl: string;
  /** The OAuth client id (a client ID metadata document URL) for this kind of app. */
  clientId: string;
  /** Where the authorization server sends the code; it forwards to the app's URL scheme. */
  redirectUri: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  /** Permissions the app asks for. */
  scope: string;
}

/** Normalize what a person typed as a server address into an https origin. */
export function normalizeOrigin(input: string): string {
  const trimmed = input.trim().replace(/\/+$/, "");
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const url = new URL(withScheme);
  return url.origin;
}

export async function fetchNativeAuthConfig(webOrigin: string): Promise<NativeAuthConfig> {
  const response = await fetch(`${webOrigin}/native-auth/mobile/config`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(API_REQUEST_TIMEOUT_MS),
  });
  if (response.status === 404) {
    throw new ApiError(
      "This server does not support the mobile app yet. Deploy the web app from this repository first.",
      404
    );
  }
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as NativeAuthConfig;
}
