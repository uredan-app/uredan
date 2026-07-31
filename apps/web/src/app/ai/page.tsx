import type { Metadata } from "next";
import {
  ArrowRight,
  Brain,
  CalendarCheck2,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  ListChecks,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal
} from "lucide-react";

import { buildSeoMetadata } from "@/lib/seo";
import { getAppUrl } from "@/lib/site-url";

const description =
  "Connect Uredan to Codex, Claude, and other MCP-compatible AI clients to plan, capture, organize, and update tasks through your own account.";

const documentationLinks = [
  {
    label: "Codex MCP setup",
    href: "https://developers.openai.com/codex/mcp/",
    description: "Add a remote Streamable HTTP server and complete OAuth from Codex."
  },
  {
    label: "Claude custom connectors",
    href: "https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp",
    description: "Add Uredan as a custom connector, then review and authorize access."
  },
  {
    label: "MCP authorization",
    href: "https://modelcontextprotocol.io/docs/tutorials/security/authorization",
    description: "Read how compatible clients discover and authorize a protected MCP server."
  }
] as const;

const outcomes = [
  {
    icon: CalendarCheck2,
    title: "Make today realistic",
    description:
      "Ask an AI client to review today's work, compare planned time, and move lower-priority tasks before the day becomes crowded.",
    example: "What can realistically fit today? Move the rest to this week's Backlog."
  },
  {
    icon: Brain,
    title: "Capture without switching",
    description:
      "Turn meeting notes or a passing thought into tasks in Braindump, a List, the Weekly Backlog, or a particular day.",
    example: "Capture these four follow-ups in Braindump and label the client actions."
  },
  {
    icon: ListChecks,
    title: "Keep plans organized",
    description:
      "Search, group, move, reorder, and update task details while organization, planned dates, and due dates remain independent.",
    example: "Show work due this week, then plan the three highest-priority tasks."
  },
  {
    icon: RefreshCw,
    title: "Maintain the plan",
    description:
      "Complete tasks, manage checklists, recurrence, and reminders, or refine saved views through the same rules as the browser.",
    example: "Complete the current occurrence and remind me before the next one is due."
  }
] as const;

export const metadata: Metadata = buildSeoMetadata({
  title: "Plan with AI through MCP",
  description,
  pathname: "/ai",
  keywords: [
    "AI planner",
    "MCP task manager",
    "Codex MCP",
    "Claude MCP connector",
    "AI task planning"
  ]
});

export default function AiAccessPage() {
  const settingsUrl = `${getAppUrl()}/settings`;

  return (
    <main className="ai-main" id="main-content" tabIndex={-1}>
      <section className="ai-hero">
        <div className="site-shell ai-hero__inner">
          <p className="eyebrow">
            <span className="eyebrow__mark" /> AI access through MCP
          </p>
          <h1>Plan with AI. Keep Uredan in control.</h1>
          <p className="ai-hero__lede">
            Connect Codex, Claude, or another compatible AI client to the planner you already use.
            Your client can help shape the day while Uredan keeps the tasks, permissions, and rules.
          </p>
          <div className="hero__actions">
            <a className="button button--primary" href={settingsUrl}>
              Open AI access in Uredan
              <ArrowRight aria-hidden="true" size={17} />
            </a>
            <a className="button button--secondary" href="#examples">
              See what it can do
            </a>
          </div>
          <ul className="ai-hero__assurances" aria-label="Connection summary">
            <li>
              <LockKeyhole aria-hidden="true" size={15} /> OAuth, not pasted tokens
            </li>
            <li>
              <SlidersHorizontal aria-hidden="true" size={15} /> Scoped permissions
            </li>
            <li>
              <ShieldCheck aria-hidden="true" size={15} /> Revoke access in Settings
            </li>
          </ul>
        </div>
      </section>

      <section className="ai-section section--tinted" id="examples">
        <div className="site-shell">
          <div className="ai-section-heading">
            <p className="section-kicker">Useful in the flow of a real day</p>
            <h2>Use conversation to change the plan—not just talk about it.</h2>
            <p>
              Uredan gives a compatible AI client focused planner tools. The client supplies the
              intelligence; Uredan remains the source of truth.
            </p>
          </div>

          <div className="ai-outcome-grid">
            {outcomes.map((outcome) => {
              const Icon = outcome.icon;

              return (
                <article className="ai-outcome" key={outcome.title}>
                  <Icon aria-hidden="true" size={20} />
                  <h3>{outcome.title}</h3>
                  <p>{outcome.description}</p>
                  <blockquote>{outcome.example}</blockquote>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      <section className="ai-section">
        <div className="site-shell ai-contract-layout">
          <div className="ai-section-heading">
            <p className="section-kicker">One planner, whichever way you enter</p>
            <h2>Your AI client follows the same rules as the browser.</h2>
            <p>
              MCP is a direct application connection, not a script clicking through web pages. AI
              changes reach the same canonical task system and appear in your planner.
            </p>
          </div>

          <ul className="ai-contract-list">
            <li>
              <CheckCircle2 aria-hidden="true" size={19} />
              <span>
                <strong>Your account owns every request.</strong> Uredan derives identity from
                validated sign-in and never accepts an owner ID from the client.
              </span>
            </li>
            <li>
              <CheckCircle2 aria-hidden="true" size={19} />
              <span>
                <strong>Dates stay local and predictable.</strong> Today, rollover, due dates, and
                reminders use your saved timezone.
              </span>
            </li>
            <li>
              <CheckCircle2 aria-hidden="true" size={19} />
              <span>
                <strong>Ordering and changes stay authoritative.</strong> Browser and AI updates use
                the same application transactions and synchronization history.
              </span>
            </li>
            <li>
              <CheckCircle2 aria-hidden="true" size={19} />
              <span>
                <strong>Read-only means read-only everywhere.</strong> If task editing is
                unavailable, the server rejects AI mutations while keeping your data readable.
              </span>
            </li>
          </ul>
        </div>
      </section>

      <section className="ai-section section--tinted">
        <div className="site-shell">
          <div className="ai-section-heading ai-section-heading--center">
            <p className="section-kicker">Connect once</p>
            <h2>Start in the AI client you already use.</h2>
            <p>No API key or personal access token needs to move through your clipboard.</p>
          </div>

          <ol className="ai-steps">
            <li>
              <span>1</span>
              <h3>Add Uredan</h3>
              <p>
                Open AI access in Uredan Settings, copy the canonical endpoint, and add it as a
                remote MCP server in your client.
              </p>
            </li>
            <li>
              <span>2</span>
              <h3>Review access</h3>
              <p>
                Complete Google sign-in in the browser and approve only the task and preference
                permissions you want that client to use.
              </p>
            </li>
            <li>
              <span>3</span>
              <h3>Plan naturally</h3>
              <p>
                Ask the client to read or change your plan. Return to Uredan Settings whenever you
                want to review or disconnect it.
              </p>
            </li>
          </ol>
        </div>
      </section>

      <section className="ai-section">
        <div className="site-shell ai-permissions-layout">
          <div className="ai-section-heading">
            <p className="section-kicker">You decide the boundary</p>
            <h2>Clear access, with permanent deletion kept separate.</h2>
            <p>
              OAuth permissions describe what a client may ask Uredan to do. Your AI client may also
              show its own tool approvals before acting.
            </p>
          </div>

          <div className="ai-permission-grid">
            <article>
              <KeyRound aria-hidden="true" size={19} />
              <h3>Read tasks</h3>
              <p>Review planner, Braindump, Lists, search results, and task details.</p>
            </article>
            <article>
              <KeyRound aria-hidden="true" size={19} />
              <h3>Change tasks</h3>
              <p>Create, edit, complete, move, reorder, organize, and restore work.</p>
            </article>
            <article>
              <KeyRound aria-hidden="true" size={19} />
              <h3>Delete permanently</h3>
              <p>A separate scope is required to permanently delete a task from Trash.</p>
            </article>
            <article>
              <KeyRound aria-hidden="true" size={19} />
              <h3>Planner preferences</h3>
              <p>Read or change the saved timezone, appearance mode, and visual theme.</p>
            </article>
          </div>
        </div>
      </section>

      <section className="ai-section section--tinted">
        <div className="site-shell">
          <div className="ai-section-heading">
            <p className="section-kicker">Compatible by design</p>
            <h2>One standard connection, not a vendor-specific integration.</h2>
            <p>
              Client labels and availability can change. These current guides explain where to add a
              remote MCP server and complete authorization.
            </p>
          </div>

          <div className="ai-documentation-grid">
            {documentationLinks.map((link) => (
              <article key={link.label}>
                <h3>{link.label}</h3>
                <p>{link.description}</p>
                <a
                  aria-label={`${link.label} (opens in a new tab)`}
                  href={link.href}
                  rel="noreferrer"
                  target="_blank"
                >
                  Open official guide
                  <ExternalLink aria-hidden="true" size={15} />
                </a>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="final-cta ai-final-cta">
        <div className="site-shell final-cta__inner">
          <ShieldCheck aria-hidden="true" size={38} />
          <h2>Let AI help with the plan you own.</h2>
          <p>
            Open Uredan Settings to review the endpoint, permissions, and connected clients in one
            place.
          </p>
          <a className="button button--primary" href={settingsUrl}>
            Open AI access
            <ArrowRight aria-hidden="true" size={17} />
          </a>
        </div>
      </section>
    </main>
  );
}
