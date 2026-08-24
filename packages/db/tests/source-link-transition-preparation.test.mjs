import { describe, expect, it, vi } from "vitest";

import { sourceLinkTransitionAuditCountKeys } from "../scripts/audit-source-link-transition.mjs";
import {
  SourceLinkTransitionPreparationError,
  isExpectedSourceLinkTransitionCheck,
  isExpectedSourceLinkTransitionIndexDefinition,
  isReadySourceLinkTransitionIndex,
  isRecoverableSourceLinkTransitionIndex,
  prepareSourceLinkTransition,
  sourceLinkTransitionChecks,
  sourceLinkTransitionIndexes
} from "../scripts/prepare-source-link-transition.mjs";

const databaseUrl = "postgresql://uredan:database-secret@db.example.test/uredan";

const exactAuditShape = Object.freeze({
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
});

const noAuditBlockers = Object.freeze(
  Object.fromEntries(sourceLinkTransitionAuditCountKeys.map((key) => [key, 0]))
);

function exactIndexRow(definition, overrides = {}) {
  return {
    name: definition.name,
    indexSchema: "public",
    relationKind: "i",
    relationPersistence: "p",
    tableSchema: "public",
    tableName: "task_external_work_links",
    tableKind: "r",
    accessMethod: "btree",
    isUnique: definition.unique,
    isValid: true,
    isReady: true,
    isLive: true,
    isPrimary: false,
    isExclusion: false,
    nullsNotDistinct: false,
    checkXmin: false,
    keyCount: definition.columns.length,
    attributeCount: definition.columns.length,
    hasExpressions: false,
    predicate: definition.predicate,
    columns: [...definition.columns],
    opclasses: [...definition.opclasses],
    sortOptions: definition.columns.map(() => 0),
    options: [],
    tablespaceOid: 0,
    constraintCount: 0,
    ...overrides
  };
}

function exactCheckRow(definition, overrides = {}) {
  return {
    name: definition.name,
    tableSchema: "public",
    tableName: "task_external_work_links",
    tableKind: "r",
    constraintType: "c",
    isValidated: true,
    isDeferrable: false,
    isDeferred: false,
    isLocal: true,
    inheritanceCount: 0,
    hasNoParent: true,
    noInherit: false,
    expressionSha256: definition.expressionSha256,
    ...overrides
  };
}

function createLogger() {
  return { log: vi.fn(), warn: vi.fn() };
}

function isPreparationDdl(text) {
  return /^\s*(?:(?:create|drop)\s+(?:unique\s+)?index|alter\s+table)\b/i.test(text);
}

function fakePreparationClient(options = {}) {
  const queries = [];
  const indexes = new Map((options.indexRows ?? []).map((row) => [row.name, structuredClone(row)]));
  const checks = new Map((options.checkRows ?? []).map((row) => [row.name, structuredClone(row)]));
  const advisoryLockResults = [...(options.advisoryLockResults ?? [true])];

  const client = {
    queries,
    indexes,
    checks,
    connect: vi.fn(async () => {
      if (options.connectError) throw options.connectError;
    }),
    end: vi.fn(async () => {
      if (options.endError) throw options.endError;
    }),
    query: vi.fn(async (text, values) => {
      queries.push({ text, values });
      const override = await options.queryHook?.({ client, text, values });
      if (override !== undefined) return override;

      if (text === "select pg_catalog.pg_try_advisory_lock($1, $2) as acquired") {
        return { rows: [{ acquired: advisoryLockResults.shift() ?? false }] };
      }
      if (text === "select pg_catalog.pg_advisory_unlock($1, $2) as released") {
        if (options.unlockError) throw options.unlockError;
        return { rows: [{ released: options.advisoryUnlockResult ?? true }] };
      }
      if (text.includes("source_link_transition_shape")) {
        return { rows: [options.auditShape ?? exactAuditShape] };
      }
      if (text.includes("source_link_transition_blockers")) {
        return { rows: [options.auditBlockers ?? noAuditBlockers] };
      }
      if (text.includes("source_link_transition_index_shape")) {
        const row = indexes.get(values[0]);
        return { rows: row ? [structuredClone(row)] : [] };
      }
      if (text.includes("source_link_transition_check_shape")) {
        const row = checks.get(values[0]);
        return { rows: row ? [structuredClone(row)] : [] };
      }

      const normalized = text.trim();
      const indexDefinition = sourceLinkTransitionIndexes.find(({ name }) =>
        normalized.includes(`"${name}"`)
      );
      if (/^create\s+(?:unique\s+)?index\s+concurrently\b/i.test(normalized)) {
        if (!indexDefinition) throw new Error("Unexpected test index creation.");
        indexes.set(indexDefinition.name, exactIndexRow(indexDefinition));
        return { rows: [] };
      }
      if (/^drop\s+index\s+concurrently\b/i.test(normalized)) {
        if (!indexDefinition) throw new Error("Unexpected test index recovery.");
        indexes.delete(indexDefinition.name);
        return { rows: [] };
      }

      const checkDefinition = sourceLinkTransitionChecks.find(({ name }) =>
        normalized.includes(`"${name}"`)
      );
      if (/^alter\s+table\b[\s\S]*\badd\s+constraint\b/i.test(normalized)) {
        if (!checkDefinition) throw new Error("Unexpected test constraint addition.");
        checks.set(checkDefinition.name, exactCheckRow(checkDefinition, { isValidated: false }));
        return { rows: [] };
      }
      if (/^alter\s+table\b[\s\S]*\bvalidate\s+constraint\b/i.test(normalized)) {
        if (!checkDefinition) throw new Error("Unexpected test constraint validation.");
        checks.set(checkDefinition.name, exactCheckRow(checkDefinition, { isValidated: true }));
        return { rows: [] };
      }

      return { rows: [] };
    })
  };

  return client;
}

function preparationOptions(client, logger = createLogger(), overrides = {}) {
  return {
    databaseUrl,
    createClient: vi.fn(() => client),
    environment: {},
    logger,
    wait: vi.fn(async () => undefined),
    ...overrides
  };
}

describe("source-link transition preparation catalog matching", () => {
  it("accepts only the exact reviewed index definitions", () => {
    for (const definition of sourceLinkTransitionIndexes) {
      const exact = exactIndexRow(definition);
      expect(isExpectedSourceLinkTransitionIndexDefinition(exact), definition.name).toBe(true);

      const mutations = [
        { name: `${definition.name}_other` },
        { indexSchema: "private" },
        { relationKind: "I" },
        { relationPersistence: "u" },
        { tableSchema: "private" },
        { tableName: "tasks" },
        { tableKind: "p" },
        { accessMethod: "hash" },
        { isUnique: !definition.unique },
        { isPrimary: true },
        { isExclusion: true },
        { nullsNotDistinct: true },
        { checkXmin: true },
        { keyCount: definition.columns.length + 1 },
        { attributeCount: definition.columns.length + 1 },
        { hasExpressions: true },
        { predicate: definition.predicate === null ? "(state = 'active'::text)" : null },
        { columns: [...definition.columns, "version"] },
        { opclasses: definition.opclasses.map(() => "text_pattern_ops") },
        { sortOptions: definition.columns.map(() => 1) },
        { options: ["fillfactor=80"] },
        { tablespaceOid: 42 },
        { constraintCount: 1 }
      ];

      for (const mutation of mutations) {
        expect(
          isExpectedSourceLinkTransitionIndexDefinition({ ...exact, ...mutation }),
          `${definition.name}: ${Object.keys(mutation)[0]}`
        ).toBe(false);
      }
    }
  });

  it("distinguishes a ready index from the one exact recoverable interrupted shape", () => {
    for (const definition of sourceLinkTransitionIndexes) {
      const exact = exactIndexRow(definition);
      expect(isReadySourceLinkTransitionIndex(exact)).toBe(true);
      expect(isRecoverableSourceLinkTransitionIndex(exact)).toBe(false);

      for (const isReady of [false, true]) {
        for (const isLive of [false, true]) {
          const interrupted = { ...exact, isValid: false, isReady, isLive };
          expect(isReadySourceLinkTransitionIndex(interrupted)).toBe(false);
          expect(isRecoverableSourceLinkTransitionIndex(interrupted)).toBe(true);
        }
      }

      for (const unsafe of [
        { ...exact, isValid: true, isReady: false },
        { ...exact, isValid: false, isReady: false, isLive: null },
        { ...exact, isValid: false, isReady: null },
        { ...exact, isValid: false, tableName: "tasks" }
      ]) {
        expect(isReadySourceLinkTransitionIndex(unsafe)).toBe(false);
        expect(isRecoverableSourceLinkTransitionIndex(unsafe)).toBe(false);
      }
    }
  });

  it("accepts validated and not-valid forms of only the exact reviewed CHECK expressions", () => {
    for (const definition of sourceLinkTransitionChecks) {
      const exact = exactCheckRow(definition);
      expect(isExpectedSourceLinkTransitionCheck(exact), definition.name).toBe(true);
      expect(isExpectedSourceLinkTransitionCheck({ ...exact, isValidated: false })).toBe(true);

      for (const mutation of [
        { name: `${definition.name}_other` },
        { tableSchema: "private" },
        { tableName: "tasks" },
        { tableKind: "p" },
        { constraintType: "u" },
        { isValidated: null },
        { isDeferrable: true },
        { isDeferred: true },
        { isLocal: false },
        { inheritanceCount: 1 },
        { hasNoParent: false },
        { noInherit: true },
        { expressionSha256: "0".repeat(64) }
      ]) {
        expect(
          isExpectedSourceLinkTransitionCheck({ ...exact, ...mutation }),
          `${definition.name}: ${Object.keys(mutation)[0]}`
        ).toBe(false);
      }
    }
  });
});

describe("source-link transition online preparation", () => {
  it("creates all absent objects, validates the CHECKs, and returns a frozen safe summary", async () => {
    const client = fakePreparationClient();
    const logger = createLogger();
    const options = preparationOptions(client, logger);

    const summary = await prepareSourceLinkTransition(options);

    expect(summary).toEqual({
      phase: "online_preparation",
      prepared: true,
      indexes: sourceLinkTransitionIndexes.map(({ name }) => name),
      checks: sourceLinkTransitionChecks.map(({ name }) => name)
    });
    expect(Object.isFrozen(summary)).toBe(true);
    expect(Object.isFrozen(summary.indexes)).toBe(true);
    expect(Object.isFrozen(summary.checks)).toBe(true);
    expect(options.createClient).toHaveBeenCalledWith({
      application_name: "uredan-source-link-transition-preparation",
      connectionString: databaseUrl
    });
    expect(
      client.queries.some(
        ({ text }) => text === "select pg_catalog.set_config('default_tablespace', '', false)"
      )
    ).toBe(true);

    for (const definition of sourceLinkTransitionIndexes) {
      expect(isReadySourceLinkTransitionIndex(client.indexes.get(definition.name))).toBe(true);
    }
    for (const definition of sourceLinkTransitionChecks) {
      expect(client.checks.get(definition.name)?.isValidated).toBe(true);
    }

    const ddl = client.queries.filter(({ text }) => isPreparationDdl(text)).map(({ text }) => text);
    expect(ddl.filter((text) => /^\s*create\b/i.test(text))).toHaveLength(3);
    expect(ddl.filter((text) => /\badd\s+constraint\b/i.test(text))).toHaveLength(2);
    expect(ddl.filter((text) => /\bvalidate\s+constraint\b/i.test(text))).toHaveLength(2);
    expect(ddl.slice(0, 3).every((text) => /index\s+concurrently/i.test(text))).toBe(true);
    expect(ddl.slice(3, 5).every((text) => /not\s+valid\s*$/i.test(text.trim()))).toBe(true);
    expect(client.queries.at(-1)?.text).toBe(
      "select pg_catalog.pg_advisory_unlock($1, $2) as released"
    );
    expect(client.end).toHaveBeenCalledOnce();
    expect(logger.log).toHaveBeenCalledWith(JSON.stringify(summary));
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("adopts an already prepared exact catalog without executing DDL", async () => {
    const client = fakePreparationClient({
      indexRows: sourceLinkTransitionIndexes.map((definition) => exactIndexRow(definition)),
      checkRows: sourceLinkTransitionChecks.map((definition) => exactCheckRow(definition))
    });
    const logger = createLogger();

    await expect(
      prepareSourceLinkTransition(preparationOptions(client, logger))
    ).resolves.toMatchObject({ prepared: true });

    expect(client.queries.filter(({ text }) => isPreparationDdl(text))).toEqual([]);
    const preparationLog = logger.log.mock.calls
      .flat()
      .filter((entry) => entry.includes('"phase":"online_preparation"'))
      .map((entry) => JSON.parse(entry));
    expect(preparationLog.filter(({ outcome }) => outcome === "verified")).toHaveLength(5);
    expect(preparationLog.filter(({ outcome }) => outcome === "adopted")).toHaveLength(2);
    expect(client.end).toHaveBeenCalledOnce();
  });

  it("drops and rebuilds only an exact invalid interrupted index", async () => {
    const [interrupted, ...ready] = sourceLinkTransitionIndexes;
    const client = fakePreparationClient({
      indexRows: [
        exactIndexRow(interrupted, { isValid: false, isReady: false }),
        ...ready.map((definition) => exactIndexRow(definition))
      ],
      checkRows: sourceLinkTransitionChecks.map((definition) => exactCheckRow(definition))
    });
    const logger = createLogger();

    await expect(
      prepareSourceLinkTransition(preparationOptions(client, logger))
    ).resolves.toMatchObject({ prepared: true });

    const ddl = client.queries.filter(({ text }) => isPreparationDdl(text)).map(({ text }) => text);
    expect(ddl).toHaveLength(2);
    expect(ddl[0]).toBe(`drop index concurrently "public"."${interrupted.name}"`);
    expect(ddl[1]).toBe(interrupted.createSql);
    expect(logger.log).toHaveBeenCalledWith(
      JSON.stringify({
        phase: "online_preparation",
        object: interrupted.name,
        outcome: "recovered"
      })
    );
    expect(isReadySourceLinkTransitionIndex(client.indexes.get(interrupted.name))).toBe(true);
  });

  it("preflights every named object before any DDL and refuses a same-named shape mismatch", async () => {
    const recoverable = exactIndexRow(sourceLinkTransitionIndexes[0], {
      isValid: false,
      isReady: false
    });
    const wrongLastCheck = exactCheckRow(sourceLinkTransitionChecks.at(-1), {
      expressionSha256: "0".repeat(64)
    });
    const client = fakePreparationClient({
      indexRows: [recoverable],
      checkRows: [wrongLastCheck]
    });

    await expect(prepareSourceLinkTransition(preparationOptions(client))).rejects.toEqual(
      new SourceLinkTransitionPreparationError()
    );

    const catalogReads = client.queries
      .filter(
        ({ text }) =>
          text.includes("source_link_transition_index_shape") ||
          text.includes("source_link_transition_check_shape")
      )
      .map(({ values }) => values[0]);
    expect(catalogReads).toEqual([
      ...sourceLinkTransitionIndexes.map(({ name }) => name),
      ...sourceLinkTransitionChecks.map(({ name }) => name)
    ]);
    expect(client.queries.filter(({ text }) => isPreparationDdl(text))).toEqual([]);
    expect(client.queries.at(-1)?.text).toBe(
      "select pg_catalog.pg_advisory_unlock($1, $2) as released"
    );
    expect(client.end).toHaveBeenCalledOnce();
  });

  it("wraps driver details in one static error and never logs identifiers, content, or secrets", async () => {
    const sensitiveDriverError = Object.assign(
      new Error(
        "owner 17435fb8-62f7-4dfd-87e0-5b39a7907a45 title Secret task at https://secret.test database-secret"
      ),
      { code: "XX000" }
    );
    const logger = createLogger();
    const client = fakePreparationClient({
      queryHook: ({ text }) => {
        if (/^\s*create\s+unique\s+index/i.test(text)) throw sensitiveDriverError;
      }
    });

    const error = await prepareSourceLinkTransition(preparationOptions(client, logger)).catch(
      (caught) => caught
    );

    expect(error).toMatchObject({
      name: "SourceLinkTransitionPreparationError",
      code: "source_link_transition_preparation_failed",
      message: "Source-link transition preparation did not complete."
    });
    const observableOutput = [
      error.name,
      error.code,
      error.message,
      ...logger.log.mock.calls.flat(),
      ...logger.warn.mock.calls.flat()
    ].join("\n");
    expect(observableOutput).not.toMatch(
      /17435fb8|secret\.test|database-secret|Secret task|owner\s+[0-9a-f-]{36}/i
    );
    expect(client.queries.at(-1)?.text).toBe(
      "select pg_catalog.pg_advisory_unlock($1, $2) as released"
    );
    expect(client.end).toHaveBeenCalledOnce();
  });

  it("retries a bounded DDL lock timeout without reacquiring or releasing the advisory lock early", async () => {
    let createAttempts = 0;
    const logger = createLogger();
    const client = fakePreparationClient({
      queryHook: ({ text }) => {
        if (/^\s*create\s+unique\s+index/i.test(text) && createAttempts++ === 0) {
          throw Object.assign(new Error("sensitive lock holder detail"), { code: "55P03" });
        }
      }
    });
    const wait = vi.fn(async () => undefined);

    await expect(
      prepareSourceLinkTransition(
        preparationOptions(client, logger, {
          environment: { UREDAN_MIGRATION_MAX_ATTEMPTS: "2" },
          wait
        })
      )
    ).resolves.toMatchObject({ prepared: true });

    expect(wait).toHaveBeenCalledExactlyOnceWith(5_000);
    expect(
      client.queries.filter(
        ({ text }) => text === "select pg_catalog.pg_try_advisory_lock($1, $2) as acquired"
      )
    ).toHaveLength(1);
    expect(
      client.queries.filter(
        ({ text }) => text === "select pg_catalog.pg_advisory_unlock($1, $2) as released"
      )
    ).toHaveLength(1);
    expect(logger.warn).toHaveBeenCalledWith(
      "Source-link preparation lock attempt 1 of 2 failed safely; retrying in 5000ms."
    );
    expect(logger.warn.mock.calls.flat().join("\n")).not.toContain("sensitive lock holder detail");
  });

  it("releases the advisory lock and closes after a post-lock audit failure", async () => {
    const blockerKey = sourceLinkTransitionAuditCountKeys[0];
    const client = fakePreparationClient({
      auditBlockers: { ...noAuditBlockers, [blockerKey]: 1 }
    });

    await expect(prepareSourceLinkTransition(preparationOptions(client))).rejects.toEqual(
      new SourceLinkTransitionPreparationError()
    );

    expect(client.queries.map(({ text }) => text)).toEqual(
      expect.arrayContaining([
        "rollback",
        "select pg_catalog.pg_advisory_unlock($1, $2) as released"
      ])
    );
    expect(client.queries.filter(({ text }) => isPreparationDdl(text))).toEqual([]);
    expect(client.end).toHaveBeenCalledOnce();
  });

  it("fails closed when a predecessor write dirties inventory during online preparation", async () => {
    let blockerReads = 0;
    const logger = createLogger();
    const client = fakePreparationClient({
      queryHook: ({ text }) => {
        if (!text.includes("source_link_transition_blockers")) return undefined;
        blockerReads += 1;
        return {
          rows: [
            blockerReads === 1
              ? noAuditBlockers
              : { ...noAuditBlockers, missingSourceIdentityDigestRows: 1 }
          ]
        };
      }
    });

    await expect(prepareSourceLinkTransition(preparationOptions(client, logger))).rejects.toEqual(
      new SourceLinkTransitionPreparationError()
    );

    expect(blockerReads).toBe(2);
    expect(client.queries.filter(({ text }) => isPreparationDdl(text))).toHaveLength(7);
    expect(logger.log.mock.calls.flat().some((entry) => entry.includes('"prepared":true'))).toBe(
      false
    );
    expect(client.queries.at(-1)?.text).toBe(
      "select pg_catalog.pg_advisory_unlock($1, $2) as released"
    );
    expect(client.end).toHaveBeenCalledOnce();
  });

  it("does not unlock an unacquired advisory lock, but still closes the client", async () => {
    let now = 0;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => now);
    const wait = vi.fn(async (milliseconds) => {
      now += milliseconds;
    });
    const client = fakePreparationClient({ advisoryLockResults: [false, false] });

    try {
      await expect(
        prepareSourceLinkTransition(
          preparationOptions(client, createLogger(), {
            environment: { UREDAN_MIGRATION_ADVISORY_LOCK_WAIT_MS: "1000" },
            wait
          })
        )
      ).rejects.toEqual(new SourceLinkTransitionPreparationError());
    } finally {
      nowSpy.mockRestore();
    }

    expect(wait).toHaveBeenCalledExactlyOnceWith(1_000);
    expect(
      client.queries.find(
        ({ text }) => text === "select pg_catalog.pg_advisory_unlock($1, $2) as released"
      )
    ).toBeUndefined();
    expect(client.end).toHaveBeenCalledOnce();
  });

  it("still closes after unlock failure and reports unlock or close failures statically", async () => {
    const readyIndexes = sourceLinkTransitionIndexes.map((definition) => exactIndexRow(definition));
    const readyChecks = sourceLinkTransitionChecks.map((definition) => exactCheckRow(definition));
    const unlockFailureClient = fakePreparationClient({
      indexRows: readyIndexes,
      checkRows: readyChecks,
      unlockError: new Error("database-secret unlock failure")
    });

    await expect(
      prepareSourceLinkTransition(preparationOptions(unlockFailureClient))
    ).rejects.toEqual(new SourceLinkTransitionPreparationError());
    expect(unlockFailureClient.end).toHaveBeenCalledOnce();

    const falseUnlockClient = fakePreparationClient({
      indexRows: readyIndexes,
      checkRows: readyChecks,
      advisoryUnlockResult: false
    });
    await expect(
      prepareSourceLinkTransition(preparationOptions(falseUnlockClient))
    ).rejects.toEqual(new SourceLinkTransitionPreparationError());
    expect(falseUnlockClient.end).toHaveBeenCalledOnce();

    const closeFailureClient = fakePreparationClient({
      indexRows: readyIndexes,
      checkRows: readyChecks,
      endError: new Error("database-secret close failure")
    });
    await expect(
      prepareSourceLinkTransition(preparationOptions(closeFailureClient))
    ).rejects.toEqual(new SourceLinkTransitionPreparationError());
    expect(
      closeFailureClient.queries.filter(
        ({ text }) => text === "select pg_catalog.pg_advisory_unlock($1, $2) as released"
      )
    ).toHaveLength(1);
    expect(closeFailureClient.end).toHaveBeenCalledOnce();
  });
});
