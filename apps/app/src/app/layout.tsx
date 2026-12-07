import "@fontsource-variable/figtree";
import "./globals.css";

import { normalizeAppearancePreferences, type AppearancePreferences } from "@uredan/brand";
import favicon from "@uredan/brand/assets/favicon.svg";
import { AlphaNoticeBootScript } from "@uredan/ui";
import { RenderOnOrigin } from "@uredan/ui/components/render-on-origin";
import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import Script from "next/script";
import { Suspense, type ReactNode } from "react";

import { AppNotificationToaster } from "@/components/app-notification-toaster";
import { AppScrollbarActivity } from "@/components/app-scrollbar-activity";
import { AuthenticatedProductShell } from "@/components/authenticated-product-shell";
import { PwaRegistration } from "@/components/pwa-registration";
import { ThemePreferenceSync, ThemeRuntime } from "@/components/theme-runtime";
import { readPreferenceCookieStore } from "@/lib/preference-cookies";

const DEFAULT_APPEARANCE = normalizeAppearancePreferences({});
const DEFAULT_PHASE = "day" as const;

const appUrl = new URL(process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000");

export const metadata: Metadata = {
  metadataBase: appUrl,
  title: {
    default: "Uredan",
    template: "%s · Uredan"
  },
  description: "A calm daily planner for deciding what matters now.",
  applicationName: "Uredan",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      {
        url: favicon.src,
        sizes: "any",
        type: "image/svg+xml"
      }
    ],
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
    statusBarStyle: "black-translucent",
    title: "Uredan"
  },
  robots: {
    index: false,
    follow: false
  }
};

function safeTimeZone(value: string | undefined): string {
  const candidate = value ?? "UTC";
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
  const getCookie = (name: string) => cookieStore.get(name);
  return {
    appearance: normalizeAppearancePreferences({
      colorMode: readPreferenceCookieStore(getCookie, "colorMode"),
      visualTheme: readPreferenceCookieStore(getCookie, "visualTheme")
    }),
    timeZone: safeTimeZone(readPreferenceCookieStore(getCookie, "timezone"))
  };
}

export const viewport: Viewport = {
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fafaf9" },
    { media: "(prefers-color-scheme: dark)", color: "#1c1917" }
  ],
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover"
};

async function PersonalizedThemeSync() {
  const { appearance, timeZone } = await renderPreferences();
  return <ThemePreferenceSync appearance={appearance} timeZone={timeZone} skipWhenOfflineShell />;
}

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  const appearance = DEFAULT_APPEARANCE;

  return (
    <html
      lang="en"
      className="font-sans"
      data-color-mode={appearance.colorMode}
      data-resolved-color-mode={undefined}
      data-visual-theme={appearance.visualTheme}
      data-logo-phase={DEFAULT_PHASE}
      suppressHydrationWarning
    >
      <head>
        <AlphaNoticeBootScript />
      </head>
      <body className="bg-background text-foreground antialiased">
        <ThemeRuntime
          initialAppearance={appearance}
          initialPhase={DEFAULT_PHASE}
          initialTimeZone="UTC"
        >
          <AppScrollbarActivity />
          <Suspense fallback={null}>
            <PersonalizedThemeSync />
          </Suspense>
          <PwaRegistration />
          <AuthenticatedProductShell>{children}</AuthenticatedProductShell>
          <AppNotificationToaster audible />
        </ThemeRuntime>
        <RenderOnOrigin origin={appUrl.origin}>
          <Script
            src="https://uier.io/toolbar.js"
            data-uier-project="8WJzlra5SC8zR3J_vliGb"
            strategy="afterInteractive"
          />
        </RenderOnOrigin>
      </body>
    </html>
  );
}
