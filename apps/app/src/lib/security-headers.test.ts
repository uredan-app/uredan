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
});
