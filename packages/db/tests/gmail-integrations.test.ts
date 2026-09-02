import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import {
  createGmailIntegrationConnectionRepository,
  GMAIL_CONNECTION_BASE_SCOPES,
  GMAIL_DRAFT_SCOPE,
  GMAIL_PROVIDER,
  GMAIL_PROVIDER_INSTANCE,
  GmailProviderSubjectConnectionResolutionError,
  gmailIntegrationConnectionProviderConfig,
  normalizeGmailConnectionScopes,
  type Database
} from "../src";

function resolverDatabase(rows: readonly Record<string, unknown>[]) {
  let whereQuery: { sql: string; params: unknown[] } | undefined;
  const database = {
    select: () => ({
      from: () => ({
        innerJoin: () => ({
          where: (condition: Parameters<PgDialect["sqlToQuery"]>[0]) => {
            whereQuery = new PgDialect().sqlToQuery(condition);
            return { limit: async () => rows };
          }
        })
      })
    })
  } as unknown as Database;
  return { database, whereQuery: () => whereQuery };
}

describe("Gmail integration connection contract", () => {
  it("keeps capture and identity scopes as the exact base bundle", () => {
    expect(GMAIL_CONNECTION_BASE_SCOPES).toEqual([
      "openid",
      "https://www.googleapis.com/auth/userinfo.email",
      "https://www.googleapis.com/auth/gmail.addons.execute",
      "https://www.googleapis.com/auth/gmail.addons.current.message.metadata"
    ]);
    expect(normalizeGmailConnectionScopes([...GMAIL_CONNECTION_BASE_SCOPES].reverse())).toEqual(
      GMAIL_CONNECTION_BASE_SCOPES
    );
  });

  it("adds restricted compose authority only when it was explicitly granted", () => {
    expect(
      normalizeGmailConnectionScopes([GMAIL_DRAFT_SCOPE, ...GMAIL_CONNECTION_BASE_SCOPES])
    ).toEqual([...GMAIL_CONNECTION_BASE_SCOPES, GMAIL_DRAFT_SCOPE]);
    expect(normalizeGmailConnectionScopes(GMAIL_CONNECTION_BASE_SCOPES)).not.toContain(
      GMAIL_DRAFT_SCOPE
    );
  });

  it.each([
    [
      "mailbox read",
      [...GMAIL_CONNECTION_BASE_SCOPES, "https://www.googleapis.com/auth/gmail.readonly"]
    ],
    ["message body", GMAIL_CONNECTION_BASE_SCOPES.slice(0, -1)],
    ["duplicate", [...GMAIL_CONNECTION_BASE_SCOPES, GMAIL_CONNECTION_BASE_SCOPES[0]]]
  ])("rejects a widened or malformed %s permission bundle", (_label, scopes) => {
    expect(() => normalizeGmailConnectionScopes(scopes)).toThrow();
  });

  it("binds the generic connection repository to the canonical Gmail provider instance", () => {
    expect(gmailIntegrationConnectionProviderConfig.provider).toBe(GMAIL_PROVIDER);
    expect(
      gmailIntegrationConnectionProviderConfig.providerInstanceSchema.parse(GMAIL_PROVIDER_INSTANCE)
    ).toBe(GMAIL_PROVIDER_INSTANCE);
    expect(() =>
      gmailIntegrationConnectionProviderConfig.providerInstanceSchema.parse(
        "https://accounts.google.com"
      )
    ).toThrow();
  });

  it("resolves verified subject hash candidates without accepting an owner selector", async () => {
    const row = {
      ownerId: "c1000000-0000-4000-8000-000000000001",
      connectionId: "c2000000-0000-4000-8000-000000000001",
      providerSubjectId: "c3000000-0000-4000-8000-000000000001",
      health: "healthy",
      state: null,
      grantedScopes: GMAIL_CONNECTION_BASE_SCOPES
    };
    const fake = resolverDatabase([row]);
    const repository = createGmailIntegrationConnectionRepository(fake.database);

    await expect(
      repository.resolveConnectionByProviderSubjectHashes([
        { hash: "a".repeat(64), keyVersion: "v2" },
        { hash: "b".repeat(64), keyVersion: "v1" }
      ])
    ).resolves.toEqual(row);
    expect(fake.whereQuery()?.params).toEqual(
      expect.arrayContaining([
        GMAIL_PROVIDER,
        GMAIL_PROVIDER_INSTANCE,
        "a".repeat(64),
        "b".repeat(64)
      ])
    );
    expect(fake.whereQuery()?.params).not.toContain(row.ownerId);
  });

  it("accepts every retained identity-key candidate supported by the Gmail keyring", async () => {
    const row = {
      ownerId: "c1000000-0000-4000-8000-000000000001",
      connectionId: "c2000000-0000-4000-8000-000000000001",
      providerSubjectId: "c3000000-0000-4000-8000-000000000001",
      health: "healthy",
      state: null,
      grantedScopes: GMAIL_CONNECTION_BASE_SCOPES
    };
    const candidates = Array.from({ length: 8 }, (_, index) => ({
      hash: index.toString(16).repeat(64),
      keyVersion: `v${index + 1}`
    }));
    const repository = createGmailIntegrationConnectionRepository(resolverDatabase([row]).database);

    await expect(repository.resolveConnectionByProviderSubjectHashes(candidates)).resolves.toEqual(
      row
    );
    await expect(
      repository.resolveConnectionByProviderSubjectHashes([
        ...candidates,
        { hash: "f".repeat(64), keyVersion: "v9" }
      ])
    ).rejects.toThrow();
  });

  it("fails closed when a verified subject resolves to zero or multiple connections", async () => {
    const candidate = [{ hash: "a".repeat(64), keyVersion: "v1" }] as const;
    const missing = createGmailIntegrationConnectionRepository(resolverDatabase([]).database);
    await expect(missing.resolveConnectionByProviderSubjectHashes(candidate)).rejects.toEqual(
      new GmailProviderSubjectConnectionResolutionError("not_found")
    );

    const ambiguous = createGmailIntegrationConnectionRepository(
      resolverDatabase([{ ownerId: "owner-one" }, { ownerId: "owner-two" }]).database
    );
    await expect(ambiguous.resolveConnectionByProviderSubjectHashes(candidate)).rejects.toEqual(
      new GmailProviderSubjectConnectionResolutionError("ambiguous")
    );
  });
});
