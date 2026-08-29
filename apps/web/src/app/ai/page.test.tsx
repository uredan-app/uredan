import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import AiAccessPage, { metadata } from "./page";

describe("public AI access page", () => {
  it("publishes the current protected validation without public setup actions", () => {
    const html = renderToStaticMarkup(AiAccessPage());

    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain('id="main-content" tabindex="-1"');
    expect(html).toContain("AI access is in protected validation");
    expect(html).toContain("Approved production owner cohort only");
    expect(html).toContain("Host account model improvement is off");
    expect(html).toContain("Public setup remains unavailable");
    expect(html).toContain("Copy for assistant, Open in Codex");
    expect(html).toContain("All eight permissions are disclosed");
    expect(html).toContain('href="/privacy"');
    expect(html).toContain('href="/support"');
    expect(html).not.toContain("/settings");
    expect(html).not.toContain("Open official guide");
    expect(html).not.toMatch(/sk_(?:live|test)_|client_secret=|Bearer ey|owner_id=/i);
  });

  it("publishes canonical metadata for the protected status", () => {
    expect(metadata.alternates).toEqual({ canonical: "/ai" });
    expect(metadata.title).toBe("AI access in protected validation");
    expect(metadata.description).toContain("protected ChatGPT and Codex");
    expect(metadata.openGraph).toMatchObject({ url: "/ai" });
  });
});
