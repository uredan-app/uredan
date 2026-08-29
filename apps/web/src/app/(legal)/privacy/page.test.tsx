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
    expect(googleSection).toContain("WorkOS processes your Uredan owner identifier");
    expect(googleSection).toContain(
      "WorkOS does not receive your Calendar credentials or event projection"
    );
    expect(googleSection).toContain("An external client you authorize");
    expect(googleSection).toContain(
      "Existing client grants receive no Calendar access automatically"
    );
    expect(googleSection).toContain("courts, regulators, law enforcement");
    expect(googleSection).toContain("only after obtaining your explicit prior consent");
    expect(googleSection).toContain("Uredan does not disclose Google user data to Stripe");
    expect(googleSection).toContain(
      "develop, improve, or train generalized or non-personalized artificial-intelligence"
    );
  });
});
