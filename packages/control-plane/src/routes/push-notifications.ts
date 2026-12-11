/**
 * Push notifications for the mobile app: the phones that receive them and which kinds their owner
 * wants. Everything is keyed by the caller's own user id, so a person manages only their own
 * devices and preferences.
 *
 * The app calls these with the personal access token its sign-in issued. They need only
 * `sessions.read`, the permission every app sign-in has: a notification says no more about a session
 * than reading it does.
 */

import { Hono } from "hono";
import { z } from "zod";
import {
  expoPushTokenSchema,
  notificationPreferencesSchema,
  pushDeviceRegistrationSchema,
} from "@open-inspect/shared/types/push-notifications";
import { PushNotificationStore } from "../notifications/push-store";
import { admit, dispatch } from "../routing/admit";
import type { ControlPlaneHonoEnv } from "../routing/hono-env";
import type { Env } from "../types";
import { parseBody } from "./body";
import {
  error,
  json,
  requirePermission,
  SCM_AGNOSTIC_HUMAN_USER_ROUTE,
  type UserRouteContext,
} from "./shared";

const setPreferencesSchema = z.strictObject({ preferences: notificationPreferencesSchema });

/** A signed-in person or their access token; either way the rows belong to principal.userId. */
type PushRouteContext = Pick<UserRouteContext, "db"> & { principal: { userId: string } };

async function handleRegisterDevice(
  request: Request,
  _env: Env,
  _params: object,
  ctx: PushRouteContext
): Promise<Response> {
  const device = await parseBody(request, pushDeviceRegistrationSchema);
  if (device instanceof Response) return device;
  await new PushNotificationStore(ctx.db).registerDevice(ctx.principal.userId, device);
  return json({ registered: true });
}

async function handleUnregisterDevice(
  _request: Request,
  _env: Env,
  params: { token: string },
  ctx: PushRouteContext
): Promise<Response> {
  const token = expoPushTokenSchema.safeParse(params.token);
  if (!token.success) return error("Expected an Expo push token", 400);
  const removed = await new PushNotificationStore(ctx.db).unregisterDevice(
    ctx.principal.userId,
    token.data
  );
  // Signing out unregisters whether or not the device was registered, so this is not a 404.
  return json({ removed });
}

async function handleGetPreferences(
  _request: Request,
  _env: Env,
  _params: object,
  ctx: PushRouteContext
): Promise<Response> {
  const preferences = await new PushNotificationStore(ctx.db).getPreferences(ctx.principal.userId);
  return json({ preferences });
}

async function handleSetPreferences(
  request: Request,
  _env: Env,
  _params: object,
  ctx: PushRouteContext
): Promise<Response> {
  // The same shape GET returns, so a client sends back what it read with its changes.
  const body = await parseBody(request, setPreferencesSchema, "Invalid notification preferences");
  if (body instanceof Response) return body;
  const preferences = await new PushNotificationStore(ctx.db).setPreferences(
    ctx.principal.userId,
    body.preferences
  );
  return json({ preferences });
}

/** The permission a notification route needs; tokens and browser sessions alike. */
const PUSH_ROUTE_POLICY = {
  ...SCM_AGNOSTIC_HUMAN_USER_ROUTE,
  authorization: requirePermission("sessions.read", { service: "deny" }),
  personalAccessTokens: "accept",
  cacheControl: "private, no-store",
} as const;

export const pushNotificationRoutes = new Hono<ControlPlaneHonoEnv>();

pushNotificationRoutes.post("/push-devices", admit(PUSH_ROUTE_POLICY), (c) =>
  dispatch(c, handleRegisterDevice)
);

pushNotificationRoutes.delete("/push-devices/:token", admit(PUSH_ROUTE_POLICY), (c) =>
  dispatch(c, handleUnregisterDevice)
);

pushNotificationRoutes.get("/notification-preferences", admit(PUSH_ROUTE_POLICY), (c) =>
  dispatch(c, handleGetPreferences)
);

pushNotificationRoutes.put("/notification-preferences", admit(PUSH_ROUTE_POLICY), (c) =>
  dispatch(c, handleSetPreferences)
);
