import useSWR from "swr";
import {
  sessionMessagePreferencesSchema,
  type SessionMessagePreferences,
} from "@open-inspect/shared/types/session-messages";
import { useAuthSession } from "@/lib/auth-session";
import { browserApiJson } from "@/lib/browser-api-json";

const SESSION_MESSAGE_PREFERENCES_KEY = "/api/session-message-preferences";

/** The signed-in person's "Messages between sessions" setting. */
export function useSessionMessagePreferences() {
  const { data: session, status } = useAuthSession();
  const { data, isLoading, error, mutate } = useSWR(
    session ? SESSION_MESSAGE_PREFERENCES_KEY : null,
    (path) =>
      browserApiJson(
        path,
        sessionMessagePreferencesSchema,
        "Could not load session message preferences"
      )
  );
  return { preferences: data, loading: status === "loading" || isLoading, error, mutate };
}

export function setSessionMessagePreferences(
  input: SessionMessagePreferences
): Promise<SessionMessagePreferences> {
  return browserApiJson(
    SESSION_MESSAGE_PREFERENCES_KEY,
    sessionMessagePreferencesSchema,
    "Could not save session message preferences",
    { method: "PUT", body: JSON.stringify(input) }
  );
}
