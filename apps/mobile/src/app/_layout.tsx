import { DarkTheme, ThemeProvider, router, useSegments } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import Stack from "expo-router/stack";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";

import { ActionSheetProvider } from "@/components/action-sheet";
import { PushNotifications } from "@/components/push-notifications";
import { AuthProvider, useAuth } from "@/lib/auth";
import { colors } from "@/lib/theme";

SplashScreen.preventAutoHideAsync();

const theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: colors.background,
    card: colors.background,
    border: colors.border,
    text: colors.text,
    primary: colors.accent,
  },
};

/** Sends signed-out people to /connect and signed-in people away from it. */
function AuthGate() {
  const { state } = useAuth();
  const segments = useSegments() as string[];

  useEffect(() => {
    if (state.status === "loading") return;
    void SplashScreen.hideAsync();
    const onConnect = segments[0] === "connect";
    if (state.status === "signed-out" && !onConnect) router.replace("/connect");
    if (state.status === "signed-in" && (onConnect || segments.length === 0))
      router.replace("/sessions");
  }, [state.status, segments]);

  return null;
}

export default function RootLayout() {
  return (
    <AuthProvider>
      <RootStack />
    </AuthProvider>
  );
}

/**
 * Screens that need a signed-in API are guarded, so they are unmounted the moment someone signs
 * out instead of rendering once more without a token (AuthGate's redirect runs after render).
 */
function RootStack() {
  const { state } = useAuth();
  const signedIn = state.status === "signed-in";
  return (
    <>
      <ThemeProvider value={theme}>
        <ActionSheetProvider>
          <StatusBar style="light" />
          <AuthGate />
          <PushNotifications />
          <Stack
            screenOptions={{
              headerStyle: { backgroundColor: colors.background },
              headerTintColor: colors.text,
              headerTitleStyle: { fontWeight: "600", color: colors.text },
              headerLargeTitleStyle: { color: colors.text },
              headerShadowVisible: false,
              contentStyle: { backgroundColor: colors.background },
            }}
          >
            <Stack.Screen name="index" options={{ headerShown: false }} />
            <Stack.Screen name="connect" options={{ headerShown: false, gestureEnabled: false }} />
            <Stack.Protected guard={signedIn}>
              <Stack.Screen
                name="sessions/index"
                options={{ title: "Sessions", headerLargeTitle: true }}
              />
              <Stack.Screen name="sessions/[id]/index" options={{ title: "" }} />
              <Stack.Screen name="sessions/[id]/agents/[taskId]" options={{ title: "Subagent" }} />
              <Stack.Screen
                name="sessions/[id]/diff"
                options={{ title: "Changes", presentation: "modal" }}
              />
              <Stack.Screen name="new" options={{ title: "New session", presentation: "modal" }} />
              <Stack.Screen
                name="settings"
                options={{ title: "Settings", presentation: "modal" }}
              />
              <Stack.Screen
                name="notifications"
                options={{ title: "Notifications", presentation: "modal" }}
              />
            </Stack.Protected>
          </Stack>
        </ActionSheetProvider>
      </ThemeProvider>
    </>
  );
}
