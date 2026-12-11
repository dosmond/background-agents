import type {
  HarnessId,
  InstallationRepository,
  ModelPreferences,
  SandboxBackend,
  SessionDiffState,
  SessionListResponse,
  SessionSnapshot,
  SessionStatus,
} from "./api-types";
import type { NotificationPreferences } from "./notifications";

/** How long one control-plane request may take before the app reports it as failed. */
export const API_REQUEST_TIMEOUT_MS = 20_000;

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
  return {
    listSessions(options: { status?: SessionStatus; limit?: number; offset?: number } = {}) {
      const query = new URLSearchParams();
      if (options.status) query.set("status", options.status);
      query.set("limit", String(options.limit ?? 50));
      if (options.offset) query.set("offset", String(options.offset));
      return json<SessionListResponse>(connection, "GET", `/sessions?${query}`);
    },
    getSession(sessionId: string) {
      return json<SessionSnapshot>(connection, "GET", `/sessions/${id(sessionId)}`);
    },
    sendPrompt(sessionId: string, content: string, options: { model?: string } = {}) {
      return json<unknown>(connection, "POST", `/sessions/${id(sessionId)}/prompt`, {
        content,
        model: options.model,
      });
    },
    stop(sessionId: string) {
      return json<unknown>(connection, "POST", `/sessions/${id(sessionId)}/stop`, {});
    },
    archive(sessionId: string) {
      return json<unknown>(connection, "POST", `/sessions/${id(sessionId)}/archive`, {});
    },
    unarchive(sessionId: string) {
      return json<unknown>(connection, "POST", `/sessions/${id(sessionId)}/unarchive`, {});
    },
    rename(sessionId: string, title: string) {
      return json<unknown>(connection, "PATCH", `/sessions/${id(sessionId)}/title`, { title });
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
    async createSession(input: CreateSessionInput, prompt: string): Promise<{ sessionId: string }> {
      const created = await json<{ sessionId: string }>(connection, "POST", "/sessions", input);
      await json<unknown>(connection, "POST", `/sessions/${id(created.sessionId)}/prompt`, {
        content: prompt,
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
