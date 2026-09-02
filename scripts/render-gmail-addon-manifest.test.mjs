import { describe, expect, it } from "vitest";

import {
  normalizeGmailAddonOrigin,
  renderGmailAddonManifest
} from "./render-gmail-addon-manifest.mjs";

const source = {
  oauthScopes: ["openid"],
  urlFetchWhitelist: ["https://app.uredan.com/"],
  addOns: {
    common: {
      logoUrl: "https://app.uredan.com/icons/icon-192.png",
      openLinkUrlPrefixes: ["https://app.uredan.com/"]
    }
  }
};

describe("Gmail add-on manifest renderer", () => {
  it("renders all environment-specific origins without changing scopes", () => {
    expect(renderGmailAddonManifest(source, "https://uredan-gmail-preview.example")).toEqual({
      oauthScopes: ["openid"],
      urlFetchWhitelist: ["https://uredan-gmail-preview.example/"],
      addOns: {
        common: {
          logoUrl: "https://uredan-gmail-preview.example/icons/icon-192.png",
          openLinkUrlPrefixes: ["https://uredan-gmail-preview.example/"]
        }
      }
    });
    expect(source.urlFetchWhitelist).toEqual(["https://app.uredan.com/"]);
  });

  it.each([
    "http://preview.example",
    "https://preview.example/path",
    "https://preview.example/?query=value",
    "https://user:secret@preview.example",
    " https://preview.example",
    "not-an-origin"
  ])("rejects a non-origin value: %s", (value) => {
    expect(() => normalizeGmailAddonOrigin(value)).toThrow(
      "The Gmail add-on origin must be an exact HTTPS origin."
    );
  });
});
