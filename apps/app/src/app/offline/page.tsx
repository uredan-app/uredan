import { Logo } from "@nunc/brand";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Offline"
};
export const dynamic = "force-static";

export default function OfflinePage() {
  return (
    <main
      style={{
        alignItems: "center",
        background: "#fafaf9",
        color: "#1c1917",
        display: "grid",
        fontFamily: "Figtree, ui-sans-serif, system-ui, sans-serif",
        minHeight: "100dvh",
        padding:
          "max(2rem, env(safe-area-inset-top)) max(1.25rem, env(safe-area-inset-right)) max(2rem, env(safe-area-inset-bottom)) max(1.25rem, env(safe-area-inset-left))"
      }}
    >
      <style>{`html, body { margin: 0; background: #fafaf9; } * { box-sizing: border-box; }`}</style>
      <section
        style={{
          background: "#ffffff",
          border: "1px solid #e7e5e4",
          borderRadius: "0.875rem",
          margin: "0 auto",
          maxWidth: "25rem",
          padding: "2rem",
          width: "100%"
        }}
      >
        <Logo appearance="day" size={40} title="Nunc" variant="mark" />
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
            color: "#78716c",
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
            background: "#1c1917",
            borderRadius: "0.625rem",
            color: "#ffffff",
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
