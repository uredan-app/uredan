import { and, eq, or } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Database } from "../client";
import {
  integrationConnections,
  integrationProviderSubjects,
  type IntegrationConnection
} from "../schema";
import {
  createIntegrationConnectionRepository,
  type IntegrationConnectionProviderConfig,
  type IntegrationProviderIdentityHash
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
const providerSubjectCandidatesSchema = z
  .array(
    z
      .object({
        hash: z.string().regex(/^[a-f0-9]{64}$/),
        keyVersion: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/)
      })
      .strict()
  )
  .min(1)
  .max(8)
  .refine((candidates) => new Set(candidates.map(({ hash }) => hash)).size === candidates.length);

export type GmailProviderSubjectConnectionResolution = Readonly<{
  ownerId: string;
  connectionId: string;
  providerSubjectId: string;
  health: IntegrationConnection["health"];
  state: IntegrationConnection["state"];
  grantedScopes: readonly string[];
}>;

export class GmailProviderSubjectConnectionResolutionError extends Error {
  constructor(readonly code: "not_found" | "ambiguous") {
    super("The Gmail provider subject did not resolve to one connection.");
    this.name = "GmailProviderSubjectConnectionResolutionError";
  }
}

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
  const connectionRepository = createIntegrationConnectionRepository(
    database,
    gmailIntegrationConnectionProviderConfig
  );
  return {
    ...connectionRepository,

    async resolveConnectionByProviderSubjectHashes(
      providerSubjectCandidatesValue: readonly IntegrationProviderIdentityHash[]
    ): Promise<GmailProviderSubjectConnectionResolution> {
      const providerSubjectCandidates = providerSubjectCandidatesSchema.parse(
        providerSubjectCandidatesValue
      );
      const matches = await database
        .select({
          ownerId: integrationConnections.ownerId,
          connectionId: integrationConnections.id,
          providerSubjectId: integrationConnections.providerSubjectId,
          health: integrationConnections.health,
          state: integrationConnections.state,
          grantedScopes: integrationConnections.grantedScopes
        })
        .from(integrationProviderSubjects)
        .innerJoin(
          integrationConnections,
          and(
            eq(integrationConnections.ownerId, integrationProviderSubjects.ownerId),
            eq(integrationConnections.providerSubjectId, integrationProviderSubjects.id)
          )
        )
        .where(
          and(
            eq(integrationProviderSubjects.provider, GMAIL_PROVIDER),
            eq(integrationProviderSubjects.providerInstance, GMAIL_PROVIDER_INSTANCE),
            or(
              ...providerSubjectCandidates.map(({ hash, keyVersion }) =>
                and(
                  eq(integrationProviderSubjects.providerSubjectHash, hash),
                  eq(integrationProviderSubjects.providerSubjectKeyVersion, keyVersion)
                )
              )
            )
          )
        )
        .limit(2);
      if (matches.length === 0) {
        throw new GmailProviderSubjectConnectionResolutionError("not_found");
      }
      if (matches.length !== 1) {
        throw new GmailProviderSubjectConnectionResolutionError("ambiguous");
      }
      return matches[0]!;
    }
  };
}

export type GmailIntegrationConnectionRepository = ReturnType<
  typeof createGmailIntegrationConnectionRepository
>;
