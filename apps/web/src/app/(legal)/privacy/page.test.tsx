import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PrivacyPage from "./page";

describe("Privacy notice", () => {
  it("discloses the bounded Google Calendar data lifecycle and Limited Use commitment", () => {
    const html = renderToStaticMarkup(<PrivacyPage />);

    expect(html).toContain("Google Calendar information");
    expect(html).toContain("read-only access to your calendar list and events");
    expect(html).toContain("We do not retain event descriptions");
    expect(html).toContain("train general artificial-intelligence models");
    expect(html).toContain("Limited Use requirements");
    expect(html).toContain("not been confirmed for 30 days is removed");
    expect(html).toContain("disconnect a Google Calendar account in Integrations");
    expect(html).toContain("Google Calendar refresh credentials are encrypted at rest");
  });
});
