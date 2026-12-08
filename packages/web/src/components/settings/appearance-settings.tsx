"use client";

import { useTheme } from "next-themes";
import { useId } from "react";
import {
  useSyntaxHighlightPreferences,
  LIGHT_THEMES,
  DARK_THEMES,
  type ColorSchemeMode,
  type SyntaxHighlightThemeDefinition,
} from "@/hooks/use-syntax-highlight-preferences";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { SunIcon, MoonIcon, MonitorIcon } from "@/components/ui/icons";
import {
  PALETTE_THEMES,
  colorSchemeOf,
  isPaletteTheme,
  paletteThemeClass,
  type PaletteThemeId,
} from "@/lib/color-themes";

const COLOR_SCHEME_OPTIONS: { value: ColorSchemeMode; label: string; icon: typeof SunIcon }[] = [
  { value: "light", label: "Light", icon: SunIcon },
  { value: "dark", label: "Dark", icon: MoonIcon },
  { value: "system", label: "System", icon: MonitorIcon },
];

const DEFAULT_PALETTE = "default";
type PaletteChoice = PaletteThemeId | typeof DEFAULT_PALETTE;

const SWATCH_TOKENS = ["--background", "--accent", "--success", "--warning", "--destructive"];

/**
 * Renders swatches from the palette's own CSS variables by scoping its theme class locally.
 * Reads the raw tokens because Tailwind's `--color-*` aliases resolve at :root.
 */
function PaletteSwatches({ id }: { id: PaletteThemeId }) {
  return (
    <span
      aria-hidden="true"
      className={`${paletteThemeClass(id)} inline-flex shrink-0 overflow-hidden rounded-sm border border-border`}
    >
      {SWATCH_TOKENS.map((token) => (
        <span key={token} className="h-3 w-3" style={{ backgroundColor: `var(${token})` }} />
      ))}
    </span>
  );
}

function PaletteRow({
  value,
  onChange,
}: {
  value: PaletteChoice;
  onChange: (value: PaletteChoice) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <label htmlFor={id} className="text-sm text-foreground">
          Color palette
        </label>
        <p className="text-xs text-muted-foreground mt-0.5">
          Editor palettes are dark; choosing Light or System restores the default
        </p>
      </div>
      <Select value={value} onValueChange={(next) => onChange(next as PaletteChoice)}>
        <SelectTrigger id={id} className="w-full sm:w-auto">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={DEFAULT_PALETTE}>Default</SelectItem>
          {PALETTE_THEMES.map((palette) => (
            <SelectItem key={palette.id} value={palette.id}>
              <span className="flex items-center gap-2">
                <PaletteSwatches id={palette.id} />
                {palette.label}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function ThemeRow({
  label,
  description,
  value,
  themes,
  onChange,
}: {
  label: string;
  description: string;
  value: string;
  themes: SyntaxHighlightThemeDefinition[];
  onChange: (id: string) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <label htmlFor={id} className="text-sm text-foreground">
          {label}
        </label>
        <p className="text-xs text-muted-foreground mt-0.5">{description}</p>
      </div>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full sm:w-auto">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {themes.map((t) => (
            <SelectItem key={t.id} value={t.id}>
              {t.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function AppearanceSettings() {
  const { colorSchemeMode, preferredLightTheme, preferredDarkTheme, update } =
    useSyntaxHighlightPreferences();
  const { theme, setTheme } = useTheme();
  const activePalette: PaletteChoice = isPaletteTheme(theme) ? theme : DEFAULT_PALETTE;
  // Palettes are dark themes, so the scheme toggle shows Dark while one is active.
  const selectedColorScheme: ColorSchemeMode =
    theme === "system" ? "system" : (colorSchemeOf(theme) ?? colorSchemeMode);

  const selectColorScheme = (mode: ColorSchemeMode) => {
    setTheme(mode);
    update({ colorSchemeMode: mode });
  };

  const selectPalette = (palette: PaletteChoice) => {
    if (palette === DEFAULT_PALETTE) {
      selectColorScheme("dark");
      return;
    }
    setTheme(palette);
    // Keeps the code-highlighting theme on its dark variant.
    update({ colorSchemeMode: "dark" });
  };

  return (
    <div>
      <h2 className="text-xl font-semibold text-foreground mb-1">Appearance</h2>
      <p className="text-sm text-muted-foreground mb-6">
        Customize the appearance of the application.
      </p>

      {/* Theme section */}
      <div className="mb-8">
        <h3 className="text-base font-medium text-foreground mb-1">Theme</h3>
        <p className="text-sm text-muted-foreground mb-4">
          Choose the color scheme and palette for the application.
        </p>

        <div className="divide-y divide-border-muted overflow-hidden rounded-xl border border-border-muted bg-card">
          {/* Color scheme mode toggle */}
          <div className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <span className="text-sm text-foreground">Color scheme</span>
              <p className="text-xs text-muted-foreground mt-0.5">
                Choose light, dark, or match your system theme
              </p>
            </div>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={selectedColorScheme}
              className="self-start"
              onValueChange={(value) => {
                if (value) selectColorScheme(value as ColorSchemeMode);
              }}
            >
              {COLOR_SCHEME_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                return (
                  <ToggleGroupItem key={opt.value} value={opt.value}>
                    <Icon className="w-3.5 h-3.5" />
                    {opt.label}
                  </ToggleGroupItem>
                );
              })}
            </ToggleGroup>
          </div>

          <PaletteRow value={activePalette} onChange={selectPalette} />
        </div>
      </div>

      {/* Code Highlighting section */}
      <div>
        <h3 className="text-base font-medium text-foreground mb-1">Code highlighting</h3>
        <p className="text-sm text-muted-foreground mb-4">
          Customize how code is displayed in sessions.
        </p>

        <div className="divide-y divide-border-muted overflow-hidden rounded-xl border border-border-muted bg-card">
          <ThemeRow
            label="Light theme"
            description="Used when color scheme is light"
            value={preferredLightTheme}
            themes={LIGHT_THEMES}
            onChange={(v) => update({ preferredLightTheme: v })}
          />
          <ThemeRow
            label="Dark theme"
            description="Used when color scheme is dark"
            value={preferredDarkTheme}
            themes={DARK_THEMES}
            onChange={(v) => update({ preferredDarkTheme: v })}
          />
        </div>
      </div>
    </div>
  );
}
