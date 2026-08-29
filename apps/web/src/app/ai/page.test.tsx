import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import AiAccessPage, { metadata } from "./page";

describe("public AI access page", () => {
  it("publishes the current fail-closed pause without setup actions", () => {
    const html = renderToStaticMarkup(AiAccessPage());

    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain('id="main-content" tabindex="-1"');
    expect(html).toContain("External AI connections are temporarily unavailable");
    expect(html).toContain("No external client can connect");
    expect(html).toContain("Existing authorizations cannot reach Uredan data");
    expect(html).toContain("Read-only Calendar stays available in Uredan");
    expect(html).toContain("Copy for assistant and Open in Codex are absent");
    expect(html).toContain("Per-client consent");
    expect(html).toContain('href="/privacy"');
    expect(html).toContain('href="/support"');
    expect(html).not.toContain("/settings");
    expect(html).not.toContain("Open official guide");
    expect(html).not.toMatch(/sk_(?:live|test)_|client_secret=|Bearer ey|owner_id=/i);
  });

  it("publishes canonical metadata for the temporary status", () => {
    expect(metadata.alternates).toEqual({ canonical: "/ai" });
    expect(metadata.title).toBe("AI access temporarily unavailable");
    expect(metadata.description).toContain("temporarily unavailable");
    expect(metadata.openGraph).toMatchObject({ url: "/ai" });
  });
});
