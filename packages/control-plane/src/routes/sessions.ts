import { Hono } from "hono";
import type { ControlPlaneHonoEnv } from "../routing/hono-env";
import { sessionCreateRoutes } from "./session-create";
import { sessionChildRoutes } from "./session-children";
import { sessionChildSpawnRoutes } from "./session-child-spawn";
import { sessionFileRoutes } from "./session-files";
import { sessionIndexRoutes } from "./session-index";
import { sessionMediaRoutes } from "./session-media";
import { sessionMemoryRoutes } from "./session-memories";
import { sessionPromptRoutes } from "./session-prompt";
import { sessionPullRequestRoutes } from "./session-pull-requests";
import { sessionRuntimeProxyRoutes } from "./session-runtime-proxy";
import { sessionBatchArchiveRoutes } from "./session-batch-archive";
import { sessionAttachmentRoutes } from "./session-attachments";
import { sessionWsTokenRoutes } from "./session-ws-token";
import { sessionDiffRoutes } from "./session-diffs";
import { sessionCanvasRoutes } from "./session-canvas";
import { sessionSkillRoutes } from "./session-skills";
import { sessionExportRoutes } from "./session-export";
import { sessionScopeRoutes } from "./session-scope";
import { sessionMessageRoutes } from "./session-messages";

/** Mount order is precedence order: static session paths precede `/sessions/:id`. */
export const sessionRoutes = new Hono<ControlPlaneHonoEnv>();
for (const module of [
  sessionCreateRoutes,
  sessionScopeRoutes,
  sessionIndexRoutes,
  sessionExportRoutes,
  sessionRuntimeProxyRoutes,
  sessionBatchArchiveRoutes,
  sessionWsTokenRoutes,
  sessionPromptRoutes,
  sessionPullRequestRoutes,
  sessionMediaRoutes,
  sessionFileRoutes,
  sessionAttachmentRoutes,
  sessionDiffRoutes,
  sessionCanvasRoutes,
  sessionSkillRoutes,
  sessionMemoryRoutes,
  sessionChildSpawnRoutes,
  sessionChildRoutes,
  sessionMessageRoutes,
]) {
  sessionRoutes.route("/", module);
}
