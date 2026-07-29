import "@fontsource-variable/figtree";
import "./globals.css";

import {
  getLogoPhase,
  normalizeAppearancePreferences,
  type AppearancePreferences
} from "@uredan/brand";
import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import type { ReactNode } from "react";

import { AppNotificationToaster } from "@/components/app-notification-toaster";
import { PwaRegistration } from "@/components/pwa-registration";
import { ThemeRuntime } from "@/components/theme-runtime";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"),
  title: {
    default: "Uredan",
    template: "%s · Uredan"
  },
  description: "A calm daily planner for deciding what matters now.",
  applicationName: "Uredan",
  manifest: "/manifest.webmanifest",
  icons: {
    apple: [
      {
        url: "/icons/apple-touch-icon.png",
        sizes: "180x180",
        type: "image/png"
      }
    ]
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Uredan"
  },
  robots: {
    index: false,
    follow: false
  }
};

function decodedCookie(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

function safeTimeZone(value: string | undefined): string {
  const candidate = decodedCookie(value) ?? "UTC";
  try {
    new Intl.DateTimeFormat("en", { timeZone: candidate }).format();
    return candidate;
  } catch {
    return "UTC";
  }
}

async function renderPreferences(): Promise<{
  appearance: AppearancePreferences;
  timeZone: string;
}> {
  const cookieStore = await cookies();
  return {
    appearance: normalizeAppearancePreferences({
      colorMode: decodedCookie(
        cookieStore.get("uredan_color_mode")?.value ?? cookieStore.get("nunc_color_mode")?.value
      ),
      visualTheme: decodedCookie(
        cookieStore.get("uredan_visual_theme")?.value ?? cookieStore.get("nunc_visual_theme")?.value
      )
    }),
    timeZone: safeTimeZone(
      cookieStore.get("uredan_timezone")?.value ?? cookieStore.get("nunc_timezone")?.value
    )
  };
}

export async function generateViewport(): Promise<Viewport> {
  const { appearance } = await renderPreferences();
  const themeColor =
    appearance.colorMode === "light"
      ? "#fafaf9"
      : appearance.colorMode === "dark"
        ? "#1c1917"
        : [
            { media: "(prefers-color-scheme: light)", color: "#fafaf9" },
            { media: "(prefers-color-scheme: dark)", color: "#1c1917" }
          ];

  return {
    colorScheme: appearance.colorMode === "system" ? "light dark" : appearance.colorMode,
    themeColor,
    width: "device-width",
    initialScale: 1,
    viewportFit: "cover"
  };
}

export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  const { appearance, timeZone } = await renderPreferences();
  const phase = getLogoPhase(new Date(), timeZone);

  return (
    <html
      lang="en"
      className={`font-sans${appearance.colorMode === "dark" ? " dark" : ""}`}
      data-color-mode={appearance.colorMode}
      data-resolved-color-mode={
        appearance.colorMode === "system" ? undefined : appearance.colorMode
      }
      data-visual-theme={appearance.visualTheme}
      data-logo-phase={phase}
      suppressHydrationWarning
    >
      <body className="bg-background text-foreground antialiased">
        <ThemeRuntime
          initialAppearance={appearance}
          initialPhase={phase}
          initialTimeZone={timeZone}
        >
          <PwaRegistration />
          {children}
          <AppNotificationToaster />
        </ThemeRuntime>
      </body>
    </html>
  );
}
