import {
  ApplicationError,
  gmailAppsScriptCaptureResultSchemaV1,
  gmailConnectionBaseScopesV1,
  gmailDraftScopeV1,
  GmailProviderContractErrorV1,
  parseGmailAppsScriptCaptureRequestV1,
  verifyGmailAppsScriptIdentityTokenV1,
  type GmailAppsScriptCaptureRequestV1,
  type GmailAppsScriptCaptureResultV1,
  type GmailAppsScriptIdentityTokenCryptoAuthorityV1
} from "@uredan/application";
import { z } from "zod";

import {
  resolveGmailIntegrationConfig,
  resolveGmailRolloutState,
  type GmailIntegrationEnvironment
} from "./gmail-integration-config";
import { gmailIdentityHashCandidates, type GmailIdentityHash } from "./gmail-secret-envelope";

const bearerTokenSchema = z
  .string()
  .min(1)
  .max(8_192)
  .refine((value) => value.trim() === value && !/\s/u.test(value));

export type GmailCaptureConnection = Readonly<{
  ownerId: string;
  connectionId: string;
  providerSubjectId: string;
  health: string;
  state: string | null;
  grantedScopes: readonly string[];
}>;

export interface GmailCaptureConnectionResolver {
  resolveConnectedSubject(
    input: Readonly<{
      provider: "gmail";
      providerInstance: "gmail.google.com";
      providerSubjectCandidates: readonly GmailIdentityHash[];
    }>
  ): Promise<GmailCaptureConnection | null>;
}

export type GmailCaptureCommitInput = Readonly<{
  ownerId: string;
  connectionId: string;
  providerSubjectId: string;
  interactionId: string;
  platform: GmailAppsScriptCaptureRequestV1["platform"];
  messageId: string;
  threadId: string;
  subject: string;
  title: string;
  replyTo: string | null;
  rfcMessageId: string | null;
  references: readonly string[];
  externalUrl: string;
  capturedAt: string;
  providerVersion: "gmail-apps-script-v1";
  destination: GmailAppsScriptCaptureRequestV1["destination"];
}>;

export interface GmailCaptureApplicationPort {
  captureCurrentMessage(input: GmailCaptureCommitInput): Promise<GmailAppsScriptCaptureResultV1>;
}

export class GmailCaptureServiceError extends Error {
  constructor(
    readonly code:
      | "account_not_connected"
      | "conflict"
      | "invalid_request"
      | "permission_required"
      | "read_only"
      | "rate_limited"
      | "unauthorized"
      | "unavailable",
    readonly retryAfterSeconds: number | null = null
  ) {
    super("Gmail capture could not be completed.");
    this.name = "GmailCaptureServiceError";
    if (
      retryAfterSeconds !== null &&
      (code !== "rate_limited" ||
        !Number.isSafeInteger(retryAfterSeconds) ||
        retryAfterSeconds < 1 ||
        retryAfterSeconds > 86_400)
    ) {
      throw new Error("The Gmail capture retry interval is invalid.");
    }
  }
}

export type GmailCaptureServiceDependencies = Readonly<{
  application: GmailCaptureApplicationPort;
  connections: GmailCaptureConnectionResolver;
  tokenAuthority: GmailAppsScriptIdentityTokenCryptoAuthorityV1;
  environment?: GmailIntegrationEnvironment;
  now?: () => Date;
  enforceOwnerRateLimit?: (ownerId: string) => Promise<void>;
}>;

function bearerToken(value: string | null): string {
  if (!value?.startsWith("Bearer ")) throw new GmailCaptureServiceError("unauthorized");
  const parsed = bearerTokenSchema.safeParse(value.slice("Bearer ".length));
  if (!parsed.success || value !== `Bearer ${parsed.data}`) {
    throw new GmailCaptureServiceError("unauthorized");
  }
  return parsed.data;
}

function mapContractError(error: unknown): never {
  if (error instanceof GmailCaptureServiceError) throw error;
  if (error instanceof ApplicationError) {
    switch (error.code) {
      case "CONFLICT":
        throw new GmailCaptureServiceError("conflict");
      case "INVALID_INPUT":
        throw new GmailCaptureServiceError("invalid_request");
      case "PERMISSION_DENIED":
        throw new GmailCaptureServiceError("permission_required");
      case "RATE_LIMITED":
        throw new GmailCaptureServiceError("rate_limited");
      case "READ_ONLY":
        throw new GmailCaptureServiceError("read_only");
      default:
        throw new GmailCaptureServiceError("unavailable");
    }
  }
  if (error instanceof GmailProviderContractErrorV1) {
    throw new GmailCaptureServiceError(
      error.code === "invalid_request" ? "invalid_request" : "unauthorized"
    );
  }
  throw new GmailCaptureServiceError("unavailable");
}

function exactBaseGrant(scopes: readonly string[]): boolean {
  const allowed: ReadonlySet<string> = new Set([...gmailConnectionBaseScopesV1, gmailDraftScopeV1]);
  return (
    new Set(scopes).size === scopes.length &&
    gmailConnectionBaseScopesV1.every((scope) => scopes.includes(scope)) &&
    scopes.every((scope) => allowed.has(scope))
  );
}

async function mappedConnection(
  resolver: GmailCaptureConnectionResolver,
  providerSubjectCandidates: readonly GmailIdentityHash[]
): Promise<GmailCaptureConnection> {
  const connection = await resolver.resolveConnectedSubject({
    provider: "gmail",
    providerInstance: "gmail.google.com",
    providerSubjectCandidates
  });
  if (!connection) throw new GmailCaptureServiceError("account_not_connected");
  z.uuid().parse(connection.ownerId);
  z.uuid().parse(connection.connectionId);
  z.uuid().parse(connection.providerSubjectId);
  if (connection.health !== "healthy" || connection.state !== null) {
    throw new GmailCaptureServiceError("permission_required");
  }
  if (!exactBaseGrant(connection.grantedScopes)) {
    throw new GmailCaptureServiceError("permission_required");
  }
  return connection;
}

/**
 * Provider ingress orchestrator. It derives owner and connection exclusively
 * from the verified Google subject, then calls one owner-scoped application
 * command. No browser session, email label, card parameter, or copied message
 * identifier can supply authority.
 */
export function createGmailCaptureService(dependencies: GmailCaptureServiceDependencies) {
  const environment = dependencies.environment ?? process.env;
  const now = dependencies.now ?? (() => new Date());
  return {
    async capture(input: Readonly<{ authorizationHeader: string | null; body: unknown }>) {
      try {
        const config = resolveGmailIntegrationConfig(environment);
        if (!config.providerEnabled || !config.captureEnabled || !config.appsScript) {
          throw new GmailCaptureServiceError("unavailable");
        }
        const request = parseGmailAppsScriptCaptureRequestV1(input.body);
        if (request.platform !== "WEB") {
          throw new GmailCaptureServiceError("unavailable");
        }
        const occurredAt = now();
        const identity = await verifyGmailAppsScriptIdentityTokenV1({
          token: bearerToken(input.authorizationHeader),
          expectedAudience: config.appsScript.audience,
          now: occurredAt,
          tokenAuthority: dependencies.tokenAuthority
        });
        if (!config.secrets) throw new GmailCaptureServiceError("unavailable");
        const providerSubjectCandidates = gmailIdentityHashCandidates(
          "provider_subject",
          identity.subject,
          config.secrets.identityKeys
        );
        const connection = await mappedConnection(
          dependencies.connections,
          providerSubjectCandidates
        );
        const rollout = resolveGmailRolloutState(environment, connection.ownerId);
        if (!rollout.captureAvailable) throw new GmailCaptureServiceError("unavailable");
        await dependencies.enforceOwnerRateLimit?.(connection.ownerId);
        const result = await dependencies.application.captureCurrentMessage({
          ownerId: connection.ownerId,
          connectionId: connection.connectionId,
          providerSubjectId: connection.providerSubjectId,
          interactionId: request.interactionId,
          platform: request.platform,
          messageId: request.message.messageId,
          threadId: request.message.threadId,
          subject: request.message.subject,
          title: request.message.title,
          replyTo: request.message.replyTo,
          rfcMessageId: request.message.rfcMessageId,
          references: request.message.references,
          externalUrl: request.message.externalUrl,
          capturedAt: occurredAt.toISOString(),
          providerVersion: "gmail-apps-script-v1",
          destination: request.destination
        });
        return gmailAppsScriptCaptureResultSchemaV1.parse(result);
      } catch (error) {
        return mapContractError(error);
      }
    }
  };
}

export type GmailCaptureService = ReturnType<typeof createGmailCaptureService>;
