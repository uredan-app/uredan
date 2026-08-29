import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PrivacyPage from "./page";

describe("Privacy notice", () => {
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
    expect(googleSection).toContain("openai/gpt-5.6-luna");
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
    expect(googleSection).toContain("all eight canonical Uredan permissions");
    expect(googleSection).toContain("cannot select a smaller custom-permission subset");
    expect(googleSection).toContain("External AI access is limited to protected validation");
    expect(googleSection).toContain("OAuth completion, bearer use, and Settings reject");
    expect(googleSection).toContain("Claude from Anthropic");
    expect(googleSection).toContain("Cursor from Anysphere");
    expect(googleSection).toContain("other compatible clients remain unavailable");
    expect(googleSection).toContain("Copy for assistant");
    expect(googleSection).toContain("Open in Codex");
    expect(googleSection).toContain("actions and their Settings controls are also unavailable");
    expect(googleSection).toContain("ordinary provider-neutral copy remains available");
    expect(googleSection).toContain("Connected-client revocation is available");
    expect(googleSection).toContain("account deletion revokes provider access");
    expect(googleSection).toContain("courts, regulators, law enforcement");
    expect(googleSection).toContain("only after obtaining your explicit prior consent");
    expect(googleSection).toContain(
      "Uredan does not disclose Google user data to external AI clients, Stripe"
    );
    expect(googleSection).toContain(
      "develop, improve, or train generalized or non-personalized artificial-intelligence"
    );
    expect(html).toContain("does not prefill Stripe Checkout");
  });
});
