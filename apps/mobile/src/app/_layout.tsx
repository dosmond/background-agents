import { DarkTheme, DefaultTheme, ThemeProvider, router, useSegments } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import Stack from "expo-router/stack";
import { StatusBar } from "expo-status-bar";
import { useEffect, useMemo } from "react";
import { Platform } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";

import { ActionSheetProvider } from "@/components/action-sheet";
import { PushNotifications } from "@/components/push-notifications";
import { noteInteraction } from "@/lib/attention";
import { AuthProvider, useAuth } from "@/lib/auth";
import { AppThemeProvider, useColors } from "@/lib/theme-context";

SplashScreen.preventAutoHideAsync();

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

/** Sees every touch on its way down (and never claims it), so polling knows the app is in use. */
function noteTouch(): boolean {
  noteInteraction();
  return false;
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }} onStartShouldSetResponderCapture={noteTouch}>
      <AppThemeProvider>
        <AuthProvider>
          <RootStack />
        </AuthProvider>
      </AppThemeProvider>
    </GestureHandlerRootView>
  );
}

/**
 * Screens that need a signed-in API are guarded, so they are unmounted the moment someone signs
 * out instead of rendering once more without a token (AuthGate's redirect runs after render).
 */
function RootStack() {
  const colors = useColors();
  const { state } = useAuth();
  const signedIn = state.status === "signed-in";
  const navigationTheme = useMemo(() => {
    const base = colors.scheme === "dark" ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        background: colors.background,
        card: colors.background,
        border: colors.border,
        text: colors.text,
        primary: colors.accent,
      },
    };
  }, [colors]);
  return (
    <>
      <ThemeProvider value={navigationTheme}>
        <ActionSheetProvider>
          <StatusBar style={colors.scheme === "dark" ? "light" : "dark"} />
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
              // Said for every screen, because Android otherwise lets the whole app turn once one
              // screen (the video) has. iPhone builds are portrait already (app.json).
              orientation: Platform.OS === "android" ? "portrait_up" : undefined,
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
              <Stack.Screen name="sessions/[id]/canvas" options={{ title: "Canvas" }} />
              <Stack.Screen
                name="sessions/[id]/video"
                options={{ headerShown: false, animation: "fade" }}
              />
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
                name="suggested-repos"
                options={{ title: "Suggested repositories", presentation: "modal" }}
              />
              <Stack.Screen
                name="notifications"
                options={{ title: "Notifications", presentation: "modal" }}
              />
              <Stack.Screen name="budget/index" options={{ title: "Budget" }} />
              <Stack.Screen name="budget/advisor/[id]" options={{ title: "Advisor" }} />
              <Stack.Screen name="budget/recurring/[id]" options={{ title: "Recurring payment" }} />
            </Stack.Protected>
          </Stack>
        </ActionSheetProvider>
      </ThemeProvider>
    </>
  );
}
