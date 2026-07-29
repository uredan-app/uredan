import { and, desc, eq, isNull } from "drizzle-orm";

import type { Database } from "../client";
import { getDb } from "../client";
import { mcpOAuthGrants, type McpOAuthGrant } from "../schema";

const DIGEST_PATTERN = /^[a-f0-9]{64}$/;
const SCOPE_PATTERN = /^[a-z][a-z0-9:._-]{0,99}$/;

export interface RegisterOrTouchMcpOAuthGrantInput {
  tokenSubjectHash: string;
  clientId: string;
  sessionIdHash: string;
  scopes: readonly string[];
  now?: Date;
}

export interface ListMcpOAuthGrantsInput {
  includeRevoked?: boolean;
}

export class McpOAuthGrantRejectedError extends Error {
  constructor() {
    super("The MCP authorization grant is revoked or does not match the verified token.");
    this.name = "McpOAuthGrantRejectedError";
  }
}

function requireDigest(value: string, label: string): string {
  if (!DIGEST_PATTERN.test(value)) {
    throw new RangeError(`${label} must be a lowercase 64-character digest.`);
  }
  return value;
}

function requireClientId(value: string): string {
  if (value !== value.trim() || value.length < 1 || value.length > 512) {
    throw new RangeError("MCP OAuth client ID must contain between 1 and 512 characters.");
  }
  return value;
}

function normalizeScopes(scopes: readonly string[]): string[] {
  const normalized = [...new Set(scopes)].sort();
  if (
    normalized.length < 1 ||
    normalized.length > 32 ||
    normalized.some((scope) => !SCOPE_PATTERN.test(scope))
  ) {
    throw new RangeError("MCP OAuth scopes must contain between 1 and 32 valid scope names.");
  }
  return normalized;
}

export function createMcpOAuthGrantRepository(database: Database = getDb()) {
  return {
    /**
     * Registers the first verified token use or advances an existing active
     * grant. A revoked or identity-mismatched session never gets reactivated.
     */
    async registerOrTouch(
      ownerId: string,
      input: RegisterOrTouchMcpOAuthGrantInput
    ): Promise<McpOAuthGrant> {
      const tokenSubjectHash = requireDigest(input.tokenSubjectHash, "MCP token subject hash");
      const clientId = requireClientId(input.clientId);
      const sessionIdHash = requireDigest(input.sessionIdHash, "MCP session ID hash");
      const scopes = normalizeScopes(input.scopes);
      const now = input.now ?? new Date();

      const [grant] = await database
        .insert(mcpOAuthGrants)
        .values({
          ownerId,
          tokenSubjectHash,
          clientId,
          sessionIdHash,
          scopes,
          connectedAt: now,
          lastUsedAt: now,
          updatedAt: now
        })
        .onConflictDoUpdate({
          target: [mcpOAuthGrants.ownerId, mcpOAuthGrants.sessionIdHash],
          set: {
            scopes,
            lastUsedAt: now,
            updatedAt: now
          },
          setWhere: and(
            eq(mcpOAuthGrants.ownerId, ownerId),
            eq(mcpOAuthGrants.tokenSubjectHash, tokenSubjectHash),
            eq(mcpOAuthGrants.clientId, clientId),
            isNull(mcpOAuthGrants.revokedAt)
          )
        })
        .returning();

      if (!grant) {
        throw new McpOAuthGrantRejectedError();
      }
      return grant;
    },

    async getActiveBySession(
      ownerId: string,
      sessionIdHash: string
    ): Promise<McpOAuthGrant | null> {
      const [grant] = await database
        .select()
        .from(mcpOAuthGrants)
        .where(
          and(
            eq(mcpOAuthGrants.ownerId, ownerId),
            eq(mcpOAuthGrants.sessionIdHash, requireDigest(sessionIdHash, "MCP session ID hash")),
            isNull(mcpOAuthGrants.revokedAt)
          )
        )
        .limit(1);

      return grant ?? null;
    },

    async list(ownerId: string, input: ListMcpOAuthGrantsInput = {}): Promise<McpOAuthGrant[]> {
      return database
        .select()
        .from(mcpOAuthGrants)
        .where(
          input.includeRevoked
            ? eq(mcpOAuthGrants.ownerId, ownerId)
            : and(eq(mcpOAuthGrants.ownerId, ownerId), isNull(mcpOAuthGrants.revokedAt))
        )
        .orderBy(desc(mcpOAuthGrants.connectedAt), desc(mcpOAuthGrants.id));
    },

    async revoke(
      ownerId: string,
      grantId: string,
      now = new Date()
    ): Promise<McpOAuthGrant | null> {
      const [grant] = await database
        .update(mcpOAuthGrants)
        .set({ revokedAt: now, updatedAt: now })
        .where(
          and(
            eq(mcpOAuthGrants.ownerId, ownerId),
            eq(mcpOAuthGrants.id, grantId),
            isNull(mcpOAuthGrants.revokedAt)
          )
        )
        .returning();

      return grant ?? null;
    },

    async revokeByClient(ownerId: string, clientId: string, now = new Date()): Promise<number> {
      const revoked = await database
        .update(mcpOAuthGrants)
        .set({ revokedAt: now, updatedAt: now })
        .where(
          and(
            eq(mcpOAuthGrants.ownerId, ownerId),
            eq(mcpOAuthGrants.clientId, requireClientId(clientId)),
            isNull(mcpOAuthGrants.revokedAt)
          )
        )
        .returning({ id: mcpOAuthGrants.id });

      return revoked.length;
    },

    async revokeBySession(
      ownerId: string,
      sessionIdHash: string,
      now = new Date()
    ): Promise<McpOAuthGrant | null> {
      const [grant] = await database
        .update(mcpOAuthGrants)
        .set({ revokedAt: now, updatedAt: now })
        .where(
          and(
            eq(mcpOAuthGrants.ownerId, ownerId),
            eq(mcpOAuthGrants.sessionIdHash, requireDigest(sessionIdHash, "MCP session ID hash")),
            isNull(mcpOAuthGrants.revokedAt)
          )
        )
        .returning();

      return grant ?? null;
    },

    async revokeAll(ownerId: string, now = new Date()): Promise<number> {
      const revoked = await database
        .update(mcpOAuthGrants)
        .set({ revokedAt: now, updatedAt: now })
        .where(and(eq(mcpOAuthGrants.ownerId, ownerId), isNull(mcpOAuthGrants.revokedAt)))
        .returning({ id: mcpOAuthGrants.id });

      return revoked.length;
    }
  };
}

export type McpOAuthGrantRepository = ReturnType<typeof createMcpOAuthGrantRepository>;
