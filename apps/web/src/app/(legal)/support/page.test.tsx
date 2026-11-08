import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PrivacyPage, { metadata as privacyMetadata } from "../privacy/page";
import TermsPage, { metadata as termsMetadata } from "../terms/page";
import SupportPage, { metadata } from "./page";

describe("public support page", () => {
  it("offers one public contact path with safe, client-aware guidance", () => {
    const html = renderToStaticMarkup(<SupportPage />);

    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain("Uredan support");
    expect(html).toContain('href="mailto:support@uredan.com?subject=Uredan%20support%20request"');
    expect(html).toContain("approved protected-production owner cohort");
    expect(html).toContain(
      "Google has approved Uredan&#x27;s read-only Calendar data-access review"
    );
    expect(html).toContain("public setup, Claude, Cursor, generic clients");
    expect(html).toContain('href="/ai"');
    expect(html).toContain("remain unavailable");
    expect(html).not.toContain("during Google OAuth verification");
    expect(html).not.toContain('href="/subscription-cancellation"');
    expect(html).not.toContain('href="/refunds"');
    expect(html).toContain('href="/privacy"');
    expect(html).toContain("Do not send passwords");
    expect(html).toContain("payment details, or sensitive task content");
    expect(html).toContain("screenshot or page capture before sharing");
    expect(html).not.toMatch(/client_secret=|Bearer ey|owner_id=/i);
  });

  it("routes signed-out account, privacy and security requests to the established mailbox", () => {
    const html = renderToStaticMarkup(<SupportPage />);

    for (const subject of ["account%20access", "privacy%20request", "security%20report"]) {
      expect(html).toContain(`href="mailto:support@uredan.com?subject=Uredan%20${subject}"`);
    }
    expect(html).toContain("You can still email us if you cannot sign in");
    expect(html).toContain("verify that the account is yours");
    expect(html).toContain("do not email identity documents");
    expect(html).toContain("Settings → Account offers a data export and account deletion");
    expect(html).not.toContain("@gmail.com");
    expect(html).not.toMatch(/mailto:(privacy|security)@/);
  });

  it("publishes canonical, support-oriented metadata", () => {
    expect(metadata.alternates).toEqual({ canonical: "/support" });
    expect(metadata.description).toContain("connected AI clients");
    expect(metadata.openGraph).toMatchObject({ url: "/support" });
    expect(privacyMetadata.openGraph).toMatchObject({ url: "/privacy" });
    expect(termsMetadata.openGraph).toMatchObject({ url: "/terms" });
  });

  it("replaces account-only contact copy in public legal pages", () => {
    for (const page of [<TermsPage key="terms" />, <PrivacyPage key="privacy" />]) {
      const html = renderToStaticMarkup(page);

      expect(html).toContain('href="/support"');
      expect(html).not.toContain("support option in your Uredan account");
    }
  });

  it("identifies the actual operator and preserves consumer rights for free alpha access", () => {
    const terms = renderToStaticMarkup(<TermsPage />);
    const privacy = renderToStaticMarkup(<PrivacyPage />);

    for (const html of [terms, privacy]) {
      expect(html).toContain("Aleksandar Toplek");
      expect(html).toContain("Ulica Julija Knifera 3, 10000 Zagreb, Croatia");
      expect(html).toContain("support@uredan.com");
      expect(html).not.toContain("@gmail.com");
    }
    expect(terms).toContain("free alpha access with no time limit");
    expect(terms).toContain("Croatian law");
    expect(terms).toContain("does not remove mandatory consumer");
    expect(terms).toContain("does not recall exports already saved");
    expect(privacy).toContain("controller responsible");
  });
});
