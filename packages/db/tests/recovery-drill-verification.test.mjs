import { describe, expect, it, vi } from "vitest";

import {
  assertRecoveryDrillVerified,
  canonicalJson,
  endpointRegionLabel,
  isExpectedRecoveryDrillSchema,
  readRecoveryDatabaseUrl,
  RECOVERY_EVIDENCE_VERSION,
  RECOVERY_POSTGRES_MAJOR_VERSION,
  recoveryDrillError,
  recoveryDrillEvidence,
  recoveryDrillIntegrityKeys,
  recoveryDrillInventoryKeys,
  recoveryDrillSchemaKeys,
  recoveryDrillSchemaShape,
  RecoveryDrillError,
  verifyRecoveryDrill
} from "../scripts/verify-recovery-drill.mjs";

const RECOVERY_URL = "postgresql://drill:secret@ep-recovery-42.us-east-2.aws.neon.tech/uredan";
const PRODUCTION_URL = "postgresql://app:secret@ep-production-7.us-east-2.aws.neon.tech/uredan";

const exactSchema = { ...recoveryDrillSchemaShape };
const cleanInventory = {
  authUsers: 128,
  profiles: 128,
  tasks: 9421,
  subscriptions: 0,
  rateLimits: 37,
  profilesWithoutAuthUser: 0,
  tasksWithoutProfile: 0,
  subscriptionsWithoutProfile: 0,
  rateLimitsWithInvalidKeyHash: 0,
  rateLimitsWithInvalidWindow: 0
};

const migrationPlan = {
  migrations: [
    { folderMillis: 1785168000000, hash: "hash-one" },
    { folderMillis: 1785254400000, hash: "hash-two" }
  ]
};

const restoredLedger = migrationPlan.migrations.map((migration) => ({
  created_at: String(migration.folderMillis),
  hash: migration.hash
}));

function evidenceInput(overrides = {}) {
  return {
    endpoint: { hostDigest: "f".repeat(64), regionLabel: "us-east-2.aws" },
    inventory: cleanInventory,
    migrations: { applied: 2, checkedIn: 2 },
    schema: exactSchema,
    serverVersionNum: RECOVERY_POSTGRES_MAJOR_VERSION * 10_000 + 4,
    ...overrides
  };
}

function fakeClient({
  inventory = cleanInventory,
  ledger = restoredLedger,
  schema = exactSchema,
  serverVersionNum = RECOVERY_POSTGRES_MAJOR_VERSION * 10_000 + 4
} = {}) {
  const queries = [];
  return {
    queries,
    connect: vi.fn(async () => undefined),
    end: vi.fn(async () => undefined),
    query: vi.fn(async (text, values) => {
      queries.push({ text, values });
      if (text.includes("recovery_drill_schema")) return { rows: [schema] };
      if (text.includes("recovery_drill_inventory")) return { rows: [inventory] };
      if (text.includes("recovery_drill_server")) return { rows: [{ serverVersionNum }] };
      if (text.includes("recovery_drill_migration_ledger")) return { rows: ledger };
      return { rows: [] };
    })
  };
}

describe("recovery drill target", () => {
  it("requires an isolated, direct recovery endpoint", () => {
    expect(() => readRecoveryDatabaseUrl({})).toThrow(
      "UREDAN_RECOVERY_DATABASE_URL_UNPOOLED is required; point it at the recovery branch's direct endpoint."
    );
    expect(readRecoveryDatabaseUrl({ UREDAN_RECOVERY_DATABASE_URL_UNPOOLED: RECOVERY_URL })).toBe(
      RECOVERY_URL
    );
  });

  it("refuses a pooled recovery endpoint", () => {
    expect(() =>
      readRecoveryDatabaseUrl({
        UREDAN_RECOVERY_DATABASE_URL_UNPOOLED:
          "postgresql://drill:secret@ep-recovery-42-pooler.us-east-2.aws.neon.tech/uredan"
      })
    ).toThrow(/UREDAN_RECOVERY_DATABASE_URL_UNPOOLED points to a pooled endpoint/);
  });

  it("refuses to run a drill against a deployed database, including through the pooler", () => {
    for (const name of ["DATABASE_URL", "DATABASE_URL_UNPOOLED"]) {
      expect(() =>
        readRecoveryDatabaseUrl({
          UREDAN_RECOVERY_DATABASE_URL_UNPOOLED: RECOVERY_URL,
          [name]: RECOVERY_URL.replace("ep-recovery-42", "ep-recovery-42-pooler")
        })
      ).toThrow(
        `UREDAN_RECOVERY_DATABASE_URL_UNPOOLED resolves to the same endpoint as ${name}; a drill must run against a restored recovery endpoint.`
      );
    }
    expect(() =>
      readRecoveryDatabaseUrl({
        UREDAN_RECOVERY_DATABASE_URL_UNPOOLED: RECOVERY_URL,
        DATABASE_URL: PRODUCTION_URL
      })
    ).not.toThrow();
  });

  it("never repeats a configured connection string in a message", () => {
    const secretUrl = "postgresql://drill:top-secret@pooler.us-east-2.aws.neon.tech/uredan";
    let message = "";
    try {
      readRecoveryDatabaseUrl({ UREDAN_RECOVERY_DATABASE_URL_UNPOOLED: secretUrl });
    } catch (error) {
      message = error.message;
    }

    expect(message).not.toContain("top-secret");
    expect(recoveryDrillError(`connect to ${secretUrl}`, [secretUrl]).message).toBe(
      "A recovery drill message disclosed a configured value and was withheld."
    );
  });

  it("records only the region labels of a Neon endpoint", () => {
    expect(endpointRegionLabel("ep-recovery-42.us-east-2.aws.neon.tech")).toBe("us-east-2.aws");
    expect(endpointRegionLabel("localhost")).toBeNull();
    expect(endpointRegionLabel("db.example.test")).toBeNull();
  });
});

describe("recovery drill evidence", () => {
  it("accepts only the reviewed restored schema", () => {
    expect(isExpectedRecoveryDrillSchema(exactSchema)).toBe(true);
    for (const key of recoveryDrillSchemaKeys) {
      expect(
        isExpectedRecoveryDrillSchema({ ...exactSchema, [key]: exactSchema[key] - 1 }),
        key
      ).toBe(false);
    }
    expect(isExpectedRecoveryDrillSchema({ ...exactSchema, tasksTable: "1" })).toBe(false);
  });

  it("returns a frozen, content-free record with a stable digest", () => {
    const evidence = recoveryDrillEvidence(evidenceInput());
    const repeated = recoveryDrillEvidence(evidenceInput());

    expect(evidence.verified).toBe(true);
    expect(evidence.evidenceVersion).toBe(RECOVERY_EVIDENCE_VERSION);
    expect(evidence.evidenceDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(evidence.evidenceDigest).toBe(repeated.evidenceDigest);
    expect(evidence.endpoint).toEqual({
      hostDigest: "f".repeat(64),
      pooled: false,
      regionLabel: "us-east-2.aws"
    });
    expect(evidence.postgres.majorVersion).toBe(RECOVERY_POSTGRES_MAJOR_VERSION);
    expect(evidence.migrations).toEqual({ applied: 2, checkedIn: 2, complete: true });
    expect(Object.keys(evidence.inventory)).toEqual([...recoveryDrillInventoryKeys]);
    expect(Object.keys(evidence.integrity)).toEqual([...recoveryDrillIntegrityKeys]);
    expect(Object.isFrozen(evidence)).toBe(true);
    expect(Object.isFrozen(evidence.schema)).toBe(true);
    expect(JSON.stringify(evidence)).not.toContain("neon.tech");
    expect(() => assertRecoveryDrillVerified(evidence)).not.toThrow();
  });

  it("changes the digest when any measured count changes", () => {
    const baseline = recoveryDrillEvidence(evidenceInput()).evidenceDigest;
    const moved = recoveryDrillEvidence(
      evidenceInput({ inventory: { ...cleanInventory, tasks: cleanInventory.tasks + 1 } })
    ).evidenceDigest;

    expect(moved).not.toBe(baseline);
  });

  it("fails verification for a broken restore", () => {
    for (const key of recoveryDrillIntegrityKeys) {
      const evidence = recoveryDrillEvidence(
        evidenceInput({ inventory: { ...cleanInventory, [key]: 1 } })
      );
      expect(evidence.verified, key).toBe(false);
      expect(() => assertRecoveryDrillVerified(evidence)).toThrow(RecoveryDrillError);
    }

    expect(
      recoveryDrillEvidence(
        evidenceInput({ schema: { ...exactSchema, profilesAuthUserForeignKey: 0 } })
      ).verified
    ).toBe(false);
    expect(
      recoveryDrillEvidence({
        ...evidenceInput(),
        serverVersionNum: (RECOVERY_POSTGRES_MAJOR_VERSION - 1) * 10_000
      }).verified
    ).toBe(false);
  });

  it("records an incomplete but valid restore point", () => {
    const evidence = recoveryDrillEvidence(
      evidenceInput({ migrations: { applied: 1, checkedIn: 2 } })
    );

    expect(evidence.migrations).toEqual({ applied: 1, checkedIn: 2, complete: false });
    expect(evidence.verified).toBe(true);
  });

  it("rejects malformed measurements instead of recording them", () => {
    expect(() => recoveryDrillEvidence(evidenceInput({ schema: { tasksTable: 1 } }))).toThrow(
      RecoveryDrillError
    );
    expect(() =>
      recoveryDrillEvidence(evidenceInput({ inventory: { ...cleanInventory, tasks: -1 } }))
    ).toThrow(RecoveryDrillError);
    expect(() =>
      recoveryDrillEvidence(evidenceInput({ migrations: { applied: 3, checkedIn: 2 } }))
    ).toThrow(RecoveryDrillError);
    expect(() =>
      recoveryDrillEvidence(evidenceInput({ endpoint: { hostDigest: "short" } }))
    ).toThrow(RecoveryDrillError);
  });

  it("serializes evidence independently of key order", () => {
    expect(canonicalJson({ b: 1, a: [2, { d: 4, c: 3 }] })).toBe('{"a":[2,{"c":3,"d":4}],"b":1}');
  });
});

describe("restored database verification", () => {
  it("verifies a restored recovery project inside a read-only transaction", async () => {
    const client = fakeClient();
    const logger = { log: vi.fn() };

    const evidence = await verifyRecoveryDrill({
      createClient: () => client,
      databaseUrl: RECOVERY_URL,
      logger,
      migrationPlan
    });

    expect(evidence.verified).toBe(true);
    expect(evidence.endpoint.regionLabel).toBe("us-east-2.aws");
    expect(evidence.endpoint.hostDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(evidence.inventory.tasks).toBe(cleanInventory.tasks);

    const statements = client.queries.map((query) => query.text);
    expect(statements[0]).toBe("begin transaction isolation level repeatable read read only");
    expect(statements.at(-1)).toBe("commit");
    expect(statements.some((text) => text.includes("recovery_drill_schema"))).toBe(true);
    expect(statements.some((text) => text.includes("recovery_drill_inventory"))).toBe(true);
    expect(statements.some((text) => text.includes("recovery_drill_migration_ledger"))).toBe(true);
    expect(logger.log).toHaveBeenCalledWith(JSON.stringify(evidence));
    expect(client.end).toHaveBeenCalled();
  });

  it("rolls back and reports one static failure when the restored schema is wrong", async () => {
    const client = fakeClient({ schema: { ...exactSchema, rateLimitsValidatedChecks: 3 } });

    await expect(
      verifyRecoveryDrill({ createClient: () => client, databaseUrl: RECOVERY_URL, migrationPlan })
    ).rejects.toThrow("Recovery drill verification did not pass.");
    expect(client.queries.map((query) => query.text)).toContain("rollback");
    expect(client.end).toHaveBeenCalled();
  });

  it("rejects restored history that is not a prefix of the checked-in chain", async () => {
    const client = fakeClient({
      ledger: [{ created_at: String(migrationPlan.migrations[0].folderMillis), hash: "unknown" }]
    });

    await expect(
      verifyRecoveryDrill({ createClient: () => client, databaseUrl: RECOVERY_URL, migrationPlan })
    ).rejects.toThrow(
      "The restored migration history is not a prefix of the checked-in migration chain."
    );
  });

  it("fails when the restore lost referential integrity", async () => {
    const client = fakeClient({ inventory: { ...cleanInventory, tasksWithoutProfile: 3 } });

    await expect(
      verifyRecoveryDrill({ createClient: () => client, databaseUrl: RECOVERY_URL, migrationPlan })
    ).rejects.toThrow(RecoveryDrillError);
  });
});
