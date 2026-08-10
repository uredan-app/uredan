import { describe, expect, it } from "vitest";

import { contentSecurityPolicy } from "../../next.config";

describe("content security policy", () => {
  it("allows private Vercel Blob client uploads without allowing arbitrary connections", () => {
    expect(contentSecurityPolicy).toContain("connect-src 'self' https://vercel.com");
    expect(contentSecurityPolicy).not.toContain("connect-src *");
    expect(contentSecurityPolicy).not.toContain("connect-src https:");
  });

  it("allows the Google Calendar OAuth redirect without allowing arbitrary form targets", () => {
    expect(contentSecurityPolicy).toContain("form-action 'self' https://accounts.google.com");
    expect(contentSecurityPolicy).not.toContain("form-action *");
    expect(contentSecurityPolicy).not.toContain("form-action https:");
  });
});
