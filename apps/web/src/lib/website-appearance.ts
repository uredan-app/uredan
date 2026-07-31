import {
  colorModes,
  defaultAppearancePreferences,
  normalizeAppearancePreferences,
  visualThemes,
  type AppearancePreferences
} from "@uredan/brand";

export const WEBSITE_APPEARANCE_STORAGE_KEY = "uredan.website.appearance";

export function parseWebsiteAppearance(value: string | null): AppearancePreferences {
  if (!value) return { ...defaultAppearancePreferences };

  try {
    return normalizeAppearancePreferences(JSON.parse(value));
  } catch {
    return { ...defaultAppearancePreferences };
  }
}

export function serializeWebsiteAppearance(appearance: AppearancePreferences): string {
  return JSON.stringify(normalizeAppearancePreferences(appearance));
}

export function getWebsiteAppearanceBootScript(): string {
  return `(() => {
    const storageKey = ${JSON.stringify(WEBSITE_APPEARANCE_STORAGE_KEY)};
    const colorModes = ${JSON.stringify(colorModes)};
    const visualThemes = ${JSON.stringify(visualThemes)};
    let stored = null;
    try {
      stored = JSON.parse(window.localStorage.getItem(storageKey) || "null");
    } catch {}
    const colorMode = stored && colorModes.includes(stored.colorMode) ? stored.colorMode : "system";
    const visualTheme = stored && visualThemes.includes(stored.visualTheme) ? stored.visualTheme : "neutral";
    const resolvedColorMode = colorMode === "system"
      ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
      : colorMode;
    const hour = new Date().getHours();
    const phase = hour >= 5 && hour < 9
      ? "dawn"
      : hour >= 9 && hour < 17
        ? "day"
        : hour >= 17 && hour < 21
          ? "sunset"
          : "night";
    const root = document.documentElement;
    root.dataset.colorMode = colorMode;
    root.dataset.resolvedColorMode = resolvedColorMode;
    root.dataset.visualTheme = visualTheme;
    root.dataset.logoPhase = phase;
    root.classList.toggle("dark", resolvedColorMode === "dark");
    root.style.colorScheme = resolvedColorMode;
  })();`;
}
