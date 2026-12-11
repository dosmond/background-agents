import * as Notifications from "expo-notifications";
import { router, useSegments } from "expo-router";
import { useEffect, useState } from "react";

import { useAuth } from "@/lib/auth";
import { sessionIdFromNotificationData } from "@/lib/notifications";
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
 * Registers this device for push notifications while signed in, and opens the session a tapped
 * notification is about. Renders nothing.
 */
export function PushNotifications() {
  const { state, api } = useAuth();
  const segments = useSegments() as string[];
  const signedIn = state.status === "signed-in";
  const [pendingSessionId, setPendingSessionId] = useState<string | null>(null);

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
    const sessionId = sessionIdFromNotificationData(lastResponse.notification.request.content.data);
    if (sessionId) setPendingSessionId(sessionId);
    Notifications.clearLastNotificationResponse();
  }, [lastResponse]);

  // Open it once signed in and past the start screen, so the sign-in redirect cannot replace it.
  const settled = segments.length > 0 && segments[0] !== "connect";
  useEffect(() => {
    if (!pendingSessionId || !signedIn || !settled) return;
    setPendingSessionId(null);
    router.push({ pathname: "/sessions/[id]", params: { id: pendingSessionId } });
  }, [pendingSessionId, signedIn, settled]);

  return null;
}
