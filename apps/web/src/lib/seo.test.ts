import { describe, expect, it } from "vitest";

import { buildSeoMetadata, serializeJsonLd } from "@/lib/seo";

describe("comparison SEO helpers", () => {
  it("builds self-consistent canonical and social metadata", () => {
    const metadata = buildSeoMetadata({
      title: "Uredan vs Example",
      description: "A balanced example comparison.",
      pathname: "/compare/example",
      keywords: ["example comparison"]
    });

    expect(metadata.alternates).toEqual({ canonical: "/compare/example" });
    expect(metadata.openGraph).toMatchObject({
      title: "Uredan vs Example · Uredan",
      description: "A balanced example comparison.",
      url: "/compare/example"
    });
    expect(metadata.twitter).toMatchObject({
      title: "Uredan vs Example · Uredan",
      description: "A balanced example comparison."
    });
  });

  it("escapes markup-significant characters in JSON-LD", () => {
    const serialized = serializeJsonLd({ text: "</script><script>alert(1)</script>" });

    expect(serialized).not.toContain("<");
    expect(JSON.parse(serialized)).toEqual({ text: "</script><script>alert(1)</script>" });
  });
});
