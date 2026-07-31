import { Logo } from "@uredan/brand";
import type { Metadata } from "next";

import { PREFERENCE_COOKIE_NAMES } from "@/lib/preference-cookies";

export const metadata: Metadata = {
  title: "Offline"
};
export const dynamic = "force-static";

const offlineColorModeScript = `
(() => {
  let mode = "system";
  try {
    const names = ${JSON.stringify(PREFERENCE_COOKIE_NAMES.colorMode)};
    const readCookie = (name) => {
      const prefix = name + "=";
      const entry = document.cookie
        .split(";")
        .map((value) => value.trim())
        .find((candidate) => candidate.startsWith(prefix));
      return entry ? decodeURIComponent(entry.slice(prefix.length)) : "";
    };
    const canonical = readCookie(names.canonical);
    const transitional = readCookie(names.transitional);
    const candidate = canonical || transitional;
    if (candidate === "light" || candidate === "dark") mode = candidate;
    if (transitional) {
      const secure = location.protocol === "https:" ? "; Secure" : "";
      if (!canonical && (candidate === "system" || candidate === "light" || candidate === "dark")) {
        document.cookie = names.canonical + "=" + encodeURIComponent(candidate) +
          "; Path=/; Max-Age=31536000; SameSite=Lax" + secure;
      }
      document.cookie = names.transitional + "=; Path=/; Max-Age=0; SameSite=Lax" + secure;
    }
  } catch {}
  document.documentElement.dataset.offlineColorMode = mode;
})();
`;

export default function OfflinePage() {
  return (
    <main
      style={{
        alignItems: "center",
        background: "var(--offline-canvas)",
        color: "var(--offline-foreground)",
        display: "grid",
        fontFamily: "Figtree, ui-sans-serif, system-ui, sans-serif",
        minHeight: "100dvh",
        padding:
          "max(2rem, env(safe-area-inset-top)) max(1.25rem, env(safe-area-inset-right)) max(2rem, env(safe-area-inset-bottom)) max(1.25rem, env(safe-area-inset-left))"
      }}
    >
      <script dangerouslySetInnerHTML={{ __html: offlineColorModeScript }} />
      <style>{`
        :root {
          color-scheme: light dark;
          --offline-canvas: #fafaf9;
          --offline-card: #ffffff;
          --offline-foreground: #1c1917;
          --offline-muted: #78716c;
          --offline-border: #e7e5e4;
          --offline-button: #1c1917;
          --offline-button-text: #ffffff;
        }
        /* The live cookie must override a cached ThemeRuntime inline color-scheme. */
        html:root[data-offline-color-mode="system"] {
          color-scheme: light !important;
        }
        @media (prefers-color-scheme: dark) {
          :root {
            --offline-canvas: #1c1917;
            --offline-card: #292524;
            --offline-foreground: #fafaf9;
            --offline-muted: #a8a29e;
            --offline-border: #44403c;
            --offline-button: #f5f5f4;
            --offline-button-text: #1c1917;
          }
          html:root[data-offline-color-mode="system"] {
            color-scheme: dark !important;
          }
        }
        html:root[data-offline-color-mode="light"] {
          color-scheme: light !important;
          --offline-canvas: #fafaf9;
          --offline-card: #ffffff;
          --offline-foreground: #1c1917;
          --offline-muted: #78716c;
          --offline-border: #e7e5e4;
          --offline-button: #1c1917;
          --offline-button-text: #ffffff;
        }
        html:root[data-offline-color-mode="dark"] {
          color-scheme: dark !important;
          --offline-canvas: #1c1917;
          --offline-card: #292524;
          --offline-foreground: #fafaf9;
          --offline-muted: #a8a29e;
          --offline-border: #44403c;
          --offline-button: #f5f5f4;
          --offline-button-text: #1c1917;
        }
        html:root[data-offline-color-mode],
        html:root[data-offline-color-mode] body {
          background: var(--offline-canvas);
        }
        html, body { margin: 0; }
        * { box-sizing: border-box; }
      `}</style>
      <section
        style={{
          background: "var(--offline-card)",
          border: "1px solid var(--offline-border)",
          borderRadius: "0.875rem",
          margin: "0 auto",
          maxWidth: "25rem",
          padding: "2rem",
          width: "100%"
        }}
      >
        <Logo appearance="day" size={40} title="Uredan" variant="mark" />
        <h1
          style={{
            fontSize: "1.5rem",
            fontWeight: 600,
            letterSpacing: "-0.025em",
            lineHeight: 1.2,
            margin: "1.5rem 0 0"
          }}
        >
          You’re offline.
        </h1>
        <p
          style={{
            color: "var(--offline-muted)",
            fontSize: "0.95rem",
            lineHeight: 1.6,
            margin: "0.75rem 0 0"
          }}
        >
          This page needs a connection. Your planner can still open from the copy saved on this
          device.
        </p>
        <a
          href="/planner"
          style={{
            alignItems: "center",
            background: "var(--offline-button)",
            borderRadius: "0.625rem",
            color: "var(--offline-button-text)",
            display: "inline-flex",
            fontSize: "0.875rem",
            fontWeight: 600,
            justifyContent: "center",
            marginTop: "1.5rem",
            minHeight: "2.75rem",
            padding: "0.7rem 1rem",
            textDecoration: "none"
          }}
        >
          Open planner
        </a>
      </section>
    </main>
  );
}
