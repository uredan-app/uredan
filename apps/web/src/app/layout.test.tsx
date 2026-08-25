import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { WebsiteThemeRuntime } from "@/components/website-theme";

import { WebsiteFooter } from "./layout";

describe("public website footer", () => {
  it("keeps public support reachable beside the legal destinations", () => {
    const html = renderToStaticMarkup(
      <WebsiteThemeRuntime>
        <WebsiteFooter appUrl="https://app.uredan.test" copyrightYear={2026} />
      </WebsiteThemeRuntime>
    );

    expect(html).toContain('aria-label="Help and legal links"');
    expect(html).toContain("Help &amp; legal");
    expect(html).toContain('href="/support"');
    expect(html).toContain(">Support</a>");
    expect(html).toContain('href="https://app.uredan.test"');
  });
});
