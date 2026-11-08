"use client";

import { scheduleIdleReload } from "@/lib/idle-reload";
import { PREFERENCE_COOKIE_NAMES } from "@/lib/preference-cookies";
import {
  NAVIGATION_PROBE_MESSAGE,
  NAVIGATION_RECOVERED_MESSAGE,
  NAVIGATION_STATUS_MESSAGE
} from "@/lib/service-worker-build";
import {
  Logo,
  normalizeAppearancePreferences,
  resolveThemeLogoAppearance,
  type AppearancePreferences,
  type LogoAppearance
} from "@uredan/brand";
import { useEffect, useLayoutEffect } from "react";

import { useThemeRuntime } from "./theme-runtime";

/**
 * Shared behavior of the cached, data-free Planner and Tasks shells. The service
 * worker serves them for `/planner*` and `/tasks*` when the network fails or does
 * not answer in time, so they must restore appearance from live mirror cookies and
 * hand control back to the live page once the network recovers.
 */
const offlineShellAppearanceScript = `
(() => {
  const root = document.documentElement;
  root.dataset.uredanOfflineShell = "true";
  const cookieNames = ${JSON.stringify(PREFERENCE_COOKIE_NAMES)};
  const readCookie = (name) => {
    const prefix = name + "=";
    const entry = document.cookie
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(prefix));
    if (!entry) return "";
    try {
      return decodeURIComponent(entry.slice(prefix.length));
    } catch {
      return "";
    }
  };

  const readAndMigrateCookie = (names, valid) => {
    const canonical = readCookie(names.canonical);
    const transitional = readCookie(names.transitional);
    const candidate = canonical || transitional;
    if (transitional) {
      const secure = location.protocol === "https:" ? "; Secure" : "";
      if (!canonical && valid(candidate)) {
        document.cookie = names.canonical + "=" + encodeURIComponent(candidate) +
          "; Path=/; Max-Age=31536000; SameSite=Lax" + secure;
      }
      document.cookie = names.transitional + "=; Path=/; Max-Age=0; SameSite=Lax" + secure;
    }
    return candidate;
  };

  const colorModeCandidate = readAndMigrateCookie(
    cookieNames.colorMode,
    (value) => ["system", "light", "dark"].includes(value)
  );
  const colorMode = ["system", "light", "dark"].includes(colorModeCandidate)
    ? colorModeCandidate
    : "system";
  const visualThemeCandidate = readAndMigrateCookie(
    cookieNames.visualTheme,
    (value) => ["neutral", "ocean", "violet", "aurora", "ember", "time"].includes(value)
  );
  const visualTheme = ["neutral", "ocean", "violet", "aurora", "ember", "time"].includes(
    visualThemeCandidate
  )
    ? visualThemeCandidate
    : "neutral";
  const timeZoneCandidate = readAndMigrateCookie(cookieNames.timezone, (value) => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: value }).format();
      return true;
    } catch {
      return false;
    }
  }) || "UTC";
  let timeZone = "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timeZoneCandidate }).format();
    timeZone = timeZoneCandidate;
  } catch {}

  const resolvedColorMode =
    colorMode === "system"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : colorMode;
  let hour = 0;
  try {
    const hourPart = new Intl.DateTimeFormat("en-US", {
      hour: "2-digit",
      hourCycle: "h23",
      timeZone
    })
      .formatToParts(new Date())
      .find((part) => part.type === "hour");
    hour = Number.parseInt(hourPart ? hourPart.value : "0", 10);
  } catch {}
  const phase =
    hour >= 5 && hour < 9
      ? "dawn"
      : hour >= 9 && hour < 17
        ? "day"
        : hour >= 17 && hour < 21
          ? "sunset"
          : "night";

  root.dataset.colorMode = colorMode;
  root.dataset.resolvedColorMode = resolvedColorMode;
  root.dataset.visualTheme = visualTheme;
  root.dataset.logoPhase = phase;
  root.classList.toggle("dark", resolvedColorMode === "dark");
  root.style.colorScheme = resolvedColorMode;
  const browserThemeColor = resolvedColorMode === "dark" ? "#1c1917" : "#fafaf9";
  document
    .querySelectorAll('meta[name="theme-color"]')
    .forEach((meta) => meta.setAttribute("content", browserThemeColor));
})();
`;

export function OfflineShellAppearanceScript() {
  return <script dangerouslySetInnerHTML={{ __html: offlineShellAppearanceScript }} />;
}

function readMirrorCookie(name: string): string | undefined {
  const prefix = `${name}=`;
  const entry = document.cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  if (!entry) return undefined;
  try {
    return decodeURIComponent(entry.slice(prefix.length));
  } catch {
    return undefined;
  }
}

function readPreferenceMirrorCookie(kind: keyof typeof PREFERENCE_COOKIE_NAMES) {
  const names = PREFERENCE_COOKIE_NAMES[kind];
  return readMirrorCookie(names.canonical) ?? readMirrorCookie(names.transitional);
}

function safeMirrorTimeZone(value: string | undefined): string {
  const candidate = value ?? "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate }).format();
    return candidate;
  } catch {
    return "UTC";
  }
}

function readOfflineAppearanceMirror(): {
  appearance: AppearancePreferences;
  timeZone: string;
} {
  return {
    appearance: normalizeAppearancePreferences({
      colorMode: readPreferenceMirrorCookie("colorMode"),
      visualTheme: readPreferenceMirrorCookie("visualTheme")
    }),
    timeZone: safeMirrorTimeZone(readPreferenceMirrorCookie("timezone"))
  };
}

/** Applies the live appearance mirrors and returns the matching logo appearance. */
export function useOfflineShellAppearance(): LogoAppearance {
  const { appearance, phase, previewAppearance } = useThemeRuntime();

  useLayoutEffect(() => {
    const mirror = readOfflineAppearanceMirror();
    previewAppearance(mirror.appearance, mirror.timeZone);
  }, [previewAppearance]);

  return resolveThemeLogoAppearance(appearance.visualTheme, phase);
}

export function OfflineShellStatus({
  title,
  description,
  logoAppearance,
  retryHref
}: {
  title: string;
  description: string;
  logoAppearance: LogoAppearance;
  retryHref: string;
}) {
  return (
    <main
      className="uredan-app-canvas grid min-h-dvh place-items-center pb-[max(2rem,env(safe-area-inset-bottom))] pl-[max(1.25rem,env(safe-area-inset-left))] pr-[max(1.25rem,env(safe-area-inset-right))] pt-[max(2rem,env(safe-area-inset-top))] text-foreground"
      data-uredan-theme-scope
    >
      <section className="w-full max-w-sm rounded-xl border border-border bg-card/95 p-8 text-card-foreground backdrop-blur-sm">
        <Logo appearance={logoAppearance} size={40} title="Uredan" variant="mark" />
        <h1 className="mt-6 text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">{description}</p>
        <a
          className="uredan-focus-ring mt-6 inline-flex min-h-11 items-center justify-center rounded-lg bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground outline-none"
          href={retryHref}
        >
          Try again
        </a>
      </section>
    </main>
  );
}

const RECOVERY_RELOAD_KEY_PREFIX = "uredan:offline-shell-recovery:";
const RECOVERY_RELOAD_MIN_INTERVAL_MS = 2 * 60_000;

function claimRecoveryReload(path: string): boolean {
  try {
    const key = `${RECOVERY_RELOAD_KEY_PREFIX}${path}`;
    const previous = Number(window.sessionStorage.getItem(key) ?? "0");
    if (Number.isFinite(previous) && Date.now() - previous < RECOVERY_RELOAD_MIN_INTERVAL_MS) {
      return false;
    }
    window.sessionStorage.setItem(key, String(Date.now()));
  } catch {
    // Without session storage, still allow one reload for this page.
  }
  return true;
}

/**
 * Delays between background checks of the live page while a shell is open and the
 * browser reports online. Bounded: after the last one, a reload or `online` event
 * is the way back.
 */
export const OFFLINE_SHELL_PROBE_DELAYS_MS = [
  15_000, 30_000, 60_000, 120_000, 300_000, 300_000, 300_000, 300_000
] as const;

/**
 * The worker answers a stalled Planner or Tasks navigation with this shell. When
 * the late network response arrives, it tells the shell, which returns to the live
 * page once the user is idle. A late failure sends nothing, so while the browser
 * reports online the shell also asks the worker to retry the page on a bounded
 * schedule; a live answer sends the same message. A shell opened while truly
 * offline waits for the `online` listeners instead.
 */
export function useOfflineShellRecovery(): void {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const container = navigator.serviceWorker;
    const path = window.location.pathname;
    let scheduled = false;
    let probeAttempt = 0;
    let probeTimer: number | null = null;
    const stopProbing = () => {
      if (probeTimer !== null) window.clearTimeout(probeTimer);
      probeTimer = null;
    };
    const scheduleProbe = () => {
      stopProbing();
      const delay = OFFLINE_SHELL_PROBE_DELAYS_MS[probeAttempt];
      // Offline, the `online` listeners return to the live page instead.
      if (scheduled || delay === undefined || !navigator.onLine) return;
      probeTimer = window.setTimeout(() => {
        probeTimer = null;
        probeAttempt += 1;
        container.controller?.postMessage({ type: NAVIGATION_PROBE_MESSAGE, path });
        scheduleProbe();
      }, delay);
    };
    const handleMessage = (event: MessageEvent) => {
      const data: unknown = event.data;
      if (
        scheduled ||
        typeof data !== "object" ||
        data === null ||
        (data as { type?: unknown }).type !== NAVIGATION_RECOVERED_MESSAGE ||
        (data as { path?: unknown }).path !== path
      ) {
        return;
      }
      if (!claimRecoveryReload(path)) return;
      scheduled = true;
      stopProbing();
      scheduleIdleReload();
    };
    container.addEventListener("message", handleMessage);
    // The late response may arrive before this listener exists, so ask the worker.
    container.controller?.postMessage({ type: NAVIGATION_STATUS_MESSAGE, path });
    scheduleProbe();
    return () => {
      stopProbing();
      container.removeEventListener("message", handleMessage);
    };
  }, []);
}
