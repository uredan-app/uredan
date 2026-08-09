"use client";

import {
  getLogoPhase,
  millisecondsUntilNextLogoPhase,
  normalizeAppearancePreferences,
  resolveColorMode,
  updateThemeFavicon,
  type AppearancePreferences,
  type LogoPhase
} from "@uredan/brand";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from "react";

const LIGHT_THEME_COLOR = "#fafaf9";
const DARK_THEME_COLOR = "#1c1917";
const COOKIE_MAX_AGE = 365 * 24 * 60 * 60;

type ThemeRuntimeValue = {
  appearance: AppearancePreferences;
  phase: LogoPhase;
  timeZone: string;
  previewAppearance: (appearance: AppearancePreferences, timeZone?: string) => void;
  commitAppearance: (appearance: AppearancePreferences, timeZone?: string) => void;
};

const ThemeRuntimeContext = createContext<ThemeRuntimeValue | null>(null);

function safeThemePhase(timeZone: string, at = new Date()) {
  try {
    return getLogoPhase(at, timeZone);
  } catch {
    return getLogoPhase(at, "UTC");
  }
}

function writeMirrorCookie(name: string, value: string) {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${COOKIE_MAX_AGE}; SameSite=Lax${secure}`;
}

function applyDocumentAppearance(
  appearance: AppearancePreferences,
  timeZone: string,
  at = new Date()
): LogoPhase {
  const root = document.documentElement;
  const systemPrefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const resolvedMode = resolveColorMode(appearance.colorMode, systemPrefersDark);
  const phase = safeThemePhase(timeZone, at);

  root.dataset.colorMode = appearance.colorMode;
  root.dataset.resolvedColorMode = resolvedMode;
  root.dataset.visualTheme = appearance.visualTheme;
  root.dataset.logoPhase = phase;
  root.classList.toggle("dark", resolvedMode === "dark");
  root.style.colorScheme = resolvedMode;

  updateThemeFavicon(document, appearance.visualTheme, phase);

  const browserThemeColor = resolvedMode === "dark" ? DARK_THEME_COLOR : LIGHT_THEME_COLOR;
  document
    .querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')
    .forEach((meta) => meta.setAttribute("content", browserThemeColor));

  return phase;
}

export function ThemeRuntime({
  children,
  initialAppearance,
  initialPhase,
  initialTimeZone
}: {
  children: ReactNode;
  initialAppearance: AppearancePreferences;
  initialPhase: LogoPhase;
  initialTimeZone: string;
}) {
  const normalizedInitialAppearance = normalizeAppearancePreferences(initialAppearance);
  const [appearance, setAppearance] = useState(normalizedInitialAppearance);
  const [phase, setPhase] = useState<LogoPhase>(initialPhase);
  const [timeZone, setTimeZone] = useState(initialTimeZone);
  const appearanceRef = useRef(normalizedInitialAppearance);
  const timeZoneRef = useRef(initialTimeZone);
  const phaseTimerRef = useRef<number | null>(null);

  const schedulePhaseRefresh = useCallback(() => {
    function schedule() {
      if (phaseTimerRef.current !== null) {
        window.clearTimeout(phaseTimerRef.current);
      }

      let delay = 60 * 60 * 1000;
      try {
        delay = millisecondsUntilNextLogoPhase(new Date(), timeZoneRef.current);
      } catch {
        delay = 60 * 60 * 1000;
      }

      phaseTimerRef.current = window.setTimeout(
        () => {
          setPhase(applyDocumentAppearance(appearanceRef.current, timeZoneRef.current));
          schedule();
        },
        Math.min(delay + 100, 2_147_483_647)
      );
    }

    schedule();
  }, []);

  const updateAppearance = useCallback(
    (nextAppearance: AppearancePreferences, nextTimeZone?: string, persist = false) => {
      const normalized = normalizeAppearancePreferences(nextAppearance);
      const resolvedTimeZone = nextTimeZone ?? timeZoneRef.current;
      const appearanceChanged =
        appearanceRef.current.colorMode !== normalized.colorMode ||
        appearanceRef.current.visualTheme !== normalized.visualTheme;
      const timeZoneChanged = timeZoneRef.current !== resolvedTimeZone;

      appearanceRef.current = normalized;
      timeZoneRef.current = resolvedTimeZone;
      if (appearanceChanged) setAppearance(normalized);
      if (timeZoneChanged) setTimeZone(resolvedTimeZone);
      setPhase(applyDocumentAppearance(normalized, resolvedTimeZone));
      schedulePhaseRefresh();

      if (persist) {
        writeMirrorCookie("uredan_color_mode", normalized.colorMode);
        writeMirrorCookie("uredan_visual_theme", normalized.visualTheme);
        writeMirrorCookie("uredan_timezone", resolvedTimeZone);
      }
    },
    [schedulePhaseRefresh]
  );

  const previewAppearance = useCallback(
    (nextAppearance: AppearancePreferences, nextTimeZone?: string) => {
      updateAppearance(nextAppearance, nextTimeZone, false);
    },
    [updateAppearance]
  );

  const commitAppearance = useCallback(
    (nextAppearance: AppearancePreferences, nextTimeZone?: string) => {
      updateAppearance(nextAppearance, nextTimeZone, true);
    },
    [updateAppearance]
  );

  useLayoutEffect(() => {
    const colorScheme = window.matchMedia("(prefers-color-scheme: dark)");
    const refresh = () => {
      setPhase(applyDocumentAppearance(appearanceRef.current, timeZoneRef.current));
      schedulePhaseRefresh();
    };
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };

    refresh();
    colorScheme.addEventListener("change", refresh);
    document.addEventListener("visibilitychange", refreshWhenVisible);

    return () => {
      colorScheme.removeEventListener("change", refresh);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      if (phaseTimerRef.current !== null) {
        window.clearTimeout(phaseTimerRef.current);
      }
    };
  }, [schedulePhaseRefresh]);

  const value = useMemo<ThemeRuntimeValue>(
    () => ({
      appearance,
      phase,
      timeZone,
      previewAppearance,
      commitAppearance
    }),
    [appearance, commitAppearance, phase, previewAppearance, timeZone]
  );

  return <ThemeRuntimeContext.Provider value={value}>{children}</ThemeRuntimeContext.Provider>;
}

export function ThemePreferenceSync({
  appearance,
  timeZone,
  skipWhenOfflineShell = false
}: {
  appearance: AppearancePreferences;
  timeZone: string;
  skipWhenOfflineShell?: boolean;
}) {
  const { commitAppearance } = useThemeRuntime();
  const { colorMode, visualTheme } = appearance;
  const syncKey = `${colorMode}:${visualTheme}:${timeZone}`;
  const lastSyncKeyRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (skipWhenOfflineShell && document.documentElement.dataset.uredanOfflineShell === "true") {
      return;
    }
    if (lastSyncKeyRef.current === syncKey) return;
    lastSyncKeyRef.current = syncKey;
    commitAppearance({ colorMode, visualTheme }, timeZone);
  }, [colorMode, commitAppearance, skipWhenOfflineShell, syncKey, timeZone, visualTheme]);

  return null;
}

export function useThemeRuntime(): ThemeRuntimeValue {
  const runtime = useContext(ThemeRuntimeContext);
  if (!runtime) {
    throw new Error("useThemeRuntime must be used within ThemeRuntime.");
  }
  return runtime;
}
