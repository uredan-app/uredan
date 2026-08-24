import { describe, expect, it, vi } from "vitest";

import {
  SourceLinkTransitionAuditError,
  assertSourceLinkTransitionInventoryClean,
  auditSourceLinkTransition,
  auditSourceLinkTransitionOnClient,
  isExpectedSourceLinkTransitionStartingShape,
  sourceLinkTransitionAuditCountKeys,
  sourceLinkTransitionInventorySummary
} from "../scripts/audit-source-link-transition.mjs";

const exactShape = {
  linkTableCount: 1,
  linkRequiredCoreColumnCount: 8,
  linkRequiredSnapshotColumnCount: 9,
  linkItemIdWithoutDefaultCount: 1,
  linkNullableCompatibilityColumnCount: 8,
  linkPrimaryKeyConstraintCount: 1,
  linkOwnerIdUniqueConstraintCount: 1,
  legacyLinkUniqueConstraintCount: 2,
  linkOwnerCascadeForeignKeyCount: 1,
  linkTaskCascadeForeignKeyCount: 1,
  linkOwnerItemRestrictForeignKeyCount: 1,
  linkValidatedCheckConstraintCount: 3,
  externalItemTableCount: 1,
  externalItemRequiredCoreColumnCount: 6,
  externalItemNullableCanonicalColumnCount: 3,
  externalItemOwnerIdUniqueConstraintCount: 1,
  externalItemLegacyIdentityUniqueConstraintCount: 1,
  externalItemValidatedIdentityCheckConstraintCount: 3,
  externalItemNullableRepairAttemptColumnCount: 1,
  linkNullableSourceIdentityDigestColumnCount: 1,
  sourceIdentityDigestColumnCount: 1
};

const noBlockers = Object.fromEntries(sourceLinkTransitionAuditCountKeys.map((key) => [key, 0]));

function fakeClient({ shape = exactShape, blockers = noBlockers } = {}) {
  const queries = [];
  return {
    queries,
    connect: vi.fn(async () => undefined),
    end: vi.fn(async () => undefined),
    query: vi.fn(async (text, values) => {
      queries.push({ text, values });
      if (text.includes("source_link_transition_shape")) return { rows: [shape] };
      if (text.includes("source_link_transition_blockers")) return { rows: [blockers] };
      return { rows: [] };
    })
  };
}

describe("source-link transition audit", () => {
  it("accepts only the exact reviewed starting shape", () => {
    expect(isExpectedSourceLinkTransitionStartingShape(exactShape)).toBe(true);

    for (const [key, count] of Object.entries(exactShape)) {
      expect(isExpectedSourceLinkTransitionStartingShape({ ...exactShape, [key]: count - 1 })).toBe(
        false
      );
    }
    expect(
      isExpectedSourceLinkTransitionStartingShape({ ...exactShape, linkTableCount: "1" })
    ).toBe(false);
  });

  it("returns a deeply frozen deterministic digest inventory summary", () => {
    const summary = sourceLinkTransitionInventorySummary(exactShape, noBlockers);

    expect(summary).toEqual({
      phase: "digest_inventory",
      inventoryClean: true,
      shape: exactShape,
      blockers: noBlockers
    });
    expect(Object.keys(summary.blockers)).toEqual(sourceLinkTransitionAuditCountKeys);
    expect(Object.isFrozen(summary)).toBe(true);
    expect(Object.isFrozen(summary.shape)).toBe(true);
    expect(Object.isFrozen(summary.blockers)).toBe(true);
    expect(() => assertSourceLinkTransitionInventoryClean(summary)).not.toThrow();
  });

  it("uses one static error for a shape mismatch or any nonzero blocker", () => {
    const blocked = sourceLinkTransitionInventorySummary(exactShape, {
      ...noBlockers,
      detachedRows: 1
    });

    expect(() => assertSourceLinkTransitionInventoryClean(blocked)).toThrowError(
      new SourceLinkTransitionAuditError()
    );
    expect(blocked.inventoryClean).toBe(false);
    for (const key of sourceLinkTransitionAuditCountKeys) {
      expect(
        sourceLinkTransitionInventorySummary(exactShape, { ...noBlockers, [key]: 1 })
          .inventoryClean,
        key
      ).toBe(false);
    }
    expect(() =>
      sourceLinkTransitionInventorySummary(exactShape, {
        ...noBlockers,
        orphanedItemReferenceRows: -1
      })
    ).toThrowError("Source-link transition audit did not pass.");
  });

  it("validates an unpooled URL and audits inside a read-only repeatable-read transaction", async () => {
    const client = fakeClient();
    const logger = { log: vi.fn() };
    const createClient = vi.fn(() => client);

    const summary = await auditSourceLinkTransition({
      databaseUrl: "postgresql://uredan:secret@db.example.test/uredan",
      createClient,
      logger,
      environment: {
        UREDAN_MIGRATION_STATEMENT_TIMEOUT: "2min",
        UREDAN_MIGRATION_IDLE_TRANSACTION_TIMEOUT: "30s"
      }
    });

    expect(summary).toMatchObject({ phase: "digest_inventory", inventoryClean: true });
    expect(createClient).toHaveBeenCalledWith({
      application_name: "uredan-source-link-transition-audit",
      connectionString: "postgresql://uredan:secret@db.example.test/uredan"
    });
    expect(client.queries[0]).toEqual({
      text: "begin transaction isolation level repeatable read read only",
      values: undefined
    });
    expect(client.queries.map(({ text }) => text)).toEqual(
      expect.arrayContaining([
        "select pg_catalog.set_config('search_path', 'pg_catalog, public', true)",
        "select pg_catalog.set_config('quote_all_identifiers', 'off', true)",
        expect.stringContaining("source_link_transition_shape"),
        expect.stringContaining("source_link_transition_blockers"),
        "commit"
      ])
    );
    const auditSql = client.queries.map(({ text }) => text).join("\n");
    const blockerSql = client.queries.find(({ text }) =>
      text.includes("source_link_transition_blockers")
    )?.text;
    expect(auditSql).not.toMatch(/select\s+\*/i);
    expect(blockerSql).toContain("uredan-source-identity-v1");
    expect(blockerSql).toContain("pg_catalog.sha256");
    expect(blockerSql).toContain("pg_catalog.convert_to");
    expect(blockerSql).toContain("pg_catalog.to_json");
    expect(auditSql).toContain("identity_repair_attempted_at");
    expect(blockerSql).toContain('as "invalidLinkChronologyRows"');
    expect(blockerSql).toContain('as "incompleteSourceLinkIdentityRows"');
    expect(blockerSql).toContain('as "canonicalExternalItemLegacyMismatchRows"');
    expect(blockerSql).toContain("provider_instance <> 'github.com'");
    expect(blockerSql).toContain("provider_resource_id <> item_node_id");
    expect(blockerSql).not.toContain("json_build_array");
    expect(blockerSql).not.toMatch(/\b(?:title|external_url|repository_owner|repository_name)\b/i);
    expect(logger.log).toHaveBeenCalledWith(JSON.stringify(summary));
    expect(client.end).toHaveBeenCalledOnce();
  });

  it("can audit on a caller-owned locked session without closing it", async () => {
    const client = fakeClient();
    const summary = await auditSourceLinkTransitionOnClient(client, {
      environment: {
        UREDAN_MIGRATION_STATEMENT_TIMEOUT: "2min",
        UREDAN_MIGRATION_IDLE_TRANSACTION_TIMEOUT: "30s"
      },
      logger: { log: vi.fn() }
    });

    expect(summary).toMatchObject({ phase: "digest_inventory", inventoryClean: true });
    expect(client.connect).not.toHaveBeenCalled();
    expect(client.end).not.toHaveBeenCalled();
    expect(client.queries[0]?.text).toBe(
      "begin transaction isolation level repeatable read read only"
    );
    expect(client.queries.at(-1)?.text).toBe("commit");
  });

  it("rolls back and emits no identifier or content when aggregate blockers remain", async () => {
    const client = fakeClient({
      blockers: { ...noBlockers, activeExactIdentityCollisionGroups: 2 }
    });
    const logger = { log: vi.fn() };

    await expect(
      auditSourceLinkTransition({
        databaseUrl: "postgresql://uredan:secret@db.example.test/uredan",
        createClient: () => client,
        logger
      })
    ).rejects.toEqual(new SourceLinkTransitionAuditError());

    expect(client.queries.at(-1)?.text).toBe("rollback");
    const output = logger.log.mock.calls.flat().join("\n");
    expect(output).toContain('"activeExactIdentityCollisionGroups":2');
    expect(output).not.toMatch(
      /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|https?:|secret|title|notes/i
    );
    expect(client.end).toHaveBeenCalledOnce();
  });

  it("fails closed on shape drift before querying transition data", async () => {
    const client = fakeClient({
      shape: { ...exactShape, linkOwnerItemRestrictForeignKeyCount: 0 }
    });
    const logger = { log: vi.fn() };

    await expect(
      auditSourceLinkTransition({
        databaseUrl: "postgresql://uredan:secret@db.example.test/uredan",
        createClient: () => client,
        logger
      })
    ).rejects.toMatchObject({
      name: "SourceLinkTransitionAuditError",
      code: "source_link_transition_not_ready",
      message: "Source-link transition audit did not pass."
    });

    expect(client.queries.map(({ text }) => text)).not.toEqual(
      expect.arrayContaining([expect.stringContaining("source_link_transition_blockers")])
    );
    expect(client.queries.at(-1)?.text).toBe("rollback");
    expect(logger.log).not.toHaveBeenCalled();
  });

  it("wraps connection and cleanup failures in the static audit error", async () => {
    const connectionFailureClient = fakeClient();
    connectionFailureClient.connect.mockRejectedValueOnce(new Error("driver included a secret"));

    await expect(
      auditSourceLinkTransition({
        databaseUrl: "postgresql://uredan:secret@db.example.test/uredan",
        createClient: () => connectionFailureClient,
        logger: { log: vi.fn() }
      })
    ).rejects.toEqual(new SourceLinkTransitionAuditError());
    expect(connectionFailureClient.end).toHaveBeenCalledOnce();

    const cleanupFailureClient = fakeClient();
    cleanupFailureClient.end.mockRejectedValueOnce(new Error("driver included a secret"));
    await expect(
      auditSourceLinkTransition({
        databaseUrl: "postgresql://uredan:secret@db.example.test/uredan",
        createClient: () => cleanupFailureClient,
        logger: { log: vi.fn() }
      })
    ).rejects.toEqual(new SourceLinkTransitionAuditError());
  });
});
