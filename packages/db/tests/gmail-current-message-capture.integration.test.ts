import { createHash } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createExternalDraftRepository,
  createGmailIntegrationConnectionRepository,
  createProfileRepository,
  createTaskRepository,
  GmailProviderSubjectConnectionResolutionError,
  TaskConflictError,
  type CreateGmailCurrentMessageTaskInput,
  type ExternalWorkSourceIdentityDigestInput
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";

const enabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = enabled ? describe.sequential : describe.skip;
const ownerId = "c1000000-0000-4000-8000-000000000001";
const otherOwnerId = "c1000000-0000-4000-8000-000000000002";
const providerSubjectId = "c2000000-0000-4000-8000-000000000001";
const connectionId = "c3000000-0000-4000-8000-000000000001";
const firstTaskId = "c4000000-0000-4000-8000-000000000001";
const secondTaskId = "c4000000-0000-4000-8000-000000000002";
const firstInteractionId = "c5000000-0000-4000-8000-000000000001";
const secondInteractionId = "c5000000-0000-4000-8000-000000000002";
const thirdInteractionId = "c5000000-0000-4000-8000-000000000003";
const detachIdempotencyKey = "c6000000-0000-4000-8000-000000000001";
const now = new Date("2026-09-02T08:00:00.000Z");
const connectionScopes = [
  "openid",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/gmail.addons.execute",
  "https://www.googleapis.com/auth/gmail.addons.current.message.metadata"
] as const;

let harness: PostgresTestHarness;

function digest(character: string): string {
  return character.repeat(64);
}

function sourceIdentityDigest(input: ExternalWorkSourceIdentityDigestInput): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "uredan-source-identity-v1",
        input.ownerId,
        input.identity.provider,
        input.identity.providerInstanceId,
        input.identity.resourceType,
        input.identity.immutableResourceId
      ]),
      "utf8"
    )
    .digest("hex");
}

function captureInput(
  overrides: Partial<CreateGmailCurrentMessageTaskInput> = {}
): CreateGmailCurrentMessageTaskInput {
  return {
    interactionId: firstInteractionId,
    requestDigest: digest("e"),
    connectionId,
    providerSubjectId,
    messageId: "18d9e6f33a20c001",
    threadId: "18d9e6f33a20c002",
    subject: "Synthetic alpha capture",
    replyTo: "reply@example.test",
    rfcMessageId: "<synthetic-alpha@example.test>",
    references: ["<parent-alpha@example.test>"],
    externalUrl:
      "https://mail.google.com/mail/u/0/?source=sync&tf=1&view=pt&th=18d9e6f33a20c002&search=all",
    capturedAt: now,
    id: firstTaskId,
    title: "Follow up on the synthetic message",
    notes: null,
    plannedMinutes: null,
    plannedStartMinutes: null,
    priority: "none",
    plannedDate: null,
    backlogWeekStart: null,
    listId: null,
    dueDate: null,
    dueTime: null,
    labelIds: [],
    ...overrides
  };
}

async function seedGmailConnection(): Promise<void> {
  await harness.queryRows(
    `insert into integration_provider_subjects (
       id, owner_id, provider, provider_instance,
       provider_subject_hash, provider_subject_key_version, created_at, updated_at
     ) values ($1::uuid, $2::uuid, 'gmail', 'gmail.google.com', $3, 'v1', $4, $4)`,
    [providerSubjectId, ownerId, digest("a"), now]
  );
  await harness.queryRows(
    `insert into integration_connections (
       id, owner_id, provider_subject_id, provider_account_hash,
       provider_account_key_version, grant_revision, account_label, granted_scopes,
       secret_ciphertext, secret_nonce, secret_auth_tag, secret_key_version,
       health, connected_at, last_confirmed_at, created_at, updated_at
     ) values (
       $1::uuid, $2::uuid, $3::uuid, $4, 'v1', 1, 'alpha@example.test', $5::text[],
       $6, $7, $8, 'v1', 'healthy', $9, $9, $9, $9
     )`,
    [
      connectionId,
      ownerId,
      providerSubjectId,
      digest("b"),
      `{${connectionScopes.join(",")}}`,
      "A".repeat(32),
      "B".repeat(16),
      "C".repeat(22),
      now
    ]
  );
}

describePostgres("Gmail current-message capture persistence", () => {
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
      await createProfileRepository(harness.database).ensureWithTrial({ userId, now });
    }
    await seedGmailConnection();
  });

  it("atomically creates the task, bounded projection, active source link, and receipt", async () => {
    const repository = createTaskRepository(harness.database, {
      createSourceIdentityDigest: sourceIdentityDigest
    });
    const created = await repository.createFromGmailCurrentMessage(ownerId, captureInput());

    expect(created).toMatchObject({
      taskId: firstTaskId,
      connectionId,
      result: "created"
    });
    await expect(repository.listTaskIntegrationSources(ownerId, firstTaskId)).resolves.toEqual([
      expect.objectContaining({
        linkId: created.linkId,
        taskId: firstTaskId,
        resourceId: created.resourceId,
        kind: "gmail",
        accountLabel: "alpha@example.test",
        connectionState: "connected",
        sourceState: "available",
        draftThreadAvailable: true,
        linkVersion: 1
      })
    ]);

    const [row] = await harness.queryRows<{
      tasks: number;
      resources: number;
      links: number;
      projections: number;
      receipts: number;
      references: string[];
      immutableResourceId: string;
    }>(
      `select
         (select count(*)::int from tasks where owner_id = $1::uuid) as tasks,
         (select count(*)::int from integration_source_resources where owner_id = $1::uuid) as resources,
         (select count(*)::int from task_integration_source_links where owner_id = $1::uuid) as links,
         (select count(*)::int from gmail_message_source_projections where owner_id = $1::uuid) as projections,
         (select count(*)::int from gmail_capture_receipts where owner_id = $1::uuid) as receipts,
         (select "references" from gmail_message_source_projections where owner_id = $1::uuid) as "references",
         (select immutable_resource_id from integration_source_resources where owner_id = $1::uuid) as "immutableResourceId"`,
      [ownerId]
    );
    expect(row).toEqual({
      tasks: 1,
      resources: 1,
      links: 1,
      projections: 1,
      receipts: 1,
      references: ["<parent-alpha@example.test>"],
      immutableResourceId: `${providerSubjectId}:18d9e6f33a20c001`
    });

    const task = await repository.getById(ownerId, firstTaskId);
    expect(task?.externalWorkOrigin).toBeNull();
    expect(task?.integrationSourceOrigin).toEqual(
      expect.objectContaining({
        kind: "gmail",
        accountLabel: "alpha@example.test",
        connectionState: "connected",
        sourceState: "available",
        draftThreadAvailable: true,
        linkVersion: 1
      })
    );
    expect(task?.integrationSourceOrigin).not.toHaveProperty("messageId");
    expect(task?.integrationSourceOrigin).not.toHaveProperty("threadId");
    await expect(
      repository.getGmailRetainedDraftThread(ownerId, {
        taskId: firstTaskId,
        connectionId
      })
    ).resolves.toEqual({
      threadId: "18d9e6f33a20c002",
      inReplyTo: "<synthetic-alpha@example.test>",
      references: ["<parent-alpha@example.test>"]
    });
    await expect(
      repository.getGmailRetainedDraftThread(ownerId, {
        taskId: firstTaskId,
        connectionId: "c3000000-0000-4000-8000-000000000099"
      })
    ).resolves.toBeNull();
  });

  it("fails source actions closed for unhealthy connections and unavailable resources", async () => {
    const repository = createTaskRepository(harness.database, {
      createSourceIdentityDigest: sourceIdentityDigest
    });
    const created = await repository.createFromGmailCurrentMessage(ownerId, captureInput());
    await harness.queryRows(
      `update integration_connections
          set health = 'reauthorization_required', state = 'permission_required'
        where owner_id = $1::uuid and id = $2::uuid`,
      [ownerId, connectionId]
    );

    await expect(repository.listTaskIntegrationSources(ownerId, firstTaskId)).resolves.toEqual([
      expect.objectContaining({
        connectionState: "disconnected",
        externalHref: null,
        sourceState: "unavailable",
        draftThreadAvailable: false
      })
    ]);
    await expect(
      repository.getGmailRetainedDraftThread(ownerId, {
        taskId: firstTaskId,
        connectionId
      })
    ).resolves.toBeNull();

    await harness.queryRows(
      `update integration_connections
          set health = 'healthy', state = null
        where owner_id = $1::uuid and id = $2::uuid`,
      [ownerId, connectionId]
    );
    await harness.queryRows(
      `update integration_source_resources
          set lifecycle_state = 'tombstoned',
              lifecycle_version = lifecycle_version + 1,
              tombstoned_at = $3,
              tombstone_reason = 'permission_lost',
              updated_at = $3
        where owner_id = $1::uuid and id = $2::uuid`,
      [ownerId, created.resourceId, new Date("2026-09-02T08:05:00.000Z")]
    );
    await expect(repository.listTaskIntegrationSources(ownerId, firstTaskId)).resolves.toEqual([
      expect.objectContaining({
        connectionState: "connected",
        externalHref: null,
        sourceState: "unavailable",
        draftThreadAvailable: false
      })
    ]);
    await expect(
      repository.getGmailRetainedDraftThread(ownerId, {
        taskId: firstTaskId,
        connectionId
      })
    ).resolves.toBeNull();
  });

  it("globally resolves a verified subject hash to exactly one owner-safe Gmail connection", async () => {
    const repository = createGmailIntegrationConnectionRepository(harness.database);

    await expect(
      repository.resolveConnectionByProviderSubjectHashes([
        { hash: digest("f"), keyVersion: "retired" },
        { hash: digest("a"), keyVersion: "v1" }
      ])
    ).resolves.toEqual({
      ownerId,
      connectionId,
      providerSubjectId,
      health: "healthy",
      state: null,
      grantedScopes: connectionScopes
    });
    await expect(
      repository.resolveConnectionByProviderSubjectHashes([{ hash: digest("f"), keyVersion: "v1" }])
    ).rejects.toEqual(new GmailProviderSubjectConnectionResolutionError("not_found"));
    await expect(
      repository.resolveConnectionByProviderSubjectHashes([
        { hash: digest("a"), keyVersion: "retired" }
      ])
    ).rejects.toEqual(new GmailProviderSubjectConnectionResolutionError("not_found"));

    const otherProviderSubjectId = "c2000000-0000-4000-8000-000000000002";
    const otherConnectionId = "c3000000-0000-4000-8000-000000000002";
    await harness.queryRows(
      `insert into integration_provider_subjects (
         id, owner_id, provider, provider_instance,
         provider_subject_hash, provider_subject_key_version, created_at, updated_at
       ) values ($1::uuid, $2::uuid, 'gmail', 'gmail.google.com', $3, 'v1', $4, $4)`,
      [otherProviderSubjectId, otherOwnerId, digest("c"), now]
    );
    await harness.queryRows(
      `insert into integration_connections (
         id, owner_id, provider_subject_id, provider_account_hash,
         provider_account_key_version, grant_revision, account_label, granted_scopes,
         secret_ciphertext, secret_nonce, secret_auth_tag, secret_key_version,
         health, connected_at, last_confirmed_at, created_at, updated_at
       ) values (
         $1::uuid, $2::uuid, $3::uuid, $4, 'v1', 1, 'other@example.test', $5::text[],
         $6, $7, $8, 'v1', 'healthy', $9, $9, $9, $9
       )`,
      [
        otherConnectionId,
        otherOwnerId,
        otherProviderSubjectId,
        digest("d"),
        `{${connectionScopes.join(",")}}`,
        "D".repeat(32),
        "E".repeat(16),
        "F".repeat(22),
        now
      ]
    );

    await expect(
      repository.resolveConnectionByProviderSubjectHashes([
        { hash: digest("a"), keyVersion: "v1" },
        { hash: digest("c"), keyVersion: "v1" }
      ])
    ).rejects.toEqual(new GmailProviderSubjectConnectionResolutionError("ambiguous"));
  });

  it("replays one interaction exactly and deduplicates a second interaction by source identity", async () => {
    const repository = createTaskRepository(harness.database, {
      createSourceIdentityDigest: sourceIdentityDigest
    });
    const input = captureInput();
    const created = await repository.createFromGmailCurrentMessage(ownerId, input);

    await expect(
      repository.createFromGmailCurrentMessage(ownerId, {
        ...input,
        capturedAt: new Date("2026-09-02T08:00:05.000Z")
      })
    ).resolves.toEqual(created);
    await expect(
      repository.createFromGmailCurrentMessage(
        ownerId,
        captureInput({ interactionId: secondInteractionId, id: secondTaskId })
      )
    ).resolves.toEqual({ ...created, result: "already_linked" });
    await expect(
      repository.createFromGmailCurrentMessage(ownerId, {
        ...input,
        title: "Different title",
        requestDigest: digest("f")
      })
    ).rejects.toEqual(
      new TaskConflictError("The Gmail interaction was already used for another capture.")
    );
    await expect(
      harness.queryRows<{ tasks: number; links: number; receipts: number }>(
        `select
           (select count(*)::int from tasks where owner_id = $1::uuid) as tasks,
           (select count(*)::int from task_integration_source_links where owner_id = $1::uuid) as links,
           (select count(*)::int from gmail_capture_receipts where owner_id = $1::uuid) as receipts`,
        [ownerId]
      )
    ).resolves.toEqual([{ tasks: 1, links: 1, receipts: 2 }]);
  });

  it("retains a disconnected source and replays its durable receipt", async () => {
    const repository = createTaskRepository(harness.database, {
      createSourceIdentityDigest: sourceIdentityDigest
    });
    const input = captureInput();
    const created = await repository.createFromGmailCurrentMessage(ownerId, input);

    await harness.queryRows(
      `delete from integration_connections where owner_id = $1::uuid and id = $2::uuid`,
      [ownerId, connectionId]
    );
    await harness.queryRows(
      `delete from integration_provider_subjects where owner_id = $1::uuid and id = $2::uuid`,
      [ownerId, providerSubjectId]
    );

    await expect(repository.createFromGmailCurrentMessage(ownerId, input)).resolves.toEqual(
      created
    );
    const task = await repository.getById(ownerId, firstTaskId);
    expect(task?.integrationSourceOrigin).toEqual(
      expect.objectContaining({
        accountLabel: "alpha@example.test",
        connectionState: "disconnected",
        sourceState: "unavailable"
      })
    );
  });

  it("preserves exact identity across disconnect and heals the source on reconnect", async () => {
    const repository = createTaskRepository(harness.database, {
      createSourceIdentityDigest: sourceIdentityDigest
    });
    const drafts = createExternalDraftRepository(harness.database);
    const created = await repository.createFromGmailCurrentMessage(ownerId, captureInput());

    await expect(
      drafts.purgeConnectionWithCommands(ownerId, connectionId, "gmail", now)
    ).resolves.toMatchObject({ connectionDeleted: true });
    await expect(repository.listTaskIntegrationSources(ownerId, firstTaskId)).resolves.toEqual([
      expect.objectContaining({
        linkId: created.linkId,
        connectionState: "disconnected",
        externalHref: null,
        sourceState: "unavailable",
        draftThreadAvailable: false
      })
    ]);
    await expect(
      harness.queryRows<{ accountLabel: string | null; replyTo: string | null; subject: string }>(
        `select account_label as "accountLabel", reply_to as "replyTo", subject
           from gmail_message_source_projections
          where owner_id = $1::uuid and resource_id = $2::uuid`,
        [ownerId, created.resourceId]
      )
    ).resolves.toEqual([{ accountLabel: null, replyTo: null, subject: "Gmail message" }]);
    await expect(
      harness.queryRows<{ id: string }>(
        `select id from integration_provider_subjects where owner_id = $1::uuid and id = $2::uuid`,
        [ownerId, providerSubjectId]
      )
    ).resolves.toEqual([{ id: providerSubjectId }]);

    const reconnectedId = "c3000000-0000-4000-8000-000000000009";
    await harness.queryRows(
      `update integration_provider_subjects
          set provider_subject_hash = $3, provider_subject_key_version = 'v2', updated_at = $4
        where owner_id = $1::uuid and id = $2::uuid`,
      [ownerId, providerSubjectId, digest("f"), new Date("2026-09-02T09:00:00.000Z")]
    );
    await harness.queryRows(
      `insert into integration_connections (
         id, owner_id, provider_subject_id, provider_account_hash,
         provider_account_key_version, grant_revision, account_label, granted_scopes,
         secret_ciphertext, secret_nonce, secret_auth_tag, secret_key_version,
         health, connected_at, last_confirmed_at, created_at, updated_at
       ) values (
         $1::uuid, $2::uuid, $3::uuid, $4, 'v2', 1, 'reconnected@example.test', $5::text[],
         $6, $7, $8, 'v2', 'healthy', $9, $9, $9, $9
       )`,
      [
        reconnectedId,
        ownerId,
        providerSubjectId,
        digest("9"),
        `{${connectionScopes.join(",")}}`,
        "G".repeat(32),
        "H".repeat(16),
        "I".repeat(22),
        new Date("2026-09-02T09:00:00.000Z")
      ]
    );

    await expect(
      repository.createFromGmailCurrentMessage(
        ownerId,
        captureInput({
          interactionId: secondInteractionId,
          requestDigest: digest("7"),
          connectionId: reconnectedId,
          id: secondTaskId,
          capturedAt: new Date("2026-09-02T09:00:00.000Z")
        })
      )
    ).resolves.toEqual({ ...created, connectionId: reconnectedId, result: "already_linked" });
    await expect(repository.listTaskIntegrationSources(ownerId, firstTaskId)).resolves.toEqual([
      expect.objectContaining({
        linkId: created.linkId,
        accountLabel: "reconnected@example.test",
        connectionState: "connected",
        sourceState: "available"
      })
    ]);
    await expect(
      repository.getGmailRetainedDraftThread(ownerId, {
        taskId: firstTaskId,
        connectionId: reconnectedId
      })
    ).resolves.toMatchObject({ threadId: "18d9e6f33a20c002" });
  });

  it("purges retained Gmail sources before full owner deletion", async () => {
    const repository = createTaskRepository(harness.database, {
      createSourceIdentityDigest: sourceIdentityDigest
    });
    await repository.createFromGmailCurrentMessage(ownerId, captureInput());

    await expect(
      createExternalDraftRepository(harness.database).purgeOwnerProviderData(ownerId, "gmail", now)
    ).resolves.toMatchObject({
      connectionsPurged: 1,
      providerSubjectsPurged: 1,
      sourceResourcesPurged: 1
    });
    await expect(repository.listTaskIntegrationSources(ownerId, firstTaskId)).resolves.toEqual([]);
    await expect(repository.getById(ownerId, firstTaskId)).resolves.not.toBeNull();
    await expect(
      harness.queryRows<{ captures: number; links: number; resources: number }>(
        `select
           (select count(*)::int from gmail_capture_receipts where owner_id = $1::uuid) as captures,
           (select count(*)::int from task_integration_source_links where owner_id = $1::uuid) as links,
           (select count(*)::int from integration_source_resources where owner_id = $1::uuid and provider = 'gmail') as resources`,
        [ownerId]
      )
    ).resolves.toEqual([{ captures: 0, links: 0, resources: 0 }]);
  });

  it("removes orphaned Gmail persistence after permanent task deletion", async () => {
    const repository = createTaskRepository(harness.database, {
      createSourceIdentityDigest: sourceIdentityDigest
    });
    const created = await repository.createFromGmailCurrentMessage(ownerId, captureInput());
    const task = await repository.getById(ownerId, created.taskId);
    expect(task).not.toBeNull();
    const trashed = await repository.trash(ownerId, created.taskId, {
      expectedVersion: task!.version
    });
    await repository.permanentlyDelete(ownerId, created.taskId, {
      expectedVersion: trashed.version
    });

    await expect(
      harness.queryRows<{
        captures: number;
        links: number;
        projections: number;
        resources: number;
      }>(
        `select
           (select count(*)::int from gmail_capture_receipts where owner_id = $1::uuid) as captures,
           (select count(*)::int from task_integration_source_links where owner_id = $1::uuid) as links,
           (select count(*)::int from gmail_message_source_projections where owner_id = $1::uuid) as projections,
           (select count(*)::int from integration_source_resources where owner_id = $1::uuid and provider = 'gmail') as resources`,
        [ownerId]
      )
    ).resolves.toEqual([{ captures: 0, links: 0, projections: 0, resources: 0 }]);
  });

  it("enforces owner/account availability and allows recapture after an explicit detach", async () => {
    const repository = createTaskRepository(harness.database, {
      createSourceIdentityDigest: sourceIdentityDigest
    });
    await expect(
      repository.createFromGmailCurrentMessage(otherOwnerId, captureInput())
    ).rejects.toEqual(new TaskConflictError("The Gmail account is unavailable for capture."));

    const created = await repository.createFromGmailCurrentMessage(ownerId, captureInput());
    await expect(
      repository.detachIntegrationSource(ownerId, {
        taskId: created.taskId,
        linkId: created.linkId,
        expectedLinkVersion: 1,
        idempotencyKey: detachIdempotencyKey
      })
    ).resolves.toEqual({ taskId: created.taskId, linkId: created.linkId, detached: true });
    await expect(
      repository.detachIntegrationSource(ownerId, {
        taskId: created.taskId,
        linkId: created.linkId,
        expectedLinkVersion: 1,
        idempotencyKey: detachIdempotencyKey
      })
    ).resolves.toEqual({ taskId: created.taskId, linkId: created.linkId, detached: true });
    await expect(repository.listTaskIntegrationSources(ownerId, created.taskId)).resolves.toEqual(
      []
    );

    const recaptured = await repository.createFromGmailCurrentMessage(
      ownerId,
      captureInput({ interactionId: thirdInteractionId, id: secondTaskId })
    );
    expect(recaptured).toMatchObject({ taskId: secondTaskId, result: "created" });
    await expect(
      harness.queryRows<{ active: number; detached: number; resources: number }>(
        `select
           count(*) filter (where state = 'active')::int as active,
           count(*) filter (where state = 'detached')::int as detached,
           (select count(*)::int from integration_source_resources where owner_id = $1::uuid) as resources
         from task_integration_source_links where owner_id = $1::uuid`,
        [ownerId]
      )
    ).resolves.toEqual([{ active: 1, detached: 1, resources: 1 }]);
  });
});
