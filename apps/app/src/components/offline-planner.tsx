"use client";

import { dateInTimeZone } from "@/lib/zoned-date";
import {
  loadLatestPlannerReplicaBootstrap,
  type PlannerReplicaBootstrapSnapshot
} from "@/lib/planner-replica";
import { PREFERENCE_COOKIE_NAMES } from "@/lib/preference-cookies";
import {
  Logo,
  normalizeAppearancePreferences,
  resolveThemeLogoAppearance,
  type AppearancePreferences,
  type LogoAppearance
} from "@uredan/brand";
import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";

import { PlannerClient } from "./planner-client";
import { PlannerLoadingSkeleton } from "./planner-loading-skeleton";
import { useThemeRuntime } from "./theme-runtime";

type OfflinePlannerState =
  | { phase: "loading" }
  | { phase: "unavailable" }
  | { phase: "ready"; snapshot: PlannerReplicaBootstrapSnapshot };

const offlinePlannerAppearanceScript = `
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

function requestedStartDate(today: string): string {
  const candidate = new URLSearchParams(window.location.search).get("start");
  if (!candidate || !/^\d{4}-\d{2}-\d{2}$/.test(candidate)) return today;
  const parsed = new Date(`${candidate}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === candidate
    ? candidate
    : today;
}

function OfflinePlannerStatus({
  title,
  description,
  logoAppearance
}: {
  title: string;
  description: string;
  logoAppearance: LogoAppearance;
}) {
  return (
    <>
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
            href="/planner"
          >
            Try again
          </a>
        </section>
      </main>
    </>
  );
}

export function OfflinePlanner() {
  const [state, setState] = useState<OfflinePlannerState>({ phase: "loading" });
  const { appearance, phase, previewAppearance } = useThemeRuntime();
  const logoAppearance = resolveThemeLogoAppearance(appearance.visualTheme, phase);

  useLayoutEffect(() => {
    const mirror = readOfflineAppearanceMirror();
    previewAppearance(mirror.appearance, mirror.timeZone);
  }, [previewAppearance]);

  useEffect(() => {
    let cancelled = false;
    void loadLatestPlannerReplicaBootstrap()
      .then((snapshot) => {
        if (!cancelled) {
          setState(snapshot ? { phase: "ready", snapshot } : { phase: "unavailable" });
        }
      })
      .catch(() => {
        if (!cancelled) setState({ phase: "unavailable" });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  let content: ReactNode;
  if (state.phase === "loading") {
    content = <PlannerLoadingSkeleton />;
  } else if (state.phase === "unavailable") {
    content = (
      <OfflinePlannerStatus
        title="Your saved planner isn’t available."
        description="Connect once and open the planner before using Uredan offline on this device."
        logoAppearance={logoAppearance}
      />
    );
  } else {
    const { bootstrap, entitlement, ownerId } = state.snapshot;
    const today = dateInTimeZone(new Date(), bootstrap.user.timeZone);
    const startDate = requestedStartDate(today);
    content = (
      <PlannerClient
        key={`${ownerId}:${bootstrap.user.timeZone}:${today}:offline`}
        initialTasks={[]}
        initialStartDate={startDate}
        initialToday={today}
        initialSelectedDate={startDate}
        offlineAccessEndsAt={bootstrap.offlineAccessEndsAt}
        mode={bootstrap.mode}
        offlineEnabled
        offlineRestore
        billingMode={bootstrap.billingMode}
        entitlement={entitlement}
        user={bootstrap.user}
      />
    );
  }
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: offlinePlannerAppearanceScript }} />
      {content}
    </>
  );
}
