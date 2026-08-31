import { createHash } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  EXTERNAL_DRAFT_COMMAND_CIPHERTEXT_MAX_CHARACTERS,
  createExternalDraftRepository,
  createProfileRepository,
  type PrepareExternalDraftCommandInput
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";

const enabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = enabled ? describe.sequential : describe.skip;
const ownerId = "d1000000-0000-4000-8000-000000000001";
const otherOwnerId = "d1000000-0000-4000-8000-000000000002";
const taskId = "d2000000-0000-4000-8000-000000000001";
const otherTaskId = "d2000000-0000-4000-8000-000000000002";
const connectionId = "d3000000-0000-4000-8000-000000000001";
const otherConnectionId = "d3000000-0000-4000-8000-000000000002";
const providerSubjectId = "d4000000-0000-4000-8000-000000000001";
const otherProviderSubjectId = "d4000000-0000-4000-8000-000000000002";
const secondProviderSubjectId = "d4000000-0000-4000-8000-000000000003";
const azureProviderSubjectId = "d4000000-0000-4000-8000-000000000004";
const firstKey = "d5000000-0000-4000-8000-000000000001";
const secondKey = "d5000000-0000-4000-8000-000000000002";
const secondConnectionId = "d3000000-0000-4000-8000-000000000003";
const azureConnectionId = "d3000000-0000-4000-8000-000000000004";
const now = new Date("2026-08-30T08:00:00.000Z");
const digest = (character: string) => character.repeat(64);

function sourceIdentityDigest(input: {
  ownerId: string;
  provider: string;
  providerInstance: string;
  resourceType: string;
  immutableResourceId: string;
}): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "uredan-source-identity-v1",
        input.ownerId,
        input.provider,
        input.providerInstance,
        input.resourceType,
        input.immutableResourceId
      ]),
      "utf8"
    )
    .digest("hex");
}

let harness: PostgresTestHarness;

function command(
  overrides: Partial<PrepareExternalDraftCommandInput> = {}
): PrepareExternalDraftCommandInput {
  return {
    idempotencyKey: firstKey,
    requestDigest: digest("a"),
    provider: "gmail",
    providerSubjectId,
    connectionId,
    connectionGrantRevision: 3,
    taskId,
    taskVersion: 7,
    previewRevision: 1,
    previewDigest: digest("b"),
    contentDigest: digest("c"),
    encryptedCommand: {
      ciphertext: "A".repeat(64),
      nonce: "B".repeat(16),
      authTag: "C".repeat(22),
      keyVersion: "v1"
    },
    payloadExpiresAt: new Date(now.getTime() + 60 * 60_000),
    now,
    ...overrides
  };
}

async function seedIntegrationConnection(input: {
  ownerId: string;
  providerSubjectId: string;
  connectionId: string;
  provider: "azure_devops" | "gmail";
  hashCharacter: string;
  label: string;
}): Promise<void> {
  const providerInstance =
    input.provider === "gmail"
      ? "gmail.google.com"
      : "https://login.microsoftonline.com/10000000-0000-4000-8000-000000000001/v2.0";
  const scopes =
    input.provider === "gmail"
      ? [
          "openid",
          "https://www.googleapis.com/auth/userinfo.email",
          "https://www.googleapis.com/auth/gmail.addons.execute",
          "https://www.googleapis.com/auth/gmail.addons.current.message.metadata",
          "https://www.googleapis.com/auth/gmail.compose"
        ]
      : ["vso.profile", "vso.work", "vso.code"];
  await harness.queryRows(
    `insert into integration_provider_subjects (
       id, owner_id, provider, provider_instance,
       provider_subject_hash, provider_subject_key_version, created_at, updated_at
     ) values ($1::uuid, $2::uuid, $3, $4, $5, 'v1', $6, $6)`,
    [
      input.providerSubjectId,
      input.ownerId,
      input.provider,
      providerInstance,
      digest(input.hashCharacter),
      now
    ]
  );
  await harness.queryRows(
    `insert into integration_connections (
       id, owner_id, provider_subject_id, provider_account_hash,
       provider_account_key_version, grant_revision, account_label, granted_scopes,
       secret_ciphertext, secret_nonce, secret_auth_tag, secret_key_version,
       health, connected_at, created_at, updated_at
     ) values (
       $1::uuid, $2::uuid, $3::uuid, $4, 'v1', 3, $5, $6::text[],
       $7, $8, $9, 'v1', 'healthy', $10, $10, $10
     )`,
    [
      input.connectionId,
      input.ownerId,
      input.providerSubjectId,
      digest(input.hashCharacter === "f" ? "e" : input.hashCharacter),
      input.label,
      `{${scopes.join(",")}}`,
      input.hashCharacter.toUpperCase().repeat(32),
      input.hashCharacter.toUpperCase().repeat(16),
      input.hashCharacter.toUpperCase().repeat(22),
      now
    ]
  );
}

async function seedOAuthTransaction(input: {
  id: string;
  ownerId: string;
  provider: "azure_devops" | "gmail";
  hashCharacter: string;
}): Promise<void> {
  await harness.queryRows(
    `insert into integration_oauth_transactions (
       id, owner_id, provider, state_hash, session_id_hash, session_id_key_version,
       mode, authorization_intent, payload_ciphertext, payload_nonce,
       payload_auth_tag, payload_key_version, expires_at, created_at, updated_at
     ) values (
       $1::uuid, $2::uuid, $3, $4, $5, 'v1', 'connect', 'connect',
       $6, $7, $8, 'v1', $9, $10, $10
     )`,
    [
      input.id,
      input.ownerId,
      input.provider,
      digest(input.hashCharacter),
      digest(input.hashCharacter === "f" ? "e" : input.hashCharacter),
      input.hashCharacter.toUpperCase().repeat(32),
      input.hashCharacter.toUpperCase().repeat(16),
      input.hashCharacter.toUpperCase().repeat(22),
      new Date(now.getTime() + 15 * 60_000),
      now
    ]
  );
}

async function seedSourceResource(input: {
  id: string;
  ownerId: string;
  provider: "azure_devops" | "gmail";
  providerInstance: string;
  immutableResourceId: string;
}): Promise<void> {
  const resourceType = "message";
  await harness.queryRows(
    `insert into integration_source_resources (
       id, owner_id, provider, provider_instance, resource_type,
       immutable_resource_id, source_identity_digest, created_at, updated_at
     ) values ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $8)`,
    [
      input.id,
      input.ownerId,
      input.provider,
      input.providerInstance,
      resourceType,
      input.immutableResourceId,
      sourceIdentityDigest({ ...input, resourceType }),
      now
    ]
  );
}

async function waitForQueuedAdvisoryLocks(minimum: number): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const [row] = await harness.queryRows<{ count: number }>(
      `select count(*)::integer as count
         from pg_locks
        where locktype = 'advisory' and granted = false`
    );
    if ((row?.count ?? 0) >= minimum) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Timed out waiting for the owner-scoped advisory lock queue.");
}

async function waitForQueuedTransactionLocks(minimum: number): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const [row] = await harness.queryRows<{ count: number }>(
      `select count(*)::integer as count
         from pg_locks
        where locktype = 'transactionid' and granted = false`
    );
    if ((row?.count ?? 0) >= minimum) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Timed out waiting for the task row-lock queue.");
}

describePostgres("external draft command and receipt persistence", () => {
  beforeAll(async () => {
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);

  afterAll(async () => {
    if (!harness) return;
    try {
      await harness.reset();
    } finally {
      await harness.close();
    }
  });

  beforeEach(async () => {
    await harness.reset();
    await harness.seedAuthUsers([ownerId, otherOwnerId]);
    for (const userId of [ownerId, otherOwnerId]) {
      await createProfileRepository(harness.database).ensureWithTrial({
        userId,
        timezone: "Europe/Zagreb",
        now
      });
    }
    await harness.queryRows(
      `insert into tasks (
         id, owner_id, title, priority, sort_key, rollover_count, version, created_at, updated_at
       ) values ($1::uuid, $2::uuid, 'Reviewed draft task', 'none', 1024, 0, 7, $3, $3)`,
      [taskId, ownerId, now]
    );
    await harness.queryRows(
      `insert into integration_provider_subjects (
         id, owner_id, provider, provider_instance,
         provider_subject_hash, provider_subject_key_version, created_at, updated_at
       ) values ($1::uuid, $2::uuid, 'gmail', 'gmail.google.com', $3, 'v1', $4, $4)`,
      [providerSubjectId, ownerId, digest("d"), now]
    );
    await harness.queryRows(
      `insert into integration_connections (
         id, owner_id, provider_subject_id, provider_account_hash,
         provider_account_key_version, grant_revision, account_label, granted_scopes,
         secret_ciphertext, secret_nonce, secret_auth_tag, secret_key_version,
         health, connected_at, created_at, updated_at
       ) values (
         $1::uuid, $2::uuid, $3::uuid, $4, 'v1', 3, 'work@example.com',
         array['openid', 'https://www.googleapis.com/auth/userinfo.email',
               'https://www.googleapis.com/auth/gmail.addons.execute',
               'https://www.googleapis.com/auth/gmail.addons.current.message.metadata',
               'https://www.googleapis.com/auth/gmail.compose']::text[],
         $5, $6, $7, 'v1', 'healthy', $8, $8, $8
       )`,
      [
        connectionId,
        ownerId,
        providerSubjectId,
        digest("e"),
        "F".repeat(32),
        "G".repeat(16),
        "H".repeat(22),
        now
      ]
    );
  });

  it("binds an encrypted command to the exact owner, task version, connection, subject, and grant", async () => {
    const repository = createExternalDraftRepository(harness.database);
    await expect(repository.prepare(ownerId, command())).resolves.toEqual({
      kind: "command",
      state: "retryable_before_dispatch"
    });

    await expect(
      repository.prepare(otherOwnerId, command({ idempotencyKey: secondKey }))
    ).rejects.toMatchObject({ code: "connection_not_found" });
    await expect(
      repository.prepare(ownerId, command({ idempotencyKey: secondKey, taskVersion: 8 }))
    ).rejects.toMatchObject({ code: "task_not_found" });
    await expect(
      repository.prepare(
        ownerId,
        command({ idempotencyKey: secondKey, connectionGrantRevision: 2 })
      )
    ).rejects.toMatchObject({ code: "connection_not_found" });

    const [retained] = await harness.queryRows<{
      ciphertext: string;
      record: string;
    }>(
      `select command_ciphertext as ciphertext, to_jsonb(command_record)::text as record
         from external_draft_commands command_record
        where owner_id = $1::uuid and idempotency_key = $2::uuid`,
      [ownerId, firstKey]
    );
    expect(retained?.ciphertext).toBe("A".repeat(64));
    expect(retained?.record).not.toContain("recipient@example.com");
    expect(retained?.record).not.toContain("Reviewed subject");

    await expect(
      harness.queryRows(
        `insert into external_draft_commands (
           owner_id, idempotency_key, provider, provider_subject_id, connection_id,
           connection_grant_revision, task_id, task_version, preview_revision,
           preview_digest, content_digest, request_digest, state,
           command_ciphertext, command_nonce, command_auth_tag, command_key_version,
           payload_expires_at, created_at, updated_at
         ) values (
           $1::uuid, $2::uuid, 'gmail', $3::uuid, $4::uuid, 3,
           $5::uuid, 7, 1, $6, $7, $8, 'retryable_before_dispatch',
           $9, $10, $11, 'v1', $12, $13, $13
         )`,
        [
          otherOwnerId,
          secondKey,
          providerSubjectId,
          connectionId,
          taskId,
          digest("b"),
          digest("c"),
          digest("a"),
          "A".repeat(64),
          "B".repeat(16),
          "C".repeat(22),
          new Date(now.getTime() + 60 * 60_000),
          now
        ]
      )
    ).rejects.toMatchObject({
      code: "23503",
      constraint: "external_draft_commands_connection_subject_fk"
    });
  });

  it("rejects a reviewed command when a concurrent task mutation wins the row lock", async () => {
    const blocker = await harness.connect();
    let released = false;
    try {
      await blocker.queryRows("begin");
      await blocker.queryRows(
        `select id
           from tasks
          where owner_id = $1::uuid and id = $2::uuid
          for update`,
        [ownerId, taskId]
      );

      const repository = createExternalDraftRepository(harness.database);
      const preparePromise = repository.prepare(ownerId, command());
      await waitForQueuedTransactionLocks(1);

      await blocker.queryRows(
        `update tasks
            set version = 8, updated_at = $3
          where owner_id = $1::uuid and id = $2::uuid`,
        [ownerId, taskId, new Date(now.getTime() + 1_000)]
      );
      await blocker.queryRows("commit");
      released = true;

      await expect(preparePromise).rejects.toMatchObject({ code: "task_not_found" });
      await expect(
        harness.queryRows<{ commands: number; taskVersion: number }>(
          `select
             (select count(*)::integer
                from external_draft_commands
               where owner_id = $1::uuid and task_id = $2::uuid) as commands,
             (select version
                from tasks
               where owner_id = $1::uuid and id = $2::uuid) as "taskVersion"`,
          [ownerId, taskId]
        )
      ).resolves.toEqual([{ commands: 0, taskVersion: 8 }]);
    } finally {
      if (!released) await blocker.queryRows("rollback");
      await blocker.close();
    }
  });

  it("rejects command preparation while the durable owner-deletion fence is active", async () => {
    const blocker = await harness.connect();
    let released = false;
    try {
      await blocker.queryRows("begin");
      await blocker.queryRows("select pg_advisory_xact_lock(hashtextextended($1::text, 19))", [
        ownerId
      ]);
      const repository = createExternalDraftRepository(harness.database);
      const preparePromise = repository.prepare(ownerId, command());
      await waitForQueuedAdvisoryLocks(1);
      await blocker.queryRows(
        `insert into calendar_account_deletion_fences (
           owner_id, claim_token, claim_expires_at, started_at, updated_at
         ) values ($1::uuid, $2::uuid, $3, $4, $4)`,
        [ownerId, "d8000000-0000-4000-8000-000000000001", new Date(now.getTime() + 60_000), now]
      );
      await blocker.queryRows("commit");
      released = true;

      await expect(preparePromise).rejects.toMatchObject({ code: "conflict" });
      await expect(
        repository.prepare(
          ownerId,
          command({
            now: new Date(now.getTime() + 2 * 60_000),
            payloadExpiresAt: new Date(now.getTime() + 62 * 60_000)
          })
        )
      ).resolves.toEqual({ kind: "command", state: "retryable_before_dispatch" });
    } finally {
      if (!released) await blocker.queryRows("rollback");
      await blocker.close();
    }
  });

  it("persists the full base64url envelope for the maximum plaintext contract", async () => {
    const repository = createExternalDraftRepository(harness.database);
    await expect(
      repository.prepare(
        ownerId,
        command({
          encryptedCommand: {
            ciphertext: "A".repeat(EXTERNAL_DRAFT_COMMAND_CIPHERTEXT_MAX_CHARACTERS),
            nonce: "B".repeat(16),
            authTag: "C".repeat(22),
            keyVersion: "v1"
          }
        })
      )
    ).resolves.toEqual({ kind: "command", state: "retryable_before_dispatch" });
    await expect(
      harness.queryRows<{ length: number }>(
        `select char_length(command_ciphertext)::integer as length
           from external_draft_commands
          where owner_id = $1::uuid and idempotency_key = $2::uuid`,
        [ownerId, firstKey]
      )
    ).resolves.toEqual([{ length: EXTERNAL_DRAFT_COMMAND_CIPHERTEXT_MAX_CHARACTERS }]);
    await expect(
      repository.prepare(
        ownerId,
        command({
          idempotencyKey: secondKey,
          encryptedCommand: {
            ciphertext: "A".repeat(EXTERNAL_DRAFT_COMMAND_CIPHERTEXT_MAX_CHARACTERS + 1),
            nonce: "B".repeat(16),
            authTag: "C".repeat(22),
            keyVersion: "v1"
          }
        })
      )
    ).rejects.toBeDefined();
  });

  it("dispatches once, durably acknowledges, replays, then purges only the encrypted command", async () => {
    const repository = createExternalDraftRepository(harness.database);
    await repository.prepare(ownerId, command());
    await expect(
      repository.beginDispatch(ownerId, {
        idempotencyKey: firstKey,
        requestDigest: digest("a"),
        now
      })
    ).resolves.toEqual({ kind: "dispatch" });
    await expect(
      repository.beginDispatch(ownerId, {
        idempotencyKey: firstKey,
        requestDigest: digest("a"),
        now
      })
    ).resolves.toEqual({ kind: "command", state: "dispatching" });

    const receipt = await repository.acknowledge(ownerId, {
      idempotencyKey: firstKey,
      requestDigest: digest("a"),
      providerDraftId: "opaque-draft-id",
      externalUrl: "https://mail.google.com/mail/u/0/#drafts",
      recordedAt: new Date(now.getTime() + 1_000)
    });
    expect(receipt).toMatchObject({
      status: "provider_acknowledged",
      providerDraftId: "opaque-draft-id",
      contentDigest: digest("c")
    });
    await expect(repository.prepare(ownerId, command())).resolves.toMatchObject({
      kind: "receipt",
      receipt: { status: "provider_acknowledged" }
    });
    await expect(
      repository.beginDispatch(ownerId, {
        idempotencyKey: firstKey,
        requestDigest: digest("a"),
        now
      })
    ).resolves.toMatchObject({ kind: "receipt" });
    await expect(
      repository.beginDispatch(ownerId, {
        idempotencyKey: firstKey,
        requestDigest: digest("f"),
        now
      })
    ).resolves.toEqual({ kind: "conflict" });

    await expect(
      repository.purgeExpiredCommands(ownerId, {
        now: new Date(now.getTime() + 2 * 60 * 60_000)
      })
    ).resolves.toEqual({ purged: 1, settledUncertain: 0 });
    await expect(repository.getReceipt(ownerId, firstKey)).resolves.toMatchObject({
      status: "provider_acknowledged"
    });
    await expect(
      harness.queryRows<{ count: number }>(
        `select count(*)::integer as count
           from external_draft_commands
          where owner_id = $1::uuid and idempotency_key = $2::uuid`,
        [ownerId, firstKey]
      )
    ).resolves.toEqual([{ count: 0 }]);
  });

  it("settles an expired possible dispatch as uncertain before erasing its encrypted payload", async () => {
    const repository = createExternalDraftRepository(harness.database);
    await repository.prepare(
      ownerId,
      command({ payloadExpiresAt: new Date(now.getTime() + 60_000) })
    );
    await repository.beginDispatch(ownerId, {
      idempotencyKey: firstKey,
      requestDigest: digest("a"),
      now
    });

    await expect(
      repository.purgeExpiredCommands(ownerId, {
        now: new Date(now.getTime() + 2 * 60_000)
      })
    ).resolves.toEqual({ purged: 1, settledUncertain: 1 });
    await expect(repository.getReceipt(ownerId, firstKey)).resolves.toMatchObject({
      status: "creation_uncertain",
      providerDraftId: null,
      providerDraftUrl: null
    });
    await expect(
      repository.beginDispatch(ownerId, {
        idempotencyKey: firstKey,
        requestDigest: digest("a"),
        now: new Date(now.getTime() + 3 * 60_000)
      })
    ).resolves.toMatchObject({ kind: "receipt", receipt: { status: "creation_uncertain" } });
  });

  it("does not start provider dispatch after encrypted command replay eligibility expires", async () => {
    const repository = createExternalDraftRepository(harness.database);
    const payloadExpiresAt = new Date(now.getTime() + 60_000);
    await repository.prepare(ownerId, command({ payloadExpiresAt }));

    await expect(
      repository.beginDispatch(ownerId, {
        idempotencyKey: firstKey,
        requestDigest: digest("a"),
        now: payloadExpiresAt
      })
    ).resolves.toEqual({ kind: "conflict" });
    await expect(repository.getReceipt(ownerId, firstKey)).resolves.toBeNull();
    await expect(
      harness.queryRows<{ count: number }>(
        `select count(*)::integer as count
           from external_draft_commands
          where owner_id = $1::uuid and idempotency_key = $2::uuid`,
        [ownerId, firstKey]
      )
    ).resolves.toEqual([{ count: 0 }]);
  });

  it("globally purges a bounded batch for dormant owners without weakening dispatch safety", async () => {
    await harness.queryRows(
      `insert into tasks (
         id, owner_id, title, priority, sort_key, rollover_count, version, created_at, updated_at
       ) values ($1::uuid, $2::uuid, 'Other reviewed draft task', 'none', 1024, 0, 7, $3, $3)`,
      [otherTaskId, otherOwnerId, now]
    );
    await harness.queryRows(
      `insert into integration_provider_subjects (
         id, owner_id, provider, provider_instance,
         provider_subject_hash, provider_subject_key_version, created_at, updated_at
       ) values ($1::uuid, $2::uuid, 'gmail', 'gmail.google.com', $3, 'v1', $4, $4)`,
      [otherProviderSubjectId, otherOwnerId, digest("f"), now]
    );
    await harness.queryRows(
      `insert into integration_connections (
         id, owner_id, provider_subject_id, provider_account_hash,
         provider_account_key_version, grant_revision, account_label, granted_scopes,
         secret_ciphertext, secret_nonce, secret_auth_tag, secret_key_version,
         health, connected_at, created_at, updated_at
       ) values (
         $1::uuid, $2::uuid, $3::uuid, $4, 'v1', 3, 'other@example.com',
         array['openid', 'https://www.googleapis.com/auth/userinfo.email',
               'https://www.googleapis.com/auth/gmail.addons.execute',
               'https://www.googleapis.com/auth/gmail.addons.current.message.metadata',
               'https://www.googleapis.com/auth/gmail.compose']::text[],
         $5, $6, $7, 'v1', 'healthy', $8, $8, $8
       )`,
      [
        otherConnectionId,
        otherOwnerId,
        otherProviderSubjectId,
        digest("0"),
        "I".repeat(32),
        "J".repeat(16),
        "K".repeat(22),
        now
      ]
    );

    const repository = createExternalDraftRepository(harness.database);
    const payloadExpiresAt = new Date(now.getTime() + 60_000);
    await repository.prepare(ownerId, command({ payloadExpiresAt }));
    await repository.prepare(
      otherOwnerId,
      command({
        idempotencyKey: secondKey,
        providerSubjectId: otherProviderSubjectId,
        connectionId: otherConnectionId,
        taskId: otherTaskId,
        payloadExpiresAt
      })
    );
    await repository.beginDispatch(otherOwnerId, {
      idempotencyKey: secondKey,
      requestDigest: digest("a"),
      now
    });

    const cleanupAt = new Date(now.getTime() + 2 * 60_000);
    await expect(
      repository.purgeExpiredCommandsGlobally({ now: cleanupAt, limit: 501 })
    ).rejects.toBeDefined();
    await expect(
      repository.purgeExpiredCommandsGlobally({ now: cleanupAt, limit: 1 })
    ).resolves.toEqual({ purged: 1, settledUncertain: 0 });
    await expect(repository.getReceipt(ownerId, firstKey)).resolves.toBeNull();

    await expect(
      repository.purgeExpiredCommandsGlobally({ now: cleanupAt, limit: 1 })
    ).resolves.toEqual({ purged: 1, settledUncertain: 1 });
    await expect(repository.getReceipt(otherOwnerId, secondKey)).resolves.toMatchObject({
      status: "creation_uncertain",
      providerDraftId: null,
      providerDraftUrl: null
    });
    await expect(
      repository.beginDispatch(otherOwnerId, {
        idempotencyKey: secondKey,
        requestDigest: digest("a"),
        now: cleanupAt
      })
    ).resolves.toMatchObject({ kind: "receipt", receipt: { status: "creation_uncertain" } });
    await expect(
      repository.purgeExpiredCommandsGlobally({ now: cleanupAt, limit: 1 })
    ).resolves.toEqual({ purged: 0, settledUncertain: 0 });
  });

  it("allows redispatch only after a definite no-create reset", async () => {
    const repository = createExternalDraftRepository(harness.database);
    await repository.prepare(ownerId, command());
    await repository.beginDispatch(ownerId, {
      idempotencyKey: firstKey,
      requestDigest: digest("a"),
      now
    });
    await expect(
      repository.markRetryableBeforeDispatch(ownerId, {
        idempotencyKey: firstKey,
        requestDigest: digest("a"),
        now: new Date(now.getTime() + 1_000)
      })
    ).resolves.toBe(true);
    await expect(
      repository.beginDispatch(ownerId, {
        idempotencyKey: firstKey,
        requestDigest: digest("a"),
        now: new Date(now.getTime() + 2_000)
      })
    ).resolves.toEqual({ kind: "dispatch" });
  });

  it("keeps lifecycle timestamps monotonic when an application clock moves backwards", async () => {
    const repository = createExternalDraftRepository(harness.database);
    await repository.prepare(ownerId, command());
    await expect(
      repository.beginDispatch(ownerId, {
        idempotencyKey: firstKey,
        requestDigest: digest("a"),
        now: new Date(now.getTime() - 60_000)
      })
    ).resolves.toEqual({ kind: "dispatch" });
    await expect(
      repository.markRetryableBeforeDispatch(ownerId, {
        idempotencyKey: firstKey,
        requestDigest: digest("a"),
        now: new Date(now.getTime() - 120_000)
      })
    ).resolves.toBe(true);
    await expect(
      repository.beginDispatch(ownerId, {
        idempotencyKey: firstKey,
        requestDigest: digest("a"),
        now: new Date(now.getTime() - 180_000)
      })
    ).resolves.toEqual({ kind: "dispatch" });

    await expect(
      repository.acknowledge(ownerId, {
        idempotencyKey: firstKey,
        requestDigest: digest("a"),
        providerDraftId: "opaque-draft-id",
        externalUrl: null,
        recordedAt: new Date(now.getTime() - 240_000)
      })
    ).resolves.toMatchObject({
      status: "provider_acknowledged",
      recordedAt: now,
      createdAt: now
    });
    await expect(
      harness.queryRows<{
        dispatchStartedAt: Date;
        updatedAt: Date;
      }>(
        `select dispatch_started_at as "dispatchStartedAt", updated_at as "updatedAt"
           from external_draft_commands
          where owner_id = $1::uuid and idempotency_key = $2::uuid`,
        [ownerId, firstKey]
      )
    ).resolves.toEqual([{ dispatchStartedAt: now, updatedAt: now }]);
  });

  it("atomically fences connection deletion until possible dispatches become content-free receipts", async () => {
    const repository = createExternalDraftRepository(harness.database);
    await repository.prepare(ownerId, command());
    await repository.beginDispatch(ownerId, {
      idempotencyKey: firstKey,
      requestDigest: digest("a"),
      now
    });

    await expect(
      harness.queryRows(
        `delete from integration_connections where owner_id = $1::uuid and id = $2::uuid`,
        [ownerId, connectionId]
      )
    ).rejects.toMatchObject({
      code: "23503",
      constraint: "external_draft_commands_connection_subject_fk"
    });
    await expect(
      repository.purgeConnectionWithCommands(
        ownerId,
        connectionId,
        "gmail",
        new Date(now.getTime() + 1_000)
      )
    ).resolves.toEqual({ connectionDeleted: true, purged: 1, settledUncertain: 1 });
    await expect(repository.getReceipt(ownerId, firstKey)).resolves.toMatchObject({
      status: "creation_uncertain",
      connectionId
    });
    await expect(
      repository.purgeConnectionWithCommands(
        ownerId,
        connectionId,
        "gmail",
        new Date(now.getTime() + 2_000)
      )
    ).resolves.toEqual({ connectionDeleted: false, purged: 0, settledUncertain: 0 });
  });

  it("serializes a concurrent command prepare behind atomic connection cleanup", async () => {
    const blocker = await harness.connect();
    let released = false;
    try {
      await blocker.queryRows("begin");
      await blocker.queryRows("select pg_advisory_xact_lock(hashtextextended($1::text, 47))", [
        ownerId
      ]);

      const repository = createExternalDraftRepository(harness.database);
      const cleanupPromise = repository.purgeConnectionWithCommands(
        ownerId,
        connectionId,
        "gmail",
        new Date(now.getTime() + 1_000)
      );

      await waitForQueuedAdvisoryLocks(1);
      const preparePromise = repository.prepare(ownerId, command({ idempotencyKey: secondKey }));
      await waitForQueuedAdvisoryLocks(2);
      await blocker.queryRows("commit");
      released = true;

      await expect(cleanupPromise).resolves.toEqual({
        connectionDeleted: true,
        purged: 0,
        settledUncertain: 0
      });
      await expect(preparePromise).rejects.toMatchObject({ code: "connection_not_found" });
      await expect(
        harness.queryRows<{ count: number }>(
          `select count(*)::integer as count
             from external_draft_commands
            where owner_id = $1::uuid and connection_id = $2::uuid`,
          [ownerId, connectionId]
        )
      ).resolves.toEqual([{ count: 0 }]);
    } finally {
      if (!released) await blocker.queryRows("rollback");
      await blocker.close();
    }
  });

  it("fences command preparation while owner/provider deletion waits for integration writes", async () => {
    const blocker = await harness.connect();
    let released = false;
    try {
      await blocker.queryRows("begin");
      await blocker.queryRows("select pg_advisory_xact_lock(hashtextextended($1::text, 31))", [
        ownerId
      ]);

      const repository = createExternalDraftRepository(harness.database);
      const purgePromise = repository.purgeOwnerProviderData(
        ownerId,
        "gmail",
        new Date(now.getTime() + 1_000)
      );
      await waitForQueuedAdvisoryLocks(1);
      const preparePromise = repository.prepare(ownerId, command());
      await waitForQueuedAdvisoryLocks(2);
      await blocker.queryRows("commit");
      released = true;

      await expect(purgePromise).resolves.toMatchObject({
        connectionsPurged: 1,
        providerSubjectsPurged: 1
      });
      await expect(preparePromise).rejects.toMatchObject({ code: "connection_not_found" });
    } finally {
      if (!released) await blocker.queryRows("rollback");
      await blocker.close();
    }
  });

  it("atomically purges every owner/provider connection, command, receipt, OAuth payload, identity, and source resource", async () => {
    await seedIntegrationConnection({
      ownerId,
      providerSubjectId: secondProviderSubjectId,
      connectionId: secondConnectionId,
      provider: "gmail",
      hashCharacter: "f",
      label: "personal@example.com"
    });
    await seedIntegrationConnection({
      ownerId,
      providerSubjectId: azureProviderSubjectId,
      connectionId: azureConnectionId,
      provider: "azure_devops",
      hashCharacter: "1",
      label: "Azure work"
    });
    await seedIntegrationConnection({
      ownerId: otherOwnerId,
      providerSubjectId: otherProviderSubjectId,
      connectionId: otherConnectionId,
      provider: "gmail",
      hashCharacter: "2",
      label: "other@example.com"
    });
    await seedOAuthTransaction({
      id: "d6000000-0000-4000-8000-000000000001",
      ownerId,
      provider: "gmail",
      hashCharacter: "3"
    });
    await seedOAuthTransaction({
      id: "d6000000-0000-4000-8000-000000000002",
      ownerId,
      provider: "azure_devops",
      hashCharacter: "4"
    });
    await seedOAuthTransaction({
      id: "d6000000-0000-4000-8000-000000000003",
      ownerId: otherOwnerId,
      provider: "gmail",
      hashCharacter: "5"
    });
    await seedSourceResource({
      id: "d7000000-0000-4000-8000-000000000001",
      ownerId,
      provider: "gmail",
      providerInstance: "gmail.google.com",
      immutableResourceId: "gmail-message-1"
    });
    await seedSourceResource({
      id: "d7000000-0000-4000-8000-000000000002",
      ownerId,
      provider: "azure_devops",
      providerInstance: "10000000-0000-4000-8000-000000000001",
      immutableResourceId: "azure-item-1"
    });
    await seedSourceResource({
      id: "d7000000-0000-4000-8000-000000000003",
      ownerId: otherOwnerId,
      provider: "gmail",
      providerInstance: "gmail.google.com",
      immutableResourceId: "gmail-message-other"
    });

    const repository = createExternalDraftRepository(harness.database);
    await repository.prepare(ownerId, command());
    await repository.beginDispatch(ownerId, {
      idempotencyKey: firstKey,
      requestDigest: digest("a"),
      now
    });
    await repository.acknowledge(ownerId, {
      idempotencyKey: firstKey,
      requestDigest: digest("a"),
      providerDraftId: "acknowledged-draft",
      externalUrl: null,
      recordedAt: new Date(now.getTime() + 1_000)
    });
    await repository.prepare(
      ownerId,
      command({
        idempotencyKey: secondKey,
        providerSubjectId: secondProviderSubjectId,
        connectionId: secondConnectionId
      })
    );
    await repository.beginDispatch(ownerId, {
      idempotencyKey: secondKey,
      requestDigest: digest("a"),
      now: new Date(now.getTime() + 2_000)
    });

    await expect(
      repository.purgeOwnerProviderData(ownerId, "gmail", new Date(now.getTime() + 3_000))
    ).resolves.toEqual({
      commandsPurged: 2,
      receiptsPurged: 2,
      oauthTransactionsPurged: 1,
      connectionsPurged: 2,
      providerSubjectsPurged: 2,
      sourceResourcesPurged: 1,
      settledUncertain: 1
    });
    await expect(
      repository.purgeOwnerProviderData(ownerId, "gmail", new Date(now.getTime() + 4_000))
    ).resolves.toEqual({
      commandsPurged: 0,
      receiptsPurged: 0,
      oauthTransactionsPurged: 0,
      connectionsPurged: 0,
      providerSubjectsPurged: 0,
      sourceResourcesPurged: 0,
      settledUncertain: 0
    });

    await expect(
      harness.queryRows<{
        ownerAzureConnections: number;
        ownerAzureOAuthTransactions: number;
        ownerAzureSourceResources: number;
        ownerGmailCommands: number;
        ownerGmailConnections: number;
        ownerGmailOAuthTransactions: number;
        ownerGmailReceipts: number;
        ownerGmailSourceResources: number;
        ownerGmailSubjects: number;
        otherOwnerGmailConnections: number;
        otherOwnerGmailOAuthTransactions: number;
        otherOwnerGmailSourceResources: number;
        otherOwnerGmailSubjects: number;
      }>(
        `select
           (select count(*)::integer from external_draft_commands where owner_id = $1::uuid and provider = 'gmail') as "ownerGmailCommands",
           (select count(*)::integer from external_draft_receipts where owner_id = $1::uuid and provider = 'gmail') as "ownerGmailReceipts",
           (select count(*)::integer from integration_oauth_transactions where owner_id = $1::uuid and provider = 'gmail') as "ownerGmailOAuthTransactions",
           (select count(*)::integer from integration_source_resources where owner_id = $1::uuid and provider = 'gmail') as "ownerGmailSourceResources",
           (select count(*)::integer from integration_provider_subjects where owner_id = $1::uuid and provider = 'gmail') as "ownerGmailSubjects",
           (select count(*)::integer from integration_connections where owner_id = $1::uuid) as "ownerAzureConnections",
           (select count(*)::integer from integration_oauth_transactions where owner_id = $1::uuid and provider = 'azure_devops') as "ownerAzureOAuthTransactions",
           (select count(*)::integer from integration_source_resources where owner_id = $1::uuid and provider = 'azure_devops') as "ownerAzureSourceResources",
           (select count(*)::integer from integration_provider_subjects where owner_id = $2::uuid and provider = 'gmail') as "otherOwnerGmailSubjects",
           (select count(*)::integer from integration_connections where owner_id = $2::uuid) as "otherOwnerGmailConnections",
           (select count(*)::integer from integration_oauth_transactions where owner_id = $2::uuid and provider = 'gmail') as "otherOwnerGmailOAuthTransactions",
           (select count(*)::integer from integration_source_resources where owner_id = $2::uuid and provider = 'gmail') as "otherOwnerGmailSourceResources",
           (select count(*)::integer from integration_connections connection
             where connection.owner_id = $1::uuid and exists (
               select 1 from integration_provider_subjects subject
                where subject.owner_id = $1::uuid and subject.id = connection.provider_subject_id and subject.provider = 'gmail'
             )) as "ownerGmailConnections"`,
        [ownerId, otherOwnerId]
      )
    ).resolves.toEqual([
      {
        ownerGmailCommands: 0,
        ownerGmailReceipts: 0,
        ownerGmailOAuthTransactions: 0,
        ownerGmailSourceResources: 0,
        ownerGmailSubjects: 0,
        ownerGmailConnections: 0,
        ownerAzureConnections: 1,
        ownerAzureOAuthTransactions: 1,
        ownerAzureSourceResources: 1,
        otherOwnerGmailSubjects: 1,
        otherOwnerGmailConnections: 1,
        otherOwnerGmailOAuthTransactions: 1,
        otherOwnerGmailSourceResources: 1
      }
    ]);
  });

  it("rolls back the owner/provider purge if a retained foreign-key fence prevents connection deletion", async () => {
    const repository = createExternalDraftRepository(harness.database);
    await repository.prepare(ownerId, command());
    await repository.beginDispatch(ownerId, {
      idempotencyKey: firstKey,
      requestDigest: digest("a"),
      now
    });
    await repository.acknowledge(ownerId, {
      idempotencyKey: firstKey,
      requestDigest: digest("a"),
      providerDraftId: "acknowledged-draft",
      externalUrl: null,
      recordedAt: new Date(now.getTime() + 1_000)
    });
    await seedOAuthTransaction({
      id: "d6000000-0000-4000-8000-000000000004",
      ownerId,
      provider: "gmail",
      hashCharacter: "6"
    });
    await seedSourceResource({
      id: "d7000000-0000-4000-8000-000000000004",
      ownerId,
      provider: "gmail",
      providerInstance: "gmail.google.com",
      immutableResourceId: "gmail-message-rollback"
    });
    await harness.queryRows(
      `insert into external_draft_commands (
         owner_id, idempotency_key, provider, provider_subject_id, connection_id,
         connection_grant_revision, task_id, task_version, preview_revision,
         preview_digest, content_digest, request_digest, state,
         command_ciphertext, command_nonce, command_auth_tag, command_key_version,
         payload_expires_at, created_at, updated_at
       ) values (
         $1::uuid, $2::uuid, 'azure_devops', $3::uuid, $4::uuid, 3,
         $5::uuid, 7, 1, $6, $7, $8, 'retryable_before_dispatch',
         $9, $10, $11, 'v1', $12, $13, $13
       )`,
      [
        ownerId,
        secondKey,
        providerSubjectId,
        connectionId,
        taskId,
        digest("b"),
        digest("c"),
        digest("a"),
        "A".repeat(64),
        "B".repeat(16),
        "C".repeat(22),
        new Date(now.getTime() + 60 * 60_000),
        now
      ]
    );

    await expect(
      repository.purgeOwnerProviderData(ownerId, "gmail", new Date(now.getTime() + 2_000))
    ).rejects.toMatchObject({
      cause: {
        code: "23503",
        constraint: "external_draft_commands_connection_subject_fk"
      }
    });
    await expect(
      harness.queryRows<{
        commands: number;
        connections: number;
        oauthTransactions: number;
        receipts: number;
        sourceResources: number;
        subjects: number;
      }>(
        `select
           (select count(*)::integer from external_draft_commands where owner_id = $1::uuid) as commands,
           (select count(*)::integer from external_draft_receipts where owner_id = $1::uuid and provider = 'gmail') as receipts,
           (select count(*)::integer from integration_oauth_transactions where owner_id = $1::uuid and provider = 'gmail') as "oauthTransactions",
           (select count(*)::integer from integration_source_resources where owner_id = $1::uuid and provider = 'gmail') as "sourceResources",
           (select count(*)::integer from integration_provider_subjects where owner_id = $1::uuid and provider = 'gmail') as subjects,
           (select count(*)::integer from integration_connections where owner_id = $1::uuid) as connections`,
        [ownerId]
      )
    ).resolves.toEqual([
      {
        commands: 2,
        receipts: 1,
        oauthTransactions: 1,
        sourceResources: 1,
        subjects: 1,
        connections: 1
      }
    ]);
  });

  it("cascades owner deletion through a retained encrypted command and its receipt", async () => {
    const repository = createExternalDraftRepository(harness.database);
    await repository.prepare(ownerId, command());
    await repository.beginDispatch(ownerId, {
      idempotencyKey: firstKey,
      requestDigest: digest("a"),
      now
    });
    await repository.acknowledge(ownerId, {
      idempotencyKey: firstKey,
      requestDigest: digest("a"),
      providerDraftId: "opaque-draft-id",
      externalUrl: null,
      recordedAt: new Date(now.getTime() + 1_000)
    });

    await harness.queryRows(`delete from neon_auth."user" where id = $1::uuid`, [ownerId]);
    await expect(
      harness.queryRows(
        `select
           (select count(*)::integer from profiles where user_id = $1::uuid) as "profileCount",
           (select count(*)::integer from integration_connections where owner_id = $1::uuid) as "connectionCount",
           (select count(*)::integer from external_draft_commands where owner_id = $1::uuid) as "commandCount",
           (select count(*)::integer from external_draft_receipts where owner_id = $1::uuid) as "receiptCount"`,
        [ownerId]
      )
    ).resolves.toEqual([{ profileCount: 0, connectionCount: 0, commandCount: 0, receiptCount: 0 }]);
  });
});
