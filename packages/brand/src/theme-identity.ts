import { brandTokens } from "./tokens";
import type { LogoPhase } from "./phase";
import type { VisualTheme } from "./theme";

export const themeLogoAppearances = ["ocean", "violet", "aurora", "ember"] as const;

export type ThemeLogoAppearance = (typeof themeLogoAppearances)[number];
export type GradientLogoAppearance = LogoPhase | ThemeLogoAppearance;

const faviconCache = new Map<string, string>();

export function resolveThemeLogoAppearance(
  visualTheme: VisualTheme,
  phase: LogoPhase
): GradientLogoAppearance {
  return visualTheme === "neutral" || visualTheme === "time" ? phase : visualTheme;
}

export function getLogoGradientStops(appearance: GradientLogoAppearance) {
  return appearance in brandTokens.themeGradient
    ? brandTokens.themeGradient[appearance as ThemeLogoAppearance]
    : brandTokens.gradient[appearance as LogoPhase];
}

export function getThemeFaviconDataUrl(visualTheme: VisualTheme, phase: LogoPhase): string {
  const appearance = resolveThemeLogoAppearance(visualTheme, phase);
  const cached = faviconCache.get(appearance);
  if (cached) return cached;

  const stops = getLogoGradientStops(appearance)
    .map((stop) => `<stop offset="${stop.offset}" stop-color="${stop.color}"/>`)
    .join("");
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" data-uredan-gradient="${appearance}">` +
    `<defs><linearGradient id="g" x1="8" y1="56" x2="56" y2="8" gradientUnits="userSpaceOnUse">${stops}</linearGradient>` +
    `<filter id="s" x="0" y="0" width="64" height="64" color-interpolation-filters="sRGB">` +
    `<feDropShadow dx="0" dy="0.5" flood-color="#0c0a09" flood-opacity="0.18" stdDeviation="0.5"/>` +
    `</filter></defs><circle cx="32" cy="32" r="30" fill="url(#g)" filter="url(#s)"/></svg>`;

  const favicon = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  faviconCache.set(appearance, favicon);
  return favicon;
}

export function updateThemeFavicon(
  document: Document,
  visualTheme: VisualTheme,
  phase: LogoPhase
): void {
  let link = document.querySelector<HTMLLinkElement>("link[data-uredan-runtime-favicon]");
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    link.dataset.uredanRuntimeFavicon = "";
    document.head.append(link);
  }
  link.href = getThemeFaviconDataUrl(visualTheme, phase);
  link.type = "image/svg+xml";
  link.setAttribute("sizes", "any");
}
