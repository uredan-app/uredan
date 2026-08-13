"use client";

import {
  colorModes,
  getLogoPhase,
  Logo,
  logoPhases,
  millisecondsUntilNextLogoPhase,
  normalizeAppearancePreferences,
  resolveColorMode,
  resolveThemeLogoAppearance,
  updateThemeFavicon,
  visualThemes,
  type AppearancePreferences,
  type ColorMode,
  type LogoProps,
  type LogoPhase,
  type VisualTheme
} from "@uredan/brand";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger
} from "@uredan/ui";
import { MonitorIcon, MoonIcon, PaletteIcon, SunIcon } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore
} from "react";

import {
  WEBSITE_APPEARANCE_STORAGE_KEY,
  parseWebsiteAppearance,
  serializeWebsiteAppearance
} from "@/lib/website-appearance";

const LIGHT_THEME_COLOR = "#ffffff";
const DARK_THEME_COLOR = "#1c1917";

const colorModeLabels = {
  system: "System",
  light: "Light",
  dark: "Dark"
} as const satisfies Record<ColorMode, string>;

const visualThemeLabels = {
  neutral: "Neutral",
  ocean: "Ocean",
  violet: "Violet",
  aurora: "Aurora",
  ember: "Ember",
  time: "Time of day"
} as const satisfies Record<VisualTheme, string>;

type WebsiteThemeValue = {
  appearance: AppearancePreferences;
  phase: LogoPhase;
  updateAppearance: <Property extends keyof AppearancePreferences>(
    property: Property,
    value: AppearancePreferences[Property]
  ) => void;
  persistenceError: string | null;
  statusMessage: string;
};

const WebsiteThemeContext = createContext<WebsiteThemeValue | null>(null);
const appearanceListeners = new Set<() => void>();

function subscribeToAppearance(listener: () => void) {
  appearanceListeners.add(listener);
  return () => appearanceListeners.delete(listener);
}

function emitAppearanceChange() {
  appearanceListeners.forEach((listener) => listener());
}

function appearanceSnapshot() {
  if (typeof document === "undefined") return "system:neutral:day";
  const root = document.documentElement;
  return `${root.dataset.colorMode ?? "system"}:${root.dataset.visualTheme ?? "neutral"}:${root.dataset.logoPhase ?? "day"}`;
}

function serverAppearanceSnapshot() {
  return "system:neutral:day";
}

function currentDocumentAppearance(): AppearancePreferences {
  const root = document.documentElement;
  return normalizeAppearancePreferences({
    colorMode: root.dataset.colorMode,
    visualTheme: root.dataset.visualTheme
  });
}

function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

function localPhase(at = new Date()): LogoPhase {
  try {
    return getLogoPhase(at, browserTimeZone());
  } catch {
    return getLogoPhase(at, "UTC");
  }
}

function updateBrowserThemeColor(resolvedColorMode: "light" | "dark") {
  const themeColor = resolvedColorMode === "dark" ? DARK_THEME_COLOR : LIGHT_THEME_COLOR;
  document
    .querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')
    .forEach((meta) => meta.setAttribute("content", themeColor));
}

function applyWebsiteAppearance(appearance: AppearancePreferences, at = new Date()) {
  const root = document.documentElement;
  const systemPrefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const resolvedColorMode = resolveColorMode(appearance.colorMode, systemPrefersDark);
  const phase = localPhase(at);

  root.dataset.colorMode = appearance.colorMode;
  root.dataset.resolvedColorMode = resolvedColorMode;
  root.dataset.visualTheme = appearance.visualTheme;
  root.dataset.logoPhase = phase;
  root.classList.toggle("dark", resolvedColorMode === "dark");
  root.style.colorScheme = resolvedColorMode;
  updateThemeFavicon(document, appearance.visualTheme, phase);
  updateBrowserThemeColor(resolvedColorMode);
}

export function WebsiteThemeRuntime({ children }: { children: ReactNode }) {
  const snapshot = useSyncExternalStore(
    subscribeToAppearance,
    appearanceSnapshot,
    serverAppearanceSnapshot
  );
  const { appearance, phase } = useMemo(() => {
    const [colorMode, visualTheme, phaseCandidate] = snapshot.split(":");
    return {
      appearance: normalizeAppearancePreferences({ colorMode, visualTheme }),
      phase: logoPhases.includes(phaseCandidate as LogoPhase)
        ? (phaseCandidate as LogoPhase)
        : ("day" as const)
    };
  }, [snapshot]);
  const [persistenceError, setPersistenceError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState("");

  useEffect(() => {
    try {
      const storedAppearance = parseWebsiteAppearance(
        window.localStorage.getItem(WEBSITE_APPEARANCE_STORAGE_KEY)
      );
      applyWebsiteAppearance(storedAppearance);
      emitAppearanceChange();
    } catch {
      applyWebsiteAppearance(currentDocumentAppearance());
    }

    const colorScheme = window.matchMedia("(prefers-color-scheme: dark)");
    const refresh = () => {
      applyWebsiteAppearance(currentDocumentAppearance());
      emitAppearanceChange();
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== WEBSITE_APPEARANCE_STORAGE_KEY) return;
      const storedAppearance = parseWebsiteAppearance(event.newValue);
      applyWebsiteAppearance(storedAppearance);
      emitAppearanceChange();
      setPersistenceError(null);
      setStatusMessage("Appearance updated from another tab.");
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") refresh();
    };

    let phaseTimer: number | null = null;
    const schedulePhaseRefresh = () => {
      let phaseDelay = 60 * 60 * 1000;
      try {
        phaseDelay = millisecondsUntilNextLogoPhase(new Date(), browserTimeZone());
      } catch {
        phaseDelay = 60 * 60 * 1000;
      }
      phaseTimer = window.setTimeout(
        () => {
          refresh();
          schedulePhaseRefresh();
        },
        Math.min(phaseDelay + 100, 2_147_483_647)
      );
    };

    colorScheme.addEventListener("change", refresh);
    window.addEventListener("storage", handleStorage);
    document.addEventListener("visibilitychange", handleVisibility);
    schedulePhaseRefresh();
    refresh();

    return () => {
      if (phaseTimer !== null) window.clearTimeout(phaseTimer);
      colorScheme.removeEventListener("change", refresh);
      window.removeEventListener("storage", handleStorage);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  const updateAppearance = useCallback(
    <Property extends keyof AppearancePreferences>(
      property: Property,
      value: AppearancePreferences[Property]
    ) => {
      const nextAppearance = normalizeAppearancePreferences({
        ...currentDocumentAppearance(),
        [property]: value
      });
      applyWebsiteAppearance(nextAppearance);
      emitAppearanceChange();

      try {
        window.localStorage.setItem(
          WEBSITE_APPEARANCE_STORAGE_KEY,
          serializeWebsiteAppearance(nextAppearance)
        );
        setPersistenceError(null);
        setStatusMessage(
          property === "colorMode"
            ? `${colorModeLabels[nextAppearance.colorMode]} mode selected.`
            : `${visualThemeLabels[nextAppearance.visualTheme]} theme selected.`
        );
      } catch {
        setPersistenceError("Your choice is active for this visit but could not be saved.");
        setStatusMessage("");
      }
    },
    []
  );

  const value = useMemo(
    () => ({ appearance, phase, updateAppearance, persistenceError, statusMessage }),
    [appearance, persistenceError, phase, statusMessage, updateAppearance]
  );

  return <WebsiteThemeContext.Provider value={value}>{children}</WebsiteThemeContext.Provider>;
}

function useWebsiteTheme() {
  const context = useContext(WebsiteThemeContext);
  if (!context) throw new Error("Website appearance controls require WebsiteThemeRuntime.");
  return context;
}

export function WebsiteLogo(props: Omit<LogoProps, "appearance" | "at" | "timeZone">) {
  const { appearance, phase } = useWebsiteTheme();
  return <Logo {...props} appearance={resolveThemeLogoAppearance(appearance.visualTheme, phase)} />;
}

export function WebsiteAppearanceControl() {
  const { appearance, persistenceError, statusMessage, updateAppearance } = useWebsiteTheme();
  const ColorModeIcon =
    appearance.colorMode === "system"
      ? MonitorIcon
      : appearance.colorMode === "light"
        ? SunIcon
        : MoonIcon;

  return (
    <fieldset className="website-appearance">
      <legend>Appearance</legend>
      <p className="website-appearance__description" id="website-appearance-description">
        Saved on this device.
      </p>
      <div className="website-appearance__controls">
        <label>
          <span>Color mode</span>
          <Select
            aria-describedby="website-appearance-description"
            value={appearance.colorMode}
            onValueChange={(value) => updateAppearance("colorMode", value as ColorMode)}
          >
            <SelectTrigger aria-label="Color mode">
              <span className="website-appearance__select-value">
                <ColorModeIcon aria-hidden="true" /> {colorModeLabels[appearance.colorMode]}
              </span>
            </SelectTrigger>
            <SelectContent align="start">
              <SelectGroup>
                <SelectLabel>Color mode</SelectLabel>
                {colorModes.map((colorMode) => {
                  const Icon =
                    colorMode === "system"
                      ? MonitorIcon
                      : colorMode === "light"
                        ? SunIcon
                        : MoonIcon;
                  return (
                    <SelectItem key={colorMode} value={colorMode}>
                      <span className="website-appearance__select-value">
                        <Icon aria-hidden="true" /> {colorModeLabels[colorMode]}
                      </span>
                    </SelectItem>
                  );
                })}
              </SelectGroup>
            </SelectContent>
          </Select>
        </label>
        <label>
          <span>Theme</span>
          <Select
            aria-describedby="website-appearance-description"
            value={appearance.visualTheme}
            onValueChange={(value) => updateAppearance("visualTheme", value as VisualTheme)}
          >
            <SelectTrigger aria-label="Theme">
              <span className="website-appearance__select-value">
                <PaletteIcon aria-hidden="true" /> {visualThemeLabels[appearance.visualTheme]}
              </span>
            </SelectTrigger>
            <SelectContent align="start">
              <SelectGroup>
                <SelectLabel>Theme</SelectLabel>
                {visualThemes.map((visualTheme) => (
                  <SelectItem key={visualTheme} value={visualTheme}>
                    <span className="website-appearance__select-value">
                      <PaletteIcon aria-hidden="true" /> {visualThemeLabels[visualTheme]}
                    </span>
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </label>
      </div>
      {persistenceError ? (
        <p className="website-appearance__error" role="alert">
          {persistenceError}
        </p>
      ) : (
        <p
          className="website-appearance__status"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {statusMessage}
        </p>
      )}
    </fieldset>
  );
}
