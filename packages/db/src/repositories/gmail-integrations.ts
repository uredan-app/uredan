import { z } from "zod";

import { getDb, type Database } from "../client";
import {
  createIntegrationConnectionRepository,
  type IntegrationConnectionProviderConfig
} from "./integration-connections";

export const GMAIL_PROVIDER = "gmail" as const;
export const GMAIL_PROVIDER_INSTANCE = "gmail.google.com" as const;

export const GMAIL_CONNECTION_BASE_SCOPES = [
  "openid",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/gmail.addons.execute",
  "https://www.googleapis.com/auth/gmail.addons.current.message.metadata"
] as const;

export const GMAIL_DRAFT_SCOPE = "https://www.googleapis.com/auth/gmail.compose" as const;

export const GMAIL_CONNECTION_ALLOWED_SCOPES = [
  ...GMAIL_CONNECTION_BASE_SCOPES,
  GMAIL_DRAFT_SCOPE
] as const;

const gmailScopeSchema = z.enum(GMAIL_CONNECTION_ALLOWED_SCOPES);

export function normalizeGmailConnectionScopes(scopes: readonly string[]): string[] {
  const parsed = z.array(gmailScopeSchema).min(4).max(5).parse(scopes);
  const unique = new Set(parsed);
  if (unique.size !== parsed.length) {
    throw new RangeError("The Gmail permission bundle contains a duplicate scope.");
  }
  if (!GMAIL_CONNECTION_BASE_SCOPES.every((scope) => unique.has(scope))) {
    throw new RangeError("The Gmail permission bundle is missing a base scope.");
  }
  return GMAIL_CONNECTION_ALLOWED_SCOPES.filter((scope) => unique.has(scope));
}

export const gmailIntegrationConnectionProviderConfig: IntegrationConnectionProviderConfig =
  Object.freeze({
    provider: GMAIL_PROVIDER,
    providerInstanceSchema: z.literal(GMAIL_PROVIDER_INSTANCE),
    normalizeGrantedScopes: normalizeGmailConnectionScopes
  });

export function createGmailIntegrationConnectionRepository(database: Database = getDb()) {
  return createIntegrationConnectionRepository(database, gmailIntegrationConnectionProviderConfig);
}

export type GmailIntegrationConnectionRepository = ReturnType<
  typeof createGmailIntegrationConnectionRepository
>;
