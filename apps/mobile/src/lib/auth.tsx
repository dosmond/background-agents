import * as SecureStore from "expo-secure-store";
import * as WebBrowser from "expo-web-browser";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import {
  ApiError,
  createApi,
  fetchNativeAuthConfig,
  normalizeOrigin,
  type Api,
  type Connection,
} from "./api";
import { createPkcePair, randomState } from "./pkce";
import { unregisterForPush } from "./push";

const CONNECTION_KEY = "open-inspect.connection.v1";

/** The URL the web app's native callback forwards to. Must match `scheme` in app.json. */
export const APP_AUTH_CALLBACK_URL = "danstack://auth/callback";

type AuthState =
  | { status: "loading" }
  | { status: "signed-out"; notice?: string }
  | { status: "signed-in"; connection: Connection };

interface AuthContextValue {
  state: AuthState;
  api: Api | null;
  /** Sign in through the deployment's OAuth consent page. */
  signInWithBrowser(serverAddress: string): Promise<void>;
  /** Sign in with a personal access token created in Settings > Access tokens. */
  signInWithToken(serverAddress: string, token: string): Promise<void>;
  signOut(notice?: string): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

async function saveConnection(connection: Connection): Promise<void> {
  await SecureStore.setItemAsync(CONNECTION_KEY, JSON.stringify(connection));
}

async function loadConnection(): Promise<Connection | null> {
  const raw = await SecureStore.getItemAsync(CONNECTION_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<Connection>;
    if (parsed.webOrigin && parsed.controlPlaneUrl && parsed.token) {
      return {
        webOrigin: parsed.webOrigin,
        controlPlaneUrl: parsed.controlPlaneUrl,
        token: parsed.token,
        appName: parsed.appName ?? "Danstack AI",
      };
    }
  } catch {
    // Corrupt entry; treat as signed out.
  }
  return null;
}

/** Confirm a token works before keeping it, so a typo fails at sign-in rather than later. */
async function verifyToken(connection: Connection): Promise<void> {
  try {
    await createApi(connection).listSessions({ limit: 1 });
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) {
      throw new ApiError(
        "This token cannot read sessions. Create one with the sessions permissions.",
        403
      );
    }
    throw error;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: "loading" });

  useEffect(() => {
    loadConnection()
      .then((saved) => {
        // In development with a dev token set (see connect.tsx), a connection saved for another
        // token is from an earlier local server; drop it so the connect screen signs in afresh.
        const devToken = process.env.EXPO_PUBLIC_DEV_TOKEN;
        const connection = __DEV__ && devToken && saved?.token !== devToken ? null : saved;
        setState(connection ? { status: "signed-in", connection } : { status: "signed-out" });
      })
      .catch(() => setState({ status: "signed-out" }));
  }, []);

  const signInWithToken = useCallback(async (serverAddress: string, token: string) => {
    const webOrigin = normalizeOrigin(serverAddress);
    const config = await fetchNativeAuthConfig(webOrigin);
    const connection: Connection = {
      webOrigin,
      controlPlaneUrl: config.controlPlaneUrl,
      appName: config.appName,
      token: token.trim(),
    };
    await verifyToken(connection);
    await saveConnection(connection);
    setState({ status: "signed-in", connection });
  }, []);

  const signInWithBrowser = useCallback(async (serverAddress: string) => {
    const webOrigin = normalizeOrigin(serverAddress);
    const config = await fetchNativeAuthConfig(webOrigin);
    const pkce = await createPkcePair();
    const oauthState = randomState();
    const authorizeUrl = new URL(config.authorizationEndpoint);
    authorizeUrl.search = new URLSearchParams({
      response_type: "code",
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      code_challenge: pkce.challenge,
      code_challenge_method: "S256",
      state: oauthState,
      scope: config.scope,
    }).toString();

    const result = await WebBrowser.openAuthSessionAsync(
      authorizeUrl.toString(),
      APP_AUTH_CALLBACK_URL
    );
    if (result.type !== "success") throw new Error("Sign-in was cancelled.");

    const returned = new URL(result.url);
    const error = returned.searchParams.get("error");
    if (error) {
      throw new Error(returned.searchParams.get("error_description") ?? `Sign-in failed: ${error}`);
    }
    if (returned.searchParams.get("state") !== oauthState) {
      throw new Error("Sign-in returned an unexpected response. Try again.");
    }
    const code = returned.searchParams.get("code");
    if (!code) throw new Error("Sign-in returned no authorization code.");

    const tokenResponse = await fetch(config.tokenEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: config.redirectUri,
        client_id: config.clientId,
        code_verifier: pkce.verifier,
      }).toString(),
    });
    const body = (await tokenResponse.json().catch(() => ({}))) as {
      access_token?: string;
      error_description?: string;
      error?: string;
    };
    if (!tokenResponse.ok || !body.access_token) {
      throw new Error(body.error_description ?? body.error ?? "The server did not issue a token.");
    }
    const connection: Connection = {
      webOrigin,
      controlPlaneUrl: config.controlPlaneUrl,
      appName: config.appName,
      token: body.access_token,
    };
    await saveConnection(connection);
    setState({ status: "signed-in", connection });
  }, []);

  const signOut = useCallback(async (notice?: string) => {
    // Stop this phone receiving the account's notifications while the token still works.
    const saved = await loadConnection().catch(() => null);
    if (saved) await unregisterForPush(createApi(saved)).catch(() => {});
    await SecureStore.deleteItemAsync(CONNECTION_KEY);
    setState({ status: "signed-out", notice });
  }, []);

  const api = useMemo(
    () => (state.status === "signed-in" ? createApi(state.connection) : null),
    [state]
  );

  const value = useMemo(
    () => ({ state, api, signInWithBrowser, signInWithToken, signOut }),
    [state, api, signInWithBrowser, signInWithToken, signOut]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}

/** The API for a screen that is only reachable while signed in. */
export function useApi(): {
  api: Api;
  connection: Connection;
  signOut: AuthContextValue["signOut"];
} {
  const { state, api, signOut } = useAuth();
  if (state.status !== "signed-in" || !api) throw new Error("Not signed in");
  return { api, connection: state.connection, signOut };
}
