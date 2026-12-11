/**
 * Messages between sessions, and the per-person setting that governs them.
 *
 * - `POST /sessions/:id/send-message`: session `:id`'s sandbox sends a message to another session.
 *   The sender is the sandbox's own session; the access checked is that of the person whose prompt
 *   it is running.
 * - `POST /sessions/:id/session-messages`: a person (or their token, as the MCP tool uses) sends
 *   session `:id` a message. Admission checks they may collaborate on it.
 * - `GET`/`PUT /session-message-preferences`: the caller's "Messages between sessions" setting.
 *
 * Either way the router checks who may send what, then hands the message to the recipient's
 * runtime, which deduplicates it and applies the loop guard against its own storage. Nothing here
 * writes to D1 per message.
 */
import { Hono } from "hono";
import {
  checkSessionMessageBody,
  oneLineSessionTitle,
  personSessionMessageRequestSchema,
  SESSION_MESSAGE_ERROR_CODES,
  sendSessionMessageRequestSchema,
  sendSessionMessageResponseSchema,
  sessionMessagePreferencesSchema,
  type SessionMessageSender,
} from "@open-inspect/shared/types/session-messages";
import { DEFAULT_CHILD_SESSION_KIND } from "@open-inspect/shared/types/child-results";
import type { MessageSource } from "@open-inspect/shared/types/sessions";
import { generateId } from "../auth/crypto";
import { SessionIndexStore, type SessionEntry } from "../db/session-index";
import { SessionMessagePreferenceStore } from "../db/session-message-preferences";
import { createLogger } from "../logger";
import { admit, dispatch } from "../routing/admit";
import type { ControlPlaneHonoEnv } from "../routing/hono-env";
import { SessionInternalPaths } from "../session/contracts";
import type { SessionMessageDeliveryRequest } from "../session/session-message-inbox";
import type { Env } from "../types";
import { parseBody } from "./body";
import {
  readActivePromptAuthor,
  userViewer,
  viewerMayAccessSession,
} from "./sandbox-acting-viewer";
import {
  json,
  NO_AUTHORIZATION,
  requirePermission,
  requireSession,
  SCM_AGNOSTIC_HUMAN_USER_ROUTE,
  SCM_AGNOSTIC_SANDBOX_ROUTE,
  type UserRouteContext,
} from "./shared";
import { dispatchSession, type SessionRouteContext } from "./session-route";

const logger = createLogger("router:session-messages");

/**
 * Prompt sources the control plane mints itself and queues under the session's owner without an
 * admitted account. A sandbox running one acts with its owner's access.
 */
const OWNER_AUTHORED_SOURCES: ReadonlySet<MessageSource> = new Set([
  "session_message",
  "child_result",
]);

/** Statuses a session takes no more messages in. */
const CLOSED_STATUSES = new Set(["archived", "cancelled"]);

function refuse(status: number, code: string, message: string): Response {
  return json({ error: message, code }, status);
}

function notFound(sessionId: string): Response {
  return refuse(
    404,
    "session_not_found",
    `Session "${sessionId}" was not found, or you cannot message it.`
  );
}

function closedRecipient(target: SessionEntry): Response {
  return refuse(
    409,
    SESSION_MESSAGE_ERROR_CODES.recipientClosed,
    `Session "${target.id}" is ${target.status} and takes no more messages.`
  );
}

/** Hand the message to the recipient's runtime and turn its answer into the sender's receipt. */
async function deliver(
  ctx: SessionRouteContext,
  target: SessionEntry,
  body: SessionMessageDeliveryRequest
): Promise<Response> {
  const response = await ctx.sessionRuntime.fetch(target.id, SessionInternalPaths.sessionMessage, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  logger.info("session_message.send", {
    event: "session_message.send",
    sender_kind: body.sender.kind,
    ...(body.sender.kind === "session" ? { sender_session_id: body.sender.sessionId } : {}),
    recipient_session_id: target.id,
    http_status: response.status,
    request_id: ctx.request_id,
    trace_id: ctx.trace_id,
  });
  if (!response.ok) return response;
  const delivered = (await response.json()) as Record<string, unknown>;
  return json(
    sendSessionMessageResponseSchema.parse({
      ...delivered,
      recipient: { id: target.id, title: target.title ?? null },
    })
  );
}

/** A session's sandbox sends another session a message (the `send-message` tool). */
export async function handleSandboxSendMessage(
  request: Request,
  _env: Env,
  params: { id: string },
  ctx: SessionRouteContext
): Promise<Response> {
  const senderId = params.id;
  if (ctx.principal?.kind !== "sandbox" || ctx.principal.sessionId !== senderId) {
    return refuse(403, "sandbox_required", "Only a session's own sandbox can send its messages");
  }
  const parsed = await parseBody(request, sendSessionMessageRequestSchema, "Invalid message");
  if (parsed instanceof Response) return parsed;
  if (parsed.targetSessionId === senderId) {
    return refuse(
      400,
      SESSION_MESSAGE_ERROR_CODES.selfSend,
      "A session cannot send a message to itself."
    );
  }
  const body = checkSessionMessageBody(parsed.content);
  if (!body.ok)
    return refuse(body.code === "session_message_too_large" ? 413 : 400, body.code, body.error);

  const store = new SessionIndexStore(ctx.db);
  const [sender, target] = await Promise.all([
    store.get(senderId),
    store.get(parsed.targetSessionId),
  ]);
  if (!sender) return refuse(404, "session_not_found", "This session is not indexed");
  if (!target) return notFound(parsed.targetSessionId);

  // The access is the person's whose prompt is running; a message queued by the control plane
  // itself runs under the session's owner.
  const author = await readActivePromptAuthor(ctx, senderId);
  if (!author) {
    return refuse(
      409,
      "no_active_prompt",
      "send-message works only while this session is running a prompt."
    );
  }
  const actingUserId =
    author.canonicalUserId ??
    (author.source && OWNER_AUTHORED_SOURCES.has(author.source) ? sender.userId : null);
  const viewer = actingUserId ? await userViewer(ctx, actingUserId) : null;
  if (!viewer || !(await viewerMayAccessSession(ctx, viewer, target, "collaborate"))) {
    return notFound(target.id);
  }
  if (CLOSED_STATUSES.has(target.status)) return closedRecipient(target);

  const targetIsParent = sender.parentSessionId === target.id;
  const targetIsChild = target.parentSessionId === sender.id;
  const senderIsOwnedChild =
    targetIsParent && (sender.childKind ?? DEFAULT_CHILD_SESSION_KIND) === "owned";
  if (senderIsOwnedChild && !parsed.urgent) {
    return refuse(
      409,
      SESSION_MESSAGE_ERROR_CODES.ownedChildToParent,
      "You are an owned child of that session: your result already reaches it automatically at " +
        "the end of each run, so do not message it. Put what it needs in your final reply. Only " +
        "if it must know something before you finish, send again with urgent: true."
    );
  }
  if (!targetIsParent && !targetIsChild) {
    const owners = [sender.userId, target.userId, actingUserId].filter(
      (userId): userId is string => typeof userId === "string" && userId.length > 0
    );
    if (await new SessionMessagePreferenceStore(ctx.db).anyOff(owners)) {
      return refuse(
        403,
        SESSION_MESSAGE_ERROR_CODES.messagesOff,
        "Messages between sessions are turned off in settings, so you can message only your own " +
          "parent and child sessions. Tell the person what you wanted to send instead."
      );
    }
  }

  const from: SessionMessageSender = {
    kind: "session",
    sessionId: sender.id,
    title: oneLineSessionTitle(sender.title),
  };
  return deliver(ctx, target, {
    messageId: parsed.messageId ?? generateId(),
    content: body.content,
    sender: from,
    ...(senderIsOwnedChild && parsed.urgent ? { urgent: true } : {}),
  });
}

/** A person, or their token, sends a session a message (the `send_session_message` MCP tool). */
export async function handlePersonSendMessage(
  request: Request,
  _env: Env,
  params: { id: string },
  ctx: SessionRouteContext
): Promise<Response> {
  const principal = ctx.principal;
  if (principal?.kind !== "user" && principal?.kind !== "personal-access-token") {
    return refuse(403, "user_required", "Only a person can send a message this way");
  }
  const parsed = await parseBody(request, personSessionMessageRequestSchema, "Invalid message");
  if (parsed instanceof Response) return parsed;
  const body = checkSessionMessageBody(parsed.content);
  if (!body.ok)
    return refuse(body.code === "session_message_too_large" ? 413 : 400, body.code, body.error);

  const target = await new SessionIndexStore(ctx.db).get(params.id);
  if (!target) return notFound(params.id);
  if (CLOSED_STATUSES.has(target.status)) return closedRecipient(target);

  return deliver(ctx, target, {
    messageId: parsed.messageId ?? generateId(),
    content: body.content,
    sender: { kind: "person", userId: principal.userId },
  });
}

/** The caller's own "Messages between sessions" setting; web and mobile edit it. */
type PreferenceRouteContext = Pick<UserRouteContext, "db"> & { principal: { userId: string } };

async function handleGetPreferences(
  _request: Request,
  _env: Env,
  _params: object,
  ctx: PreferenceRouteContext
): Promise<Response> {
  return json(await new SessionMessagePreferenceStore(ctx.db).get(ctx.principal.userId));
}

async function handleSetPreferences(
  request: Request,
  _env: Env,
  _params: object,
  ctx: PreferenceRouteContext
): Promise<Response> {
  const body = await parseBody(
    request,
    sessionMessagePreferencesSchema,
    "Invalid session message preferences"
  );
  if (body instanceof Response) return body;
  return json(await new SessionMessagePreferenceStore(ctx.db).set(ctx.principal.userId, body));
}

/** Browser sessions and the mobile app's token alike; the setting is the caller's own. */
const PREFERENCE_ROUTE_POLICY = {
  ...SCM_AGNOSTIC_HUMAN_USER_ROUTE,
  authorization: requirePermission("sessions.read", { service: "deny" }),
  personalAccessTokens: "accept",
  cacheControl: "private, no-store",
} as const;

export const sessionMessageRoutes = new Hono<ControlPlaneHonoEnv>();

// The sandbox of the sending session; whom it may message is checked in the handler.
sessionMessageRoutes.post(
  "/sessions/:id/send-message",
  admit({ ...SCM_AGNOSTIC_SANDBOX_ROUTE, authorization: NO_AUTHORIZATION }),
  (c) => dispatchSession(c, handleSandboxSendMessage)
);
sessionMessageRoutes.post(
  "/sessions/:id/session-messages",
  admit({
    ...SCM_AGNOSTIC_HUMAN_USER_ROUTE,
    authorization: requireSession("collaborate"),
    personalAccessTokens: "accept",
  }),
  (c) => dispatchSession(c, handlePersonSendMessage)
);
sessionMessageRoutes.get("/session-message-preferences", admit(PREFERENCE_ROUTE_POLICY), (c) =>
  dispatch(c, handleGetPreferences)
);
sessionMessageRoutes.put("/session-message-preferences", admit(PREFERENCE_ROUTE_POLICY), (c) =>
  dispatch(c, handleSetPreferences)
);
