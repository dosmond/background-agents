/**
 * A person's suggested repositories: the ones offered first when they start a new session. Keyed
 * by the caller's own user id, so a person reads and saves only their own list.
 *
 * The mobile app calls these with the personal access token its sign-in issued, so they need only
 * `sessions.read`, the permission every app sign-in has, as the push-notification routes do.
 */

import { Hono } from "hono";
import { repositorySuggestionsPayloadSchema } from "@open-inspect/shared/types/repository-suggestions";
import { RepositorySuggestionPreferencesStore } from "../db/repository-suggestion-preferences";
import { admit, dispatch } from "../routing/admit";
import type { ControlPlaneHonoEnv } from "../routing/hono-env";
import type { Env } from "../types";
import { parseBody } from "./body";
import {
  json,
  requirePermission,
  SCM_AGNOSTIC_HUMAN_USER_ROUTE,
  type UserRouteContext,
} from "./shared";

/** A signed-in person or their access token; either way the row belongs to principal.userId. */
type RepositorySuggestionsRouteContext = Pick<UserRouteContext, "db"> & {
  principal: { userId: string };
};

async function handleGetRepositorySuggestions(
  _request: Request,
  _env: Env,
  _params: object,
  ctx: RepositorySuggestionsRouteContext
): Promise<Response> {
  const repositories = await new RepositorySuggestionPreferencesStore(ctx.db).get(
    ctx.principal.userId
  );
  return json({ repositories });
}

async function handleSetRepositorySuggestions(
  request: Request,
  _env: Env,
  _params: object,
  ctx: RepositorySuggestionsRouteContext
): Promise<Response> {
  // The same shape GET returns, so a client sends back what it read with its changes.
  const body = await parseBody(request, repositorySuggestionsPayloadSchema);
  if (body instanceof Response) return body;
  const repositories = await new RepositorySuggestionPreferencesStore(ctx.db).set(
    ctx.principal.userId,
    body.repositories
  );
  return json({ repositories });
}

/** The same admission as the push-notification routes: tokens and browser sessions alike. */
const REPOSITORY_SUGGESTIONS_ROUTE_POLICY = {
  ...SCM_AGNOSTIC_HUMAN_USER_ROUTE,
  authorization: requirePermission("sessions.read", { service: "deny" }),
  personalAccessTokens: "accept",
  cacheControl: "private, no-store",
} as const;

export const repositorySuggestionRoutes = new Hono<ControlPlaneHonoEnv>();

repositorySuggestionRoutes.get(
  "/repository-suggestions",
  admit(REPOSITORY_SUGGESTIONS_ROUTE_POLICY),
  (c) => dispatch(c, handleGetRepositorySuggestions)
);

repositorySuggestionRoutes.put(
  "/repository-suggestions",
  admit(REPOSITORY_SUGGESTIONS_ROUTE_POLICY),
  (c) => dispatch(c, handleSetRepositorySuggestions)
);
