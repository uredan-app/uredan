import type { Metadata, Viewport } from "next";
import { cacheLife } from "next/cache";
import Link from "next/link";
import Script from "next/script";
import type { ReactNode } from "react";

import "@fontsource-variable/figtree";
import "@uredan/brand/tokens.css";
import "@uredan/ui/styles.css";
import "./globals.css";

import { AlphaIdentity, AlphaNoticeBootScript, DismissibleAlphaBanner } from "@uredan/ui";
import { RenderOnOrigin } from "@uredan/ui/components/render-on-origin";

import {
  WebsiteAppearanceControl,
  WebsiteLogo,
  WebsiteThemeRuntime
} from "@/components/website-theme";
import { getWebsiteAppearanceBootScript } from "@/lib/website-appearance";
import { getAppUrl, getSiteUrl } from "@/lib/site-url";

const siteUrl = new URL(getSiteUrl());
const description =
  "A calm daily planner for choosing what belongs today and keeping everything else close.";

export const metadata: Metadata = {
  metadataBase: siteUrl,
  title: {
    default: "Uredan — Plan today, calmly",
    template: "%s · Uredan"
  },
  description,
  applicationName: "Uredan",
  authors: [{ name: "Uredan" }],
  category: "productivity",
  keywords: [
    "daily planner",
    "day planner",
    "todo list",
    "task planner",
    "weekly planning",
    "braindump"
  ],
  alternates: {
    canonical: "/"
  },
  openGraph: {
    type: "website",
    locale: "en_US",
    siteName: "Uredan",
    title: "Uredan — Plan today, calmly",
    description,
    url: "/"
  },
  twitter: {
    card: "summary_large_image",
    title: "Uredan — Plan today, calmly",
    description
  }
};

export const viewport: Viewport = {
  colorScheme: "light dark",
  themeColor: "#ffffff",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover"
};

async function getCopyrightYear(): Promise<number> {
  "use cache";
  cacheLife("days");
  return new Date().getUTCFullYear();
}

export function WebsiteFooter({
  appUrl,
  copyrightYear
}: {
  appUrl: string;
  copyrightYear: number;
}) {
  return (
    <footer className="site-footer">
      <div className="site-shell site-footer__grid">
        <div className="site-footer__brand">
          <Link aria-label="Uredan home" className="brand-link" href="/">
            <WebsiteLogo title="Uredan" variant="lockup" size={28} />
          </Link>
          <p>Make space for what matters now.</p>
        </div>

        <nav aria-label="Product links" className="footer-links">
          <p>Product</p>
          <Link href="/#how-it-works">How it works</Link>
          <Link href="/#features">Features</Link>
          <Link href="/ai">AI access</Link>
          <Link href="/compare">Compare planners</Link>
          <a href={appUrl}>Open Uredan</a>
        </nav>

        <nav aria-label="Help and legal links" className="footer-links">
          <p>Help &amp; legal</p>
          <Link href="/support">Support</Link>
          <Link href="/terms">Terms</Link>
          <Link href="/privacy">Privacy</Link>
        </nav>

        <WebsiteAppearanceControl />
      </div>

      <div className="site-shell site-footer__bottom">
        <p>© {copyrightYear} Uredan. All rights reserved.</p>
        <p>Designed for a calmer day.</p>
      </div>
    </footer>
  );
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const appUrl = getAppUrl();
  const copyrightYear = await getCopyrightYear();

  return (
    <html
      lang="en"
      data-scroll-behavior="smooth"
      data-color-mode="system"
      data-logo-phase="day"
      data-visual-theme="neutral"
      suppressHydrationWarning
    >
      <head>
        <AlphaNoticeBootScript />
        <script
          id="uredan-website-appearance"
          dangerouslySetInnerHTML={{ __html: getWebsiteAppearanceBootScript() }}
        />
      </head>
      <body className="website-theme-canvas" data-uredan-theme-scope>
        <WebsiteThemeRuntime>
          <a className="skip-link" href="#main-content">
            Skip to content
          </a>

          <header className="site-header">
            <DismissibleAlphaBanner
              className="border-t-0"
              focusTargetId="alpha-notice-focus-target"
            />
            <div className="site-shell site-header__inner">
              <div className="brand-identity">
                <AlphaIdentity>
                  <Link
                    id="alpha-notice-focus-target"
                    aria-label="Uredan home"
                    className="brand-link"
                    href="/"
                  >
                    <WebsiteLogo title="Uredan" variant="lockup" size={30} />
                  </Link>
                </AlphaIdentity>
              </div>

              <nav aria-label="Primary navigation" className="site-nav">
                <Link href="/#how-it-works">How it works</Link>
                <Link href="/#features">Features</Link>
                <Link href="/ai">AI access</Link>
                <Link href="/compare">Compare</Link>
                <Link href="/#faq">FAQ</Link>
              </nav>

              <div className="header-actions">
                <a className="text-link header-sign-in" href={appUrl}>
                  Sign in
                </a>
                <a className="button button--primary button--small" href={appUrl}>
                  Start free
                </a>
              </div>
            </div>
          </header>

          {children}

          <WebsiteFooter appUrl={appUrl} copyrightYear={copyrightYear} />
        </WebsiteThemeRuntime>
        <RenderOnOrigin origin={siteUrl.origin}>
          <Script
            src="https://uier.io/toolbar.js"
            data-uier-project="NeT04bGmMYI3zzkaEG5_L"
            strategy="afterInteractive"
          />
        </RenderOnOrigin>
      </body>
    </html>
  );
}
