/**
 * Model-preferences routes and handlers.
 */

import { Hono } from "hono";
import type { Env } from "../types";
import {
  connectedProviderIds,
  providerConnectionsFromStatuses,
  type ModelProviderId,
  type ProviderConnection,
} from "@open-inspect/shared/model-providers";
import {
  DEFAULT_ENABLED_MODELS,
  DEFAULT_MODEL,
  VALID_MODELS,
  isValidModel,
  normalizeModelId,
  type ModelPreferenceChange,
  type ModelReasoningConfig,
} from "@open-inspect/shared/models";
import {
  HARNESS_IDS,
  getHarnessReasoningConfig,
  harnessSupportsModel,
  isValidHarness,
  type HarnessId,
  type HarnessPreferenceChange,
} from "@open-inspect/shared/harnesses";
import {
  ModelPreferencesConflictError,
  ModelPreferencesStore,
  ModelPreferencesValidationError,
} from "../db/model-preferences";
import { createLogger } from "../logger";
import { admit, dispatch } from "../routing/admit";
import type { ControlPlaneHonoEnv } from "../routing/hono-env";
import {
  GITHUB_USER_OR_SERVICE_ROUTE,
  type RequestContext,
  json,
  error,
  activeGlobal,
  requirePermission,
} from "./shared";
import { parseJsonBody } from "./body";
import { getModelProviderConnectionStatuses } from "../model-providers/connection-status";

const logger = createLogger("router:model-preferences");

/** The reasoning efforts of each model a harness runs; models without reasoning are left out. */
function harnessModelReasoning(harness: HarnessId): Record<string, ModelReasoningConfig> {
  return Object.fromEntries(
    VALID_MODELS.filter((model) => harnessSupportsModel(harness, model)).flatMap((model) => {
      const config = getHarnessReasoningConfig(harness, model);
      return config ? [[model, config]] : [];
    })
  );
}

/**
 * Catalog facts for clients that can't import the shared catalog (the phone app): the model a
 * session gets when none is chosen, and the efforts each harness offers for each model. Every
 * model is covered, not only the enabled ones, since a session can run on one disabled since.
 */
const CATALOG_FACTS = {
  defaultModel: DEFAULT_MODEL,
  modelReasoning: Object.fromEntries(
    HARNESS_IDS.map((harness) => [harness, harnessModelReasoning(harness)])
  ),
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function getModelPreferences(
  request: Request,
  env: Env,
  _params: object,
  ctx: RequestContext
): Promise<Response> {
  const strict = new URL(request.url).searchParams.get("strict") === "true";
  const store = new ModelPreferencesStore(ctx.db);

  try {
    const snapshot = await store.getSnapshot();
    return json({
      enabledModels: snapshot.enabledModels,
      enabledHarnesses: snapshot.enabledHarnesses,
      revision: snapshot.revision,
      ...CATALOG_FACTS,
      ...(await connectionsOrEmpty(env, ctx)),
    });
  } catch (e) {
    logger.error("Failed to get model preferences", {
      error: e instanceof Error ? e.message : String(e),
      request_id: ctx.request_id,
      trace_id: ctx.trace_id,
    });
    return strict
      ? error("Model preferences storage unavailable", 503)
      : json({
          enabledModels: DEFAULT_ENABLED_MODELS,
          enabledHarnesses: HARNESS_IDS,
          revision: 0,
          ...CATALOG_FACTS,
          ...(await connectionsOrEmpty(env, ctx)),
        });
  }
}

/**
 * Connection status is additive context for preference readers, so a failure to
 * read it never hides the preferences. The fields are omitted rather than empty:
 * `[]` would claim that no provider is connected.
 *
 * `providerConnections` says which credential kinds each provider has, so a
 * reader can tell whether a harness can use it (`isProviderConnectedForHarness`).
 * `connectedProviders` (providers with any connection) stays for bots deployed
 * before `providerConnections` existed.
 */
async function connectionsOrEmpty(
  env: Env,
  ctx: RequestContext
): Promise<{ connectedProviders?: ModelProviderId[]; providerConnections?: ProviderConnection[] }> {
  try {
    const statuses = await getModelProviderConnectionStatuses(ctx.db, env);
    return {
      connectedProviders: connectedProviderIds(statuses),
      providerConnections: providerConnectionsFromStatuses(statuses),
    };
  } catch (e) {
    logger.error("Failed to get connected model providers", {
      error: e instanceof Error ? e.message : String(e),
      request_id: ctx.request_id,
      trace_id: ctx.trace_id,
    });
    return {};
  }
}

async function setModelPreferences(
  _request: Request,
  _env: Env,
  _params: object,
  ctx: RequestContext
): Promise<Response> {
  logger.warn("model_preferences.legacy_put_rejected", {
    event: "model_preferences.legacy_put_rejected",
    request_id: ctx.request_id,
    trace_id: ctx.trace_id,
  });
  return error("PUT model preferences updates are no longer supported; use PATCH", 405);
}

interface PreferenceChanges {
  changes: ModelPreferenceChange[];
  harnessChanges: HarnessPreferenceChange[];
}

/**
 * `changes` toggles models and `harnessChanges` toggles harnesses (agents); either may be omitted,
 * but together they must change something.
 */
function parseModelPreferenceChanges(body: unknown): PreferenceChanges | Response {
  const optionalArray = (value: unknown): unknown[] | null =>
    value === undefined ? [] : Array.isArray(value) ? value : null;
  const rawChanges = isRecord(body) ? optionalArray(body.changes) : null;
  const rawHarnessChanges = isRecord(body) ? optionalArray(body.harnessChanges) : null;
  if (!rawChanges || !rawHarnessChanges || rawChanges.length + rawHarnessChanges.length === 0) {
    return error("Request body must include a non-empty changes or harnessChanges array", 400);
  }

  const harnessChanges: HarnessPreferenceChange[] = [];
  const seenHarnesses = new Set<string>();
  for (const value of rawHarnessChanges) {
    if (!isRecord(value) || !isValidHarness(value.harness) || typeof value.enabled !== "boolean") {
      return error(
        `Each harness change must include a harness (${HARNESS_IDS.join(", ")}) and enabled boolean`,
        400
      );
    }
    if (seenHarnesses.has(value.harness)) {
      return error(`Duplicate agent preference: ${value.harness}`, 400);
    }
    seenHarnesses.add(value.harness);
    harnessChanges.push({ harness: value.harness, enabled: value.enabled });
  }

  const changes: ModelPreferenceChange[] = [];
  const seen = new Set<string>();
  for (const value of rawChanges) {
    if (
      !isRecord(value) ||
      typeof value.modelId !== "string" ||
      typeof value.enabled !== "boolean"
    ) {
      return error("Each change must include a modelId string and enabled boolean", 400);
    }
    if (!isValidModel(value.modelId) || normalizeModelId(value.modelId) !== value.modelId) {
      return error(`Invalid canonical model ID: ${value.modelId}`, 400);
    }
    if (seen.has(value.modelId)) {
      return error(`Duplicate model preference: ${value.modelId}`, 400);
    }
    seen.add(value.modelId);
    changes.push({ modelId: value.modelId, enabled: value.enabled });
  }
  return { changes, harnessChanges };
}

async function patchModelPreferences(
  request: Request,
  _env: Env,
  _params: object,
  ctx: RequestContext
): Promise<Response> {
  if (!ctx.db) return error("Model preferences storage is not configured", 503);

  const body = await parseJsonBody(request);
  if (body instanceof Response) return body;
  const parsed = parseModelPreferenceChanges(body);
  if (parsed instanceof Response) return parsed;
  const { changes, harnessChanges } = parsed;

  try {
    const snapshot = await new ModelPreferencesStore(ctx.db).applyChanges(changes, harnessChanges);
    logger.info("model_preferences.updated", {
      event: "model_preferences.updated",
      enabled_count: snapshot.enabledModels.length,
      changed_count: changes.length,
      enabled_harnesses: snapshot.enabledHarnesses,
      harness_changed_count: harnessChanges.length,
      request_id: ctx.request_id,
      trace_id: ctx.trace_id,
    });
    return json({
      enabledModels: snapshot.enabledModels,
      enabledHarnesses: snapshot.enabledHarnesses,
      revision: snapshot.revision,
    });
  } catch (e) {
    if (e instanceof ModelPreferencesValidationError) return error(e.message, 400);
    if (e instanceof ModelPreferencesConflictError) return error(e.message, 409);
    logger.error("Failed to update model preferences", {
      error: e instanceof Error ? e.message : String(e),
      request_id: ctx.request_id,
      trace_id: ctx.trace_id,
    });
    return error("Model preferences storage unavailable", 503);
  }
}

export const modelPreferencesRoutes = new Hono<ControlPlaneHonoEnv>();

modelPreferencesRoutes.get(
  "/model-preferences",
  admit({
    ...GITHUB_USER_OR_SERVICE_ROUTE,
    authorization: activeGlobal({
      actorlessGrants: [
        { service: "slack-bot" },
        { service: "github-bot" },
        // Linear resolves its default model against the enabled and connected models.
        { service: "linear-bot" },
      ],
    }),
    // Every active browser user reads the model list. A token reads it only to choose a model for
    // a new session, so it needs sessions.create; browser users are unaffected.
    personalAccessTokens: { accept: true, requires: ["sessions.create"] },
    cacheControl: "private, no-store",
  }),
  (c) => dispatch(c, getModelPreferences)
);

modelPreferencesRoutes.put(
  "/model-preferences",
  admit({
    ...GITHUB_USER_OR_SERVICE_ROUTE,
    authorization: requirePermission("models.preferences.manage"),
  }),
  (c) => dispatch(c, setModelPreferences)
);

modelPreferencesRoutes.patch(
  "/model-preferences",
  admit({
    ...GITHUB_USER_OR_SERVICE_ROUTE,
    authorization: requirePermission("models.preferences.manage"),
  }),
  (c) => dispatch(c, patchModelPreferences)
);
