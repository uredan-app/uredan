import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PrivacyPage from "../privacy/page";
import RefundsPage from "../refunds/page";
import TermsPage from "../terms/page";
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
    expect(html).toContain('href="/subscription-cancellation"');
    expect(html).toContain('href="/refunds"');
    expect(html).toContain('href="/privacy"');
    expect(html).toContain("Do not send passwords");
    expect(html).not.toMatch(/client_secret=|Bearer ey|owner_id=/i);
  });

  it("publishes canonical, support-oriented metadata", () => {
    expect(metadata.alternates).toEqual({ canonical: "/support" });
    expect(metadata.description).toContain("connected AI clients");
    expect(metadata.openGraph).toMatchObject({ url: "/support" });
  });

  it("replaces account-only contact copy in public legal pages", () => {
    for (const page of [
      <TermsPage key="terms" />,
      <PrivacyPage key="privacy" />,
      <RefundsPage key="refunds" />
    ]) {
      const html = renderToStaticMarkup(page);

      expect(html).toContain('href="/support"');
      expect(html).not.toContain("support option in your Uredan account");
    }
  });
});
