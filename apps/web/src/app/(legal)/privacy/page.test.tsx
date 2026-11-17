import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PrivacyPage from "./page";

describe("Privacy notice", () => {
  it("distinguishes support and feedback records from planner deletion and discloses US processing", () => {
    const html = renderToStaticMarkup(<PrivacyPage />);

    expect(html).toContain("UIER&#x27;s feedback toolbar");
    expect(html).toContain("ordinary connection information");
    expect(html).toContain("page context");
    expect(html).toContain("screenshot or page capture");
    expect(html).toContain("Azure Blob");
    expect(html).toContain("Google processes the operator&#x27;s support email");
    expect(html).toContain("does not automatically erase a separate email thread or UIER");
    expect(html).toContain("attachment-file cleanup runs separately and retries failures");
    expect(html).toContain("application server functions run in US East");
    expect(html).toContain("transfer safeguards applicable to your information");
  });

  it("keeps rights requests accessible and explains proportionate verification and response limits", () => {
    const html = renderToStaticMarkup(<PrivacyPage />);

    expect(html).toContain("You do not need to sign in to contact us");
    expect(html).toContain("verify ownership using proportionate information");
    expect(html).toContain("we do not ask for your password or sign-in tokens");
    expect(html).toContain("within one month of receiving a rights request");
    expect(html).toContain("up to two further months");
    expect(html).toContain("within the first month");
    expect(html).toContain("complain to a supervisory authority or seek a judicial remedy");
  });

  it("discloses the bounded Google Calendar data lifecycle and Limited Use commitment", () => {
    const html = renderToStaticMarkup(<PrivacyPage />);

    expect(html).toContain("Google Calendar information");
    expect(html).toContain("read-only access to your calendar list and events");
    expect(html).toContain("We do not retain event descriptions");
    expect(html).toContain("generalized or non-personalized artificial-intelligence");
    expect(html).toContain("Limited Use requirements");
    expect(html).toContain("not been confirmed for 30 days is removed");
    expect(html).toContain("A task you explicitly create from a Calendar event is separate");
    expect(html).toContain("chosen planned date");
    expect(html).toContain("planned start and planned-duration minutes");
    expect(html).toContain("Moving the task to Trash does not erase these fields");
    expect(html).toContain("Unlink");
    expect(html).toContain("current Calendar origin, source link, and event association");
    expect(html).toContain("does not erase the copied task fields");
    expect(html).toContain("does not alter a task already created from an event");
    expect(html).toContain("Calendar origin and source link");
    expect(html).toContain("Duplicating it creates a separate unlinked task");
    expect(html).toContain("but not its Calendar source link or planned start");
    expect(html).toContain("disconnect a Google Calendar account in Integrations");
    expect(html).toContain("Google Calendar refresh credentials are encrypted at rest");
  });

  it("states how and with whom Google user data is shared, transferred, or disclosed", () => {
    const html = renderToStaticMarkup(<PrivacyPage />);
    const googleSection = html.slice(html.indexOf("<h2>4."), html.indexOf("<h2>5."));

    expect(googleSection).toContain("shares, transfers, or otherwise discloses");
    expect(googleSection).toContain("show events in Planner, Plan, and Timeline");
    expect(googleSection).toContain("derived automatic task placement avoid timed events");
    expect(googleSection).toContain("Google provides sign-in, Calendar authorization");
    expect(googleSection).toContain(
      "Vercel hosts Uredan and processes sign-in and Calendar requests and responses"
    );
    expect(googleSection).toContain("Neon provides database and authentication infrastructure");
    expect(googleSection).toContain("encrypted Calendar credentials");
    expect(googleSection).toContain("Vercel AI Gateway");
    expect(googleSection).toContain("routes requests only to OpenAI");
    expect(googleSection).toContain("openai/gpt-6.2-sol");
    expect(googleSection).toContain("A manual or automatic duration request");
    expect(googleSection).toContain("up to four relevant prior task titles");
    expect(googleSection).toContain("Automatic new-task duration is on by default");
    expect(googleSection).toContain("copied event title and planned date");
    expect(googleSection).toContain("a timed event can also supply planned start");
    expect(googleSection).toContain("title and duration, when present");
    expect(googleSection).toContain("manual duration, label, or grouping-title suggestion");
    expect(googleSection).toContain(
      "Calendar credentials, calendar-list data, raw event responses"
    );
    expect(googleSection).toContain("attendee identities, descriptions, organizer addresses");
    expect(googleSection).toContain(
      "locations, conference details, attachments, and Google event links are excluded"
    );
    expect(googleSection).toContain("one-way owner pseudonym");
    expect(googleSection).toContain(
      "does not send your email address or Google account identifier"
    );
    expect(googleSection).toContain("does not store prompt content");
    expect(googleSection).toContain(
      "not enabled optional data sharing for model training or improvement"
    );
    expect(googleSection).toContain("not used to train or improve its models by default");
    expect(googleSection).toContain("does not claim Zero Data Retention");
    expect(googleSection).toContain("up to 30 days");
    expect(googleSection).toContain("No other downstream model provider");
    expect(googleSection).toContain("WorkOS processes your Uredan owner identifier");
    expect(googleSection).toContain(
      "WorkOS does not receive your Calendar credentials or event projection"
    );
    expect(googleSection).toContain("Protected ChatGPT and Codex access from OpenAI");
    expect(googleSection).toContain("approved production owner cohort");
    expect(googleSection).toContain("only the Uredan tool results you request");
    expect(googleSection).toContain("selected read-only Calendar projections");
    expect(googleSection).toContain("account-wide model-improvement control to remain off");
    expect(googleSection).toContain("all nine canonical Uredan permissions");
    expect(googleSection).toContain("cannot select a smaller custom-permission subset");
    expect(googleSection).toContain("MCP access is limited to protected validation");
    expect(googleSection).toContain("OAuth completion, bearer use, and Settings reject");
    expect(googleSection).toContain("Claude from Anthropic");
    expect(googleSection).toContain("Cursor from Anysphere");
    expect(googleSection).toContain("other compatible MCP clients remain unavailable");
    expect(googleSection).toContain("Copy for assistant");
    expect(googleSection).toContain("Open in Codex");
    expect(googleSection).toContain("Explicit local task handoffs");
    expect(googleSection).toContain("opens an unsent local composer");
    expect(googleSection).toContain("Uredan never submits the prompt");
    expect(googleSection).toContain("originally copied from Google Calendar");
    expect(googleSection).toContain("Ordinary provider-neutral copy remains available");
    expect(googleSection).toContain(
      "Google approved Uredan&#x27;s read-only Calendar data-access review on August 31, 2026"
    );
    expect(googleSection).toContain("Optional built-in task suggestions remain a separate");
    expect(googleSection).not.toContain("This validation does not approve Google verification");
    expect(googleSection).toContain("Connected-client revocation is available");
    expect(googleSection).toContain("account deletion revokes provider access");
    expect(googleSection).toContain("courts, regulators, law enforcement");
    expect(googleSection).toContain("only after obtaining your explicit prior consent");
    expect(googleSection).toContain(
      "Uredan does not disclose Google user data to external AI clients, browser push services"
    );
    expect(googleSection).toContain(
      "develop, improve, or train generalized or non-personalized artificial-intelligence"
    );
    expect(html).not.toContain("Stripe");
  });

  it("discloses protected alpha Gmail capture, reviewed drafts, and the MCP privacy boundary", () => {
    const html = renderToStaticMarkup(<PrivacyPage />);
    const googleSection = html.slice(html.indexOf("<h2>4."), html.indexOf("<h2>5."));
    const retentionSection = html.slice(html.indexOf("<h2>6."), html.indexOf("<h2>7."));

    expect(html).toContain("Last updated November 8, 2026");
    expect(html).toContain(
      "Gmail connection, current-message capture, and reviewed-draft information"
    );
    expect(html).toContain("only the exact message already in view");
    expect(html).toContain("message and thread identifiers");
    expect(html).toContain("normalized reply address");
    expect(html).toContain("provider-generated, account-aware backlink after exact validation");
    expect(googleSection).toContain("independently disabled by default");
    expect(googleSection).toContain("limited to a protected owner cohort");
    expect(googleSection).toContain(
      "resolves that exact message under temporary current-message authority"
    );
    expect(googleSection).toContain("validates the exact account");
    expect(googleSection).toContain("canonical task, source link, bounded Gmail projection");
    expect(googleSection).toContain("content-free receipt");
    expect(googleSection).toContain("never creates an unlinked fallback task");
    expect(googleSection).toContain("does not traverse the thread");
    expect(googleSection).toContain("scan or search the mailbox");
    expect(googleSection).toContain("retain a message body");
    expect(googleSection).toContain("quoted history, attachment, label");
    expect(googleSection).toContain("temporary current-message token");
    expect(googleSection).toContain("restricted");
    expect(googleSection).toContain("gmail.compose");
    expect(googleSection).toContain("just in time");
    expect(googleSection).toContain("uses only Gmail");
    expect(googleSection).toContain("create-draft operation");
    expect(googleSection).toContain("contains no send");
    expect(googleSection).toContain("To, Cc, Bcc, subject, complete body");
    expect(googleSection).toContain("UUID idempotency key");
    expect(googleSection).toContain("Creation uncertain");
    expect(googleSection).toContain("never calls Gmail again for that same key");
    expect(googleSection).toContain("Implemented code, local tests");
    expect(googleSection).toContain("are not Google approval or live proof");
    expect(googleSection).toContain("restricted-scope security assessment");
    expect(googleSection).toContain("Workspace Marketplace or add-on approval");
    expect(googleSection).toContain("Gmail draft creation and Gmail current-message capture");
    expect(googleSection).toContain(
      "stay default-off and unavailable outside the approved protected cohort"
    );
    expect(googleSection).toContain("not public Marketplace availability or global release");
    expect(googleSection).toContain("exact reviewed MIME content");
    expect(googleSection).toContain("encrypted draft replay commands");
    expect(googleSection).toContain("content-free draft receipts");
    expect(googleSection).toContain("Gmail credentials, raw Gmail responses");
    expect(googleSection).toContain("excluded from this built-in suggestion pathway");
    expect(googleSection).toContain("If Gmail reviewed drafts are separately enabled");
    expect(googleSection).toContain("the client sends Uredan the exact task reference");
    expect(googleSection).toContain("creation returns only its state and content-free receipt");
    expect(googleSection).toContain("Browser and MCP draft inputs do not accept message IDs");
    expect(googleSection).toContain("all nine canonical Uredan permissions");
    expect(googleSection).toContain("external-draft write authority");
    expect(googleSection).toContain("does not enable Gmail");
    expect(retentionSection).toContain("current replay window is 24 hours");
    expect(retentionSection).toContain("longer than seven days");
    expect(retentionSection).toContain("owner-independent cleanup runs hourly");
    expect(retentionSection).toContain("outage or a bounded-cleanup backlog");
    expect(retentionSection).toContain("expires after 15 minutes");
    expect(retentionSection).toContain("does not promise an exact deletion time");
    expect(retentionSection).toContain("A durable draft receipt contains no recipient");
    expect(retentionSection).toContain("can remain after task deletion or Gmail disconnect");
    expect(retentionSection).toContain("is deleted with the Uredan account");
    expect(retentionSection).toContain("An explicit Gmail capture retains the exact message");
    expect(retentionSection).toContain("validated account-aware backlink");
    expect(retentionSection).toContain("makes the source action unavailable");
    expect(retentionSection).toContain("Neither action deletes or changes a Gmail message");
    expect(html).toContain("When Google cannot confirm remote revocation");
    expect(html).toContain("Only after that local cleanup succeeds");
    expect(html).toContain(
      "A local cleanup failure keeps the connection and skips remote revocation"
    );
    expect(html).toContain("reviewed-draft replay commands use separate encrypted envelopes");
  });

  it("describes the self-service data export and backup-history limit accurately", () => {
    const html = renderToStaticMarkup(<PrivacyPage />);
    const retentionSection = html.slice(html.indexOf("<h2>6."), html.indexOf("<h2>7."));
    const rightsSection = html.slice(html.indexOf("<h2>8."), html.indexOf("<h2>9."));

    expect(rightsSection).toContain("download a portable, machine-readable JSON copy");
    expect(rightsSection).toContain(
      "excludes sign-in credentials, connected-account tokens and attachment file contents"
    );
    expect(rightsSection).toContain("remains available when your planner is read-only");
    expect(rightsSection).toContain("both task and preference read permissions");
    expect(retentionSection).toContain("point-in-time restore history");
    expect(retentionSection).toContain("currently at least seven days");
  });
});
