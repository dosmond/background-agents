import * as Notifications from "expo-notifications";
import { router, useSegments } from "expo-router";
import { useEffect, useState } from "react";

import { useAuth } from "@/lib/auth";
import { notificationTarget, type NotificationTarget } from "@/lib/notifications";
import { registerForPush } from "@/lib/push";

// Show a notification that arrives while the app is open, too: it may be about another session.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

/**
 * Registers this device for push notifications while signed in, and opens what a tapped
 * notification is about: its session, or Budget's recurring payment. Renders nothing.
 */
export function PushNotifications() {
  const { state, api } = useAuth();
  const segments = useSegments() as string[];
  const signedIn = state.status === "signed-in";
  const [pending, setPending] = useState<NotificationTarget | null>(null);

  // Registering on every launch keeps a rotated token current; the server writes only on change.
  useEffect(() => {
    if (!api) return;
    registerForPush(api).catch(() => {
      // Offline or the server is unreachable; the next launch tries again.
    });
  }, [api]);

  // A tap that launched the app, then every later tap.
  const lastResponse = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (!lastResponse) return;
    if (lastResponse.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const target = notificationTarget(lastResponse.notification.request.content.data);
    if (target) setPending(target);
    Notifications.clearLastNotificationResponse();
  }, [lastResponse]);

  // Open it once signed in and past the start screen, so the sign-in redirect cannot replace it.
  const settled = segments.length > 0 && segments[0] !== "connect";
  useEffect(() => {
    if (!pending || !signedIn || !settled) return;
    setPending(null);
    if (pending.screen === "session") {
      router.push({ pathname: "/sessions/[id]", params: { id: pending.id } });
    } else if (pending.screen === "recurring-series") {
      router.push({ pathname: "/budget/recurring/[id]", params: { id: pending.id } });
    } else {
      router.push({ pathname: "/budget", params: { tab: "recurring" } });
    }
  }, [pending, signedIn, settled]);

  return null;
}
