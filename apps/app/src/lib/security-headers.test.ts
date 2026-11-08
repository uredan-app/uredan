import { describe, expect, it } from "vitest";

import { contentSecurityPolicy } from "../../next.config";

describe("content security policy", () => {
  it("allows private Vercel Blob client uploads without allowing arbitrary connections", () => {
    expect(contentSecurityPolicy).toContain("connect-src 'self' https://vercel.com");
    expect(contentSecurityPolicy).not.toContain("connect-src *");
    expect(contentSecurityPolicy).not.toContain("connect-src https:");
  });

  it("allows exact OAuth redirect origins without allowing arbitrary form targets", () => {
    expect(contentSecurityPolicy).toContain(
      "form-action 'self' https://accounts.google.com https://github.com"
    );
    expect(contentSecurityPolicy).not.toContain("https://*.github.com");
    expect(contentSecurityPolicy).not.toContain("form-action *");
    expect(contentSecurityPolicy).not.toContain("form-action https:");
  });

  it("allows UIER's scripts, API, frames, styles and fonts on their exact origins", () => {
    for (const directive of ["script-src", "style-src", "font-src", "connect-src", "frame-src"]) {
      const value = contentSecurityPolicy.split("; ").find((entry) => entry.startsWith(directive));
      expect(value).toContain("https://uier.io");
      expect(value).not.toContain("*");
    }
    expect(contentSecurityPolicy).toContain("wss://uier.io");
    expect(contentSecurityPolicy).toContain("https://uierimages95586b273e.blob.core.windows.net");
    expect(contentSecurityPolicy).toContain("frame-ancestors 'none'");
    expect(contentSecurityPolicy).toContain("default-src 'self'");
  });
});
