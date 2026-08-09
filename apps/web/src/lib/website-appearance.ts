import {
  colorModes,
  defaultAppearancePreferences,
  getThemeFaviconDataUrl,
  logoPhases,
  normalizeAppearancePreferences,
  themeLogoAppearances,
  visualThemes,
  type AppearancePreferences
} from "@uredan/brand";

export const WEBSITE_APPEARANCE_STORAGE_KEY = "uredan.website.appearance";

const websiteThemeFavicons = Object.fromEntries([
  ...logoPhases.map((phase) => [phase, getThemeFaviconDataUrl("neutral", phase)] as const),
  ...themeLogoAppearances.map(
    (visualTheme) => [visualTheme, getThemeFaviconDataUrl(visualTheme, "day")] as const
  )
]);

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
    const themeFavicons = ${JSON.stringify(websiteThemeFavicons)};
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
    const faviconAppearance = visualTheme === "neutral" || visualTheme === "time"
      ? phase
      : visualTheme;
    const root = document.documentElement;
    root.dataset.colorMode = colorMode;
    root.dataset.resolvedColorMode = resolvedColorMode;
    root.dataset.visualTheme = visualTheme;
    root.dataset.logoPhase = phase;
    root.classList.toggle("dark", resolvedColorMode === "dark");
    root.style.colorScheme = resolvedColorMode;
    let runtimeFavicon = document.querySelector('link[data-uredan-runtime-favicon]');
    if (!runtimeFavicon) {
      runtimeFavicon = document.createElement("link");
      runtimeFavicon.rel = "icon";
      runtimeFavicon.dataset.uredanRuntimeFavicon = "";
      document.head.append(runtimeFavicon);
    }
    runtimeFavicon.href = themeFavicons[faviconAppearance];
    runtimeFavicon.type = "image/svg+xml";
    runtimeFavicon.setAttribute("sizes", "any");
  })();`;
}
