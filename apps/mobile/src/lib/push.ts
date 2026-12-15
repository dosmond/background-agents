import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

import type { Api } from "./api";
import { BUDGET_NOTIFICATION_CHANNEL_ID, SESSION_NOTIFICATION_CHANNEL_ID } from "./notifications";

/** The Expo push token this device last registered, so signing out can remove it. */
const REGISTERED_TOKEN_KEY = "open-inspect.push-token.v1";
/** Signing out waits at most this long to unregister the device before going ahead anyway. */
export const PUSH_UNREGISTER_TIMEOUT_MS = 5_000;

export type PushRegistration =
  | { status: "registered"; token: string }
  /** The person said no, now or earlier; only the system settings can change it. */
  | { status: "denied" }
  /** A simulator, the web, or a build without an EAS project id. */
  | { status: "unavailable"; reason: string };

/** Android shows nothing for a channel that does not exist, and asks permission only after one does. */
export async function ensureNotificationChannels(): Promise<void> {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync(SESSION_NOTIFICATION_CHANNEL_ID, {
    name: "Sessions",
    description: "When an agent needs you, finishes, fails, or opens a pull request",
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 200, 120, 200],
  });
  await Notifications.setNotificationChannelAsync(BUDGET_NOTIFICATION_CHANNEL_ID, {
    name: "Budget",
    description: "When a recurring payment changes price, misses a charge, or starts",
    importance: Notifications.AndroidImportance.DEFAULT,
  });
}

function easProjectId(): string | null {
  const fromConfig = (Constants.expoConfig?.extra as { eas?: { projectId?: unknown } } | undefined)
    ?.eas?.projectId;
  if (typeof fromConfig === "string" && fromConfig) return fromConfig;
  const fromEas = Constants.easConfig?.projectId;
  return typeof fromEas === "string" && fromEas ? fromEas : null;
}

/** Whether notifications are allowed, without asking. */
export async function hasPushPermission(): Promise<boolean> {
  const { status } = await Notifications.getPermissionsAsync();
  return status === "granted";
}

/** Ask for permission if needed, then get this device's Expo push token. */
async function obtainPushToken(): Promise<PushRegistration> {
  if (Platform.OS !== "android" && Platform.OS !== "ios") {
    return { status: "unavailable", reason: "Push notifications need the phone app." };
  }
  if (!Device.isDevice) {
    return { status: "unavailable", reason: "Push notifications need a real device." };
  }
  const projectId = easProjectId();
  if (!projectId) {
    return { status: "unavailable", reason: "This build has no EAS project id." };
  }
  await ensureNotificationChannels();
  const current = await Notifications.getPermissionsAsync();
  let status = current.status;
  if (status !== "granted" && current.canAskAgain) {
    status = (await Notifications.requestPermissionsAsync()).status;
  }
  if (status !== "granted") return { status: "denied" };
  const token = await Notifications.getExpoPushTokenAsync({ projectId });
  return { status: "registered", token: token.data };
}

/** Register this device for the signed-in person's notifications. */
export async function registerForPush(api: Api): Promise<PushRegistration> {
  const result = await obtainPushToken();
  if (result.status !== "registered") return result;
  await api.registerPushDevice(result.token, Platform.OS === "ios" ? "ios" : "android");
  await SecureStore.setItemAsync(REGISTERED_TOKEN_KEY, result.token);
  return result;
}

/**
 * Stop this device receiving the signed-in person's notifications. Best effort and bounded: a
 * revoked token or no network must not keep anyone from signing out.
 */
export async function unregisterForPush(api: Api): Promise<void> {
  const token = await SecureStore.getItemAsync(REGISTERED_TOKEN_KEY).catch(() => null);
  if (!token) return;
  await SecureStore.deleteItemAsync(REGISTERED_TOKEN_KEY).catch(() => {});
  await Promise.race([
    api.unregisterPushDevice(token).catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, PUSH_UNREGISTER_TIMEOUT_MS)),
  ]);
}
