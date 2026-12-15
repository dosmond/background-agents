import type { Logger } from "../../logger";
import { SessionInternalPaths, type SessionInternalPath } from "../contracts";

/**
 * Route handler invoked by SessionDO.fetch dispatch. `log` is the
 * request-scoped logger (the session logger enriched with trace_id /
 * request_id correlation from the router); handlers thread it into any
 * request-serving code that logs.
 */
export type SessionInternalRouteHandler = (
  request: Request,
  url: URL,
  log: Logger
) => Promise<Response> | Response;

export interface SessionInternalRoute {
  method: "GET" | "POST";
  path: SessionInternalPath;
  handler: SessionInternalRouteHandler;
}

/** Handlers required to serve every internal SessionDO HTTP route. */
export interface SessionInternalRouteHandlers {
  init: SessionInternalRouteHandler;
  state: SessionInternalRouteHandler;
  snapshot: SessionInternalRouteHandler;
  sandboxAccess: SessionInternalRouteHandler;
  prompt: SessionInternalRouteHandler;
  promptRequest: SessionInternalRouteHandler;
  autofix: SessionInternalRouteHandler;
  stop: SessionInternalRouteHandler;
  sendPromptNow: SessionInternalRouteHandler;
  retrySandboxStart: SessionInternalRouteHandler;
  sandboxEvent: SessionInternalRouteHandler;
  sandboxError: SessionInternalRouteHandler;
  createMediaArtifact: SessionInternalRouteHandler;
  recordAttachment: SessionInternalRouteHandler;
  listParticipants: SessionInternalRouteHandler;
  listEvents: SessionInternalRouteHandler;
  listArtifacts: SessionInternalRouteHandler;
  listMessages: SessionInternalRouteHandler;
  exportTrace: SessionInternalRouteHandler;
  createPr: SessionInternalRouteHandler;
  pullRequestArtifactSnapshot: SessionInternalRouteHandler;
  pullRequestsRefresh: SessionInternalRouteHandler;
  pullRequestsStatus: SessionInternalRouteHandler;
  pullRequestMerge: SessionInternalRouteHandler;
  wsToken: SessionInternalRouteHandler;
  updateTitle: SessionInternalRouteHandler;
  budget: SessionInternalRouteHandler;
  archive: SessionInternalRouteHandler;
  unarchive: SessionInternalRouteHandler;
  expireDraft: SessionInternalRouteHandler;
  mcpContext: SessionInternalRouteHandler;
  mcpClose: SessionInternalRouteHandler;
  verifySandboxToken: SessionInternalRouteHandler;
  sandboxBootstrap: SessionInternalRouteHandler;
  scmCredentials: SessionInternalRouteHandler;
  sandboxSecrets: SessionInternalRouteHandler;
  tunnelUrls: SessionInternalRouteHandler;
  spawnContext: SessionInternalRouteHandler;
  activePromptAuthor: SessionInternalRouteHandler;
  memoryPromptContext: SessionInternalRouteHandler;
  childSummary: SessionInternalRouteHandler;
  parentPrompt: SessionInternalRouteHandler;
  cancel: SessionInternalRouteHandler;
  childSessionUpdate: SessionInternalRouteHandler;
  sessionMessage: SessionInternalRouteHandler;
  diffState: SessionInternalRouteHandler;
  diffStore: SessionInternalRouteHandler;
  diffFailure: SessionInternalRouteHandler;
  diffResolveFile: SessionInternalRouteHandler;
  diffRetry: SessionInternalRouteHandler;
  canvasState: SessionInternalRouteHandler;
  canvasBoard: SessionInternalRouteHandler;
  canvasBoardCreate: SessionInternalRouteHandler;
  canvasBoardUpdate: SessionInternalRouteHandler;
  canvasBoardRemove: SessionInternalRouteHandler;
  canvasBoardUndo: SessionInternalRouteHandler;
  canvasComment: SessionInternalRouteHandler;
}

/**
 * Build internal SessionDO HTTP routes from injected handlers.
 * Keeps route-to-path wiring separate from SessionDO business handlers.
 */
export function createSessionInternalRoutes(
  handlers: SessionInternalRouteHandlers
): SessionInternalRoute[] {
  return [
    { method: "POST", path: SessionInternalPaths.mcpContext, handler: handlers.mcpContext },
    { method: "POST", path: SessionInternalPaths.mcpClose, handler: handlers.mcpClose },
    { method: "POST", path: SessionInternalPaths.init, handler: handlers.init },
    { method: "GET", path: SessionInternalPaths.state, handler: handlers.state },
    { method: "GET", path: SessionInternalPaths.snapshot, handler: handlers.snapshot },
    {
      method: "GET",
      path: SessionInternalPaths.sandboxAccess,
      handler: handlers.sandboxAccess,
    },
    { method: "POST", path: SessionInternalPaths.prompt, handler: handlers.prompt },
    { method: "GET", path: SessionInternalPaths.promptRequest, handler: handlers.promptRequest },
    { method: "POST", path: SessionInternalPaths.autofix, handler: handlers.autofix },
    { method: "POST", path: SessionInternalPaths.stop, handler: handlers.stop },
    { method: "POST", path: SessionInternalPaths.sendPromptNow, handler: handlers.sendPromptNow },
    {
      method: "POST",
      path: SessionInternalPaths.retrySandboxStart,
      handler: handlers.retrySandboxStart,
    },
    { method: "POST", path: SessionInternalPaths.sandboxEvent, handler: handlers.sandboxEvent },
    { method: "POST", path: SessionInternalPaths.sandboxError, handler: handlers.sandboxError },
    {
      method: "POST",
      path: SessionInternalPaths.createMediaArtifact,
      handler: handlers.createMediaArtifact,
    },
    { method: "POST", path: SessionInternalPaths.attachments, handler: handlers.recordAttachment },
    {
      method: "GET",
      path: SessionInternalPaths.participants,
      handler: handlers.listParticipants,
    },
    { method: "GET", path: SessionInternalPaths.events, handler: handlers.listEvents },
    { method: "GET", path: SessionInternalPaths.artifacts, handler: handlers.listArtifacts },
    { method: "GET", path: SessionInternalPaths.messages, handler: handlers.listMessages },
    { method: "GET", path: SessionInternalPaths.traceExport, handler: handlers.exportTrace },
    { method: "POST", path: SessionInternalPaths.createPr, handler: handlers.createPr },
    {
      method: "POST",
      path: SessionInternalPaths.pullRequestArtifactSnapshot,
      handler: handlers.pullRequestArtifactSnapshot,
    },
    {
      method: "POST",
      path: SessionInternalPaths.pullRequestsRefresh,
      handler: handlers.pullRequestsRefresh,
    },
    {
      method: "GET",
      path: SessionInternalPaths.pullRequestsStatus,
      handler: handlers.pullRequestsStatus,
    },
    {
      method: "POST",
      path: SessionInternalPaths.pullRequestMerge,
      handler: handlers.pullRequestMerge,
    },
    { method: "POST", path: SessionInternalPaths.wsToken, handler: handlers.wsToken },
    { method: "POST", path: SessionInternalPaths.updateTitle, handler: handlers.updateTitle },
    { method: "POST", path: SessionInternalPaths.budget, handler: handlers.budget },
    { method: "POST", path: SessionInternalPaths.archive, handler: handlers.archive },
    { method: "POST", path: SessionInternalPaths.unarchive, handler: handlers.unarchive },
    { method: "POST", path: SessionInternalPaths.expireDraft, handler: handlers.expireDraft },
    {
      method: "POST",
      path: SessionInternalPaths.verifySandboxToken,
      handler: handlers.verifySandboxToken,
    },
    {
      method: "POST",
      path: SessionInternalPaths.sandboxBootstrap,
      handler: handlers.sandboxBootstrap,
    },
    {
      method: "POST",
      path: SessionInternalPaths.scmCredentials,
      handler: handlers.scmCredentials,
    },
    {
      method: "POST",
      path: SessionInternalPaths.sandboxSecrets,
      handler: handlers.sandboxSecrets,
    },
    { method: "GET", path: SessionInternalPaths.tunnelUrls, handler: handlers.tunnelUrls },
    { method: "GET", path: SessionInternalPaths.spawnContext, handler: handlers.spawnContext },
    {
      method: "GET",
      path: SessionInternalPaths.activePromptAuthor,
      handler: handlers.activePromptAuthor,
    },
    {
      method: "GET",
      path: SessionInternalPaths.memoryPromptContext,
      handler: handlers.memoryPromptContext,
    },
    { method: "GET", path: SessionInternalPaths.childSummary, handler: handlers.childSummary },
    { method: "POST", path: SessionInternalPaths.parentPrompt, handler: handlers.parentPrompt },
    { method: "POST", path: SessionInternalPaths.cancel, handler: handlers.cancel },
    {
      method: "POST",
      path: SessionInternalPaths.childSessionUpdate,
      handler: handlers.childSessionUpdate,
    },
    { method: "POST", path: SessionInternalPaths.sessionMessage, handler: handlers.sessionMessage },
    { method: "GET", path: SessionInternalPaths.diffState, handler: handlers.diffState },
    { method: "POST", path: SessionInternalPaths.diffStore, handler: handlers.diffStore },
    { method: "POST", path: SessionInternalPaths.diffFailure, handler: handlers.diffFailure },
    {
      method: "GET",
      path: SessionInternalPaths.diffResolveFile,
      handler: handlers.diffResolveFile,
    },
    { method: "POST", path: SessionInternalPaths.diffRetry, handler: handlers.diffRetry },
    { method: "GET", path: SessionInternalPaths.canvasState, handler: handlers.canvasState },
    { method: "GET", path: SessionInternalPaths.canvasBoard, handler: handlers.canvasBoard },
    {
      method: "POST",
      path: SessionInternalPaths.canvasBoardCreate,
      handler: handlers.canvasBoardCreate,
    },
    {
      method: "POST",
      path: SessionInternalPaths.canvasBoardUpdate,
      handler: handlers.canvasBoardUpdate,
    },
    {
      method: "POST",
      path: SessionInternalPaths.canvasBoardRemove,
      handler: handlers.canvasBoardRemove,
    },
    {
      method: "POST",
      path: SessionInternalPaths.canvasBoardUndo,
      handler: handlers.canvasBoardUndo,
    },
    { method: "POST", path: SessionInternalPaths.canvasComment, handler: handlers.canvasComment },
  ];
}
