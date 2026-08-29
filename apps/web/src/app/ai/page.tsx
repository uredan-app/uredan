import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  CalendarCheck2,
  CheckCircle2,
  ClipboardCheck,
  ListChecks,
  LockKeyhole,
  ShieldCheck
} from "lucide-react";

import { buildSeoMetadata } from "@/lib/seo";

const description =
  "External AI connections are temporarily unavailable while Uredan completes Google OAuth verification.";

const availableOutcomes = [
  {
    icon: ListChecks,
    title: "Plan normally in Uredan",
    description:
      "Capture, organize, schedule, and complete tasks in the browser without adding an external AI client."
  },
  {
    icon: CalendarCheck2,
    title: "Keep Calendar inside Uredan",
    description:
      "Connected Google Calendar events remain available read-only in Planner, Plan, and Timeline."
  },
  {
    icon: ClipboardCheck,
    title: "Use ordinary copy",
    description:
      "Provider-neutral Markdown and plain-text copy remain available for your own deliberate use."
  }
] as const;

export const metadata: Metadata = buildSeoMetadata({
  title: "AI access temporarily unavailable",
  description,
  pathname: "/ai"
});

export default function AiAccessPage() {
  return (
    <main className="ai-main" id="main-content" tabIndex={-1}>
      <section className="ai-hero">
        <div className="site-shell ai-hero__inner">
          <p className="eyebrow">
            <span className="eyebrow__mark" /> AI access through MCP
          </p>
          <h1>External AI connections are temporarily unavailable.</h1>
          <p className="ai-hero__lede">
            Uredan has paused ChatGPT, Codex, Claude, Cursor, and other external-client connections
            while Google OAuth verification is in progress. The MCP endpoint, its Settings setup,
            and Uredan&apos;s separate assistant handoff actions are unavailable.
          </p>
          <div className="hero__actions">
            <Link className="button button--primary" href="/privacy">
              Read the privacy notice
              <ArrowRight aria-hidden="true" size={17} />
            </Link>
            <Link className="button button--secondary" href="/support">
              Contact support
            </Link>
          </div>
          <ul className="ai-hero__assurances" aria-label="Current AI access status">
            <li>
              <LockKeyhole aria-hidden="true" size={15} /> No external client can connect
            </li>
            <li>
              <ShieldCheck aria-hidden="true" size={15} /> Existing authorizations cannot reach
              Uredan data
            </li>
            <li>
              <CalendarCheck2 aria-hidden="true" size={15} /> Read-only Calendar stays available in
              Uredan
            </li>
          </ul>
        </div>
      </section>

      <section className="ai-section section--tinted">
        <div className="site-shell">
          <div className="ai-section-heading ai-section-heading--center">
            <p className="section-kicker">The planner remains available</p>
            <h2>What you can still use during the pause</h2>
            <p>
              This pause closes Uredan-to-assistant transfer paths. It does not disable ordinary
              planning or the bounded read-only Calendar experience inside Uredan.
            </p>
          </div>

          <div className="ai-outcome-grid">
            {availableOutcomes.map((outcome) => {
              const Icon = outcome.icon;

              return (
                <article className="ai-outcome" key={outcome.title}>
                  <Icon aria-hidden="true" size={20} />
                  <h3>{outcome.title}</h3>
                  <p>{outcome.description}</p>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      <section className="ai-section">
        <div className="site-shell ai-contract-layout">
          <div className="ai-section-heading">
            <p className="section-kicker">Why access is paused</p>
            <h2>The current authorization boundary is not sufficient for Google-derived data.</h2>
            <p>
              A task created from a Calendar event can keep its copied title and planned duration.
              Uredan is treating that derived content as Google user data even after it becomes an
              ordinary task field.
            </p>
          </div>

          <ul className="ai-contract-list">
            <li>
              <CheckCircle2 aria-hidden="true" size={19} />
              <span>
                <strong>Direct and derived paths are closed.</strong> External clients cannot read
                Calendar projections or ordinary tasks through MCP.
              </span>
            </li>
            <li>
              <CheckCircle2 aria-hidden="true" size={19} />
              <span>
                <strong>Explicit handoffs are closed too.</strong> Copy for assistant and Open in
                Codex are absent from task surfaces and Settings.
              </span>
            </li>
            <li>
              <CheckCircle2 aria-hidden="true" size={19} />
              <span>
                <strong>The pause is fail-closed.</strong> A retained authorization cannot reach the
                disabled Uredan endpoint or its tools.
              </span>
            </li>
          </ul>
        </div>
      </section>

      <section className="ai-section section--tinted">
        <div className="site-shell">
          <div className="ai-section-heading ai-section-heading--center">
            <p className="section-kicker">Before access can return</p>
            <h2>Re-enablement requires a separately reviewed privacy boundary.</h2>
            <p>
              Uredan will not restore external-client setup or assistant handoffs merely because the
              verification review ends.
            </p>
          </div>

          <ol className="ai-steps">
            <li>
              <span>1</span>
              <h3>Per-client consent</h3>
              <p>Each client needs a separate, understandable Google-data consent decision.</p>
            </li>
            <li>
              <span>2</span>
              <h3>Derived-data coverage</h3>
              <p>Controls must cover both Calendar projections and content copied into tasks.</p>
            </li>
            <li>
              <span>3</span>
              <h3>Provider protections</h3>
              <p>
                Uredan must verify data-use protections and the complete production behavior before
                reopening access.
              </p>
            </li>
          </ol>
        </div>
      </section>

      <section className="final-cta ai-final-cta">
        <div className="site-shell final-cta__inner">
          <ShieldCheck aria-hidden="true" size={38} />
          <h2>Need help with an earlier connection?</h2>
          <p>
            Read the current privacy notice or contact Uredan support. There are no active setup
            steps to complete while access is paused.
          </p>
          <Link className="button button--primary" href="/support">
            Contact support
            <ArrowRight aria-hidden="true" size={17} />
          </Link>
        </div>
      </section>
    </main>
  );
}
