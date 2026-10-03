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
  "Uredan AI access is in protected ChatGPT and Codex owner-cohort validation while public setup remains unavailable.";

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
  title: "AI access in protected validation",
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
          <h1>AI access is in protected validation.</h1>
          <p className="ai-hero__lede">
            Google approved Uredan&apos;s read-only Calendar data-access review. ChatGPT and Codex
            validation remains limited to one approved production owner cohort while public
            connection setup and other MCP client providers remain unavailable. Task menus and
            details offer explicit Copy for assistant and Open in Codex actions for local review.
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
              <LockKeyhole aria-hidden="true" size={15} /> Approved production owner cohort only
            </li>
            <li>
              <ShieldCheck aria-hidden="true" size={15} /> Host account model improvement is off
            </li>
            <li>
              <CalendarCheck2 aria-hidden="true" size={15} /> Google Calendar review approved
            </li>
          </ul>
        </div>
      </section>

      <section className="ai-section section--tinted">
        <div className="site-shell">
          <div className="ai-section-heading ai-section-heading--center">
            <p className="section-kicker">The planner remains available</p>
            <h2>What remains unchanged during validation</h2>
            <p>
              The protected MCP pilot does not change ordinary planning or the bounded read-only
              Calendar experience inside Uredan.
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
            <p className="section-kicker">Why access is protected</p>
            <h2>One account control does not justify a global release.</h2>
            <p>
              A task created from a Calendar event can keep its copied title and planned duration.
              The approved owner has explicitly accepted transfer of that direct and derived data to
              the validated ChatGPT/Codex account, with account-wide model improvement off.
            </p>
          </div>

          <ul className="ai-contract-list">
            <li>
              <CheckCircle2 aria-hidden="true" size={19} />
              <span>
                <strong>The owner boundary is enforced.</strong> OAuth completion, bearer use, and
                Settings reject every owner outside the protected cohort.
              </span>
            </li>
            <li>
              <CheckCircle2 aria-hidden="true" size={19} />
              <span>
                <strong>All nine permissions are disclosed.</strong> WorkOS role permissions
                authorize tools because dynamic clients cannot select a smaller custom subset.
              </span>
            </li>
            <li>
              <CheckCircle2 aria-hidden="true" size={19} />
              <span>
                <strong>Task handoffs are explicit.</strong> Copy for assistant and Open in Codex
                prepare one task locally for your review and never submit it automatically. Other
                MCP hosts and public setup remain unavailable. Optional in-app task suggestions have
                their own reviewed provider boundary.
              </span>
            </li>
          </ul>
        </div>
      </section>

      <section className="ai-section section--tinted">
        <div className="site-shell">
          <div className="ai-section-heading ai-section-heading--center">
            <p className="section-kicker">Before broader access</p>
            <h2>Each wider release still needs its own proof.</h2>
            <p>
              Google&apos;s data-access approval does not approve another owner, host provider, or
              public marketplace release.
            </p>
          </div>

          <ol className="ai-steps">
            <li>
              <span>1</span>
              <h3>Provider controls</h3>
              <p>Each additional provider plan needs verified data-use and training controls.</p>
            </li>
            <li>
              <span>2</span>
              <h3>Consent and lineage</h3>
              <p>Broader controls must cover Calendar projections and content copied into tasks.</p>
            </li>
            <li>
              <span>3</span>
              <h3>Complete host evidence</h3>
              <p>
                OAuth, discovery, tools, refresh, revocation, recovery, and rollback must pass for
                each exact host build.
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
            Read the current privacy notice or contact Uredan support. There are no public setup
            steps while protected validation is in progress.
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
