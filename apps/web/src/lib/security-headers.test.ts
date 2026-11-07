import { describe, expect, it } from "vitest";

import { contentSecurityPolicy } from "../../next.config";

describe("website content security policy", () => {
  it("permits the UIER embed without broad script, connection or frame sources", () => {
    for (const directive of [
      "script-src",
      "style-src",
      "font-src",
      "img-src",
      "connect-src",
      "frame-src"
    ]) {
      const value = contentSecurityPolicy.split("; ").find((entry) => entry.startsWith(directive));
      expect(value).toContain("https://uier.io");
      expect(value).not.toContain("*");
      expect(value).not.toMatch(/(?:^| )https:(?: |$)/);
    }
    expect(contentSecurityPolicy).toContain("wss://uier.io");
    expect(contentSecurityPolicy).toContain("https://uierimages95586b273e.blob.core.windows.net");
    expect(contentSecurityPolicy).toContain("frame-ancestors 'none'");
    expect(contentSecurityPolicy).toContain("form-action 'self'");
  });
});
