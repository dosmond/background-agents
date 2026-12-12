import * as SecureStore from "expo-secure-store";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useColorScheme } from "react-native";

import {
  DEFAULT_THEME_PREFERENCE,
  PALETTES,
  isThemePreference,
  resolveTheme,
  type Palette,
  type ThemePreference,
} from "@/lib/palettes";

const THEME_PREFERENCE_KEY = "theme-preference";

interface ThemeState {
  colors: Palette;
  preference: ThemePreference;
  setPreference(preference: ThemePreference): void;
}

const ThemeContext = createContext<ThemeState | null>(null);

/**
 * Holds the chosen theme. The choice lives on this device, as the web app keeps its choice per
 * browser; until it has loaded, the phone's own light or dark setting decides.
 */
export function AppThemeProvider({ children }: { children: ReactNode }) {
  const systemScheme = useColorScheme();
  const [preference, setPreferenceState] = useState<ThemePreference>(DEFAULT_THEME_PREFERENCE);

  useEffect(() => {
    let cancelled = false;
    SecureStore.getItemAsync(THEME_PREFERENCE_KEY)
      .then((stored) => {
        if (!cancelled && isThemePreference(stored)) setPreferenceState(stored);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    SecureStore.setItemAsync(THEME_PREFERENCE_KEY, next).catch(() => {});
  }, []);

  const value = useMemo<ThemeState>(
    () => ({
      colors: PALETTES[resolveTheme(preference, systemScheme)],
      preference,
      setPreference,
    }),
    [preference, systemScheme, setPreference]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeState {
  const theme = useContext(ThemeContext);
  if (!theme) throw new Error("useTheme must be used inside AppThemeProvider");
  return theme;
}

/** The active palette. */
export function useColors(): Palette {
  return useTheme().colors;
}

/**
 * Declares a component's styles against the palette, returning a hook that builds them once per
 * theme: `const useStyles = makeStyles((colors) => StyleSheet.create({ ... }))`.
 */
export function makeStyles<T>(build: (colors: Palette) => T): () => T {
  const cache = new WeakMap<Palette, T>();
  return function useStyles() {
    const colors = useColors();
    let styles = cache.get(colors);
    if (!styles) {
      styles = build(colors);
      cache.set(colors, styles);
    }
    return styles;
  };
}
