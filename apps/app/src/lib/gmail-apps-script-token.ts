import type { GmailAppsScriptIdentityTokenCryptoAuthorityV1 } from "@uredan/application";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

const GOOGLE_JWKS = new URL("https://www.googleapis.com/oauth2/v3/certs");

/**
 * Cryptographic adapter only. Exact issuer, audience, lifetime, subject, and
 * verified-email checks remain in @uredan/application.
 */
export function createGmailAppsScriptIdentityTokenAuthority(
  jwks: JWTVerifyGetKey = createRemoteJWKSet(GOOGLE_JWKS)
): GmailAppsScriptIdentityTokenCryptoAuthorityV1 {
  return {
    async verifyIdentityToken(token) {
      const { payload } = await jwtVerify(token, jwks, {
        algorithms: ["RS256"],
        requiredClaims: ["aud", "exp", "iat", "iss", "sub"]
      });
      return payload;
    }
  };
}
