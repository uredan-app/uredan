import { generateKeyPair, SignJWT } from "jose";
import { describe, expect, it } from "vitest";

import { createGmailAppsScriptIdentityTokenAuthority } from "./gmail-apps-script-token";

describe("Gmail Apps Script identity-token cryptographic adapter", () => {
  it("accepts only a signed RS256 token with every required identity claim", async () => {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const nowSeconds = Math.floor(Date.now() / 1_000);
    const token = await new SignJWT({
      aud: "gmail-addon.apps.googleusercontent.com",
      iss: "https://accounts.google.com",
      sub: "google-subject-42"
    })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuedAt(nowSeconds)
      .setExpirationTime(nowSeconds + 600)
      .sign(privateKey);
    const authority = createGmailAppsScriptIdentityTokenAuthority(async () => publicKey);
    await expect(authority.verifyIdentityToken(token)).resolves.toMatchObject({
      aud: "gmail-addon.apps.googleusercontent.com",
      iss: "https://accounts.google.com",
      sub: "google-subject-42"
    });

    const [header, payload, signature] = token.split(".");
    if (!header || !payload || !signature) throw new Error("The test token is malformed.");
    const tamperIndex = Math.floor(signature.length / 2);
    const tamperedSignature = `${signature.slice(0, tamperIndex)}${
      signature[tamperIndex] === "a" ? "b" : "a"
    }${signature.slice(tamperIndex + 1)}`;
    const tampered = `${header}.${payload}.${tamperedSignature}`;
    await expect(authority.verifyIdentityToken(tampered)).rejects.toThrow();
  });
});
