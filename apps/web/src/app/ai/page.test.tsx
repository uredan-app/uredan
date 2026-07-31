import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";

import AiAccessPage, { metadata } from "./page";

const previousAppUrl = process.env.NEXT_PUBLIC_APP_URL;

afterEach(() => {
  if (previousAppUrl === undefined) {
    delete process.env.NEXT_PUBLIC_APP_URL;
  } else {
    process.env.NEXT_PUBLIC_APP_URL = previousAppUrl;
  }
});

describe("public AI access page", () => {
  it("explains outcomes, connection steps, and the permission boundary", () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://app.uredan.test";
    const html = renderToStaticMarkup(AiAccessPage());

    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain('id="main-content" tabindex="-1"');
    expect(html).toContain("Plan with AI. Keep Uredan in control.");
    expect(html).toContain("Make today realistic");
    expect(html).toContain("Capture without switching");
    expect(html).toContain("Add Uredan");
    expect(html).toContain("Review access");
    expect(html).toContain("Plan naturally");
    expect(html).toContain("Delete permanently");
    expect(html).toContain("https://app.uredan.test/settings");
    expect(html).toContain("https://developers.openai.com/codex/mcp/");
    expect(html).not.toMatch(/sk_(?:live|test)_|client_secret=|Bearer ey|owner_id=/i);
  });

  it("publishes canonical, outcome-oriented metadata", () => {
    expect(metadata.alternates).toEqual({ canonical: "/ai" });
    expect(metadata.description).toContain("Codex");
    expect(metadata.openGraph).toMatchObject({ url: "/ai" });
  });
});
