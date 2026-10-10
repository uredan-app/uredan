import { createHash, randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createLinearAdministrationRepository,
  createLinearIssuePublicationRepository,
  createLinearAvailableWorkRepository,
  createLinearCaptureResourceRepository,
  createLinearConnectionRepository,
  createLinearCredentialRepository,
  createLinearTaskSourceRepository,
  createProfileRepository,
  createTaskRepository,
  type AcknowledgeLinearIssuePublicationInput,
  type BeginLinearIssuePublicationInput,
  type LinearIssuePublication
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";
import { seedLinearAccount } from "./fixtures/linear-account";
import { linearFixture as f, syntheticLinearResource } from "./fixtures/linear-work";

const describePostgres =
  process.env.UREDAN_RUN_DB_INTEGRATION === "1" ? describe.sequential : describe.skip;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
let harness: PostgresTestHarness;
let input: BeginLinearIssuePublicationInput;
const repository = () => createLinearIssuePublicationRepository(harness.database);
const lookupKey = (row: LinearIssuePublication) => ({
  operationId: row.operationId,
  requestDigest: row.requestDigest
});
const key = (row: LinearIssuePublication) => ({
  operationId: row.operationId,
  requestDigest: row.requestDigest,
  dispatchToken: row.dispatchToken
});

async function begin(overrides: Partial<BeginLinearIssuePublicationInput> = {}) {
  const result = await repository().begin(f.owner, { ...input, ...overrides });
  if (result.kind !== "dispatch") throw new Error("Synthetic operation was not claimed.");
  return result.operation;
}
function acknowledgement(row: LinearIssuePublication): AcknowledgeLinearIssuePublicationInput {
  return {
    ...key(row),
    workspaceId: row.workspaceId,
    teamId: row.teamId,
    projectId: row.projectId,
    issueId: row.recoveryIssueId ?? randomUUID(),
    issueIdentifier: "SYN-23",
    issueUrl: "https://linear.app/synthetic/issue/SYN-23/synthetic-result"
  };
}
async function count() {
  return (
    await harness.queryRows<{ count: number }>(
      "select count(*)::int as count from linear_issue_publications where owner_id=$1",
      [f.owner]
    )
  )[0]!.count;
}
async function source(
  row: LinearIssuePublication,
  overrides: {
    taskId?: string;
    provider?: string;
    issueId?: string;
    digest?: string;
    state?: string;
  } = {}
) {
  const provider = overrides.provider ?? "linear";
  const issueId = overrides.issueId ?? row.issueId!;
  const resourceId = randomUUID();
  const linkId = randomUUID();
  const identityDigest =
    overrides.digest ??
    hash(
      JSON.stringify([
        "uredan-source-identity-v1",
        f.owner,
        provider,
        row.workspaceId,
        "issue",
        issueId
      ])
    );
  await harness.queryRows(
    "insert into integration_source_resources (id,owner_id,provider,provider_instance,resource_type,immutable_resource_id,source_identity_digest) values ($1,$2,$3,$4,'issue',$5,$6)",
    [resourceId, f.owner, provider, row.workspaceId, issueId, identityDigest]
  );
  await harness.queryRows(
    "insert into task_integration_source_links (id,owner_id,task_id,resource_id,provider,relationship_mode,direction_policy_version,state,detached_at,detached_reason) values ($1,$2,$3,$4,$5,'attached','linear.issue-create.v1',$6,case when $6='detached' then now() else null end,case when $6='detached' then 'user_unlinked' else null end)",
    [
      linkId,
      f.owner,
      overrides.taskId ?? row.taskId,
      resourceId,
      provider,
      overrides.state ?? "active"
    ]
  );
  return linkId;
}

describePostgres("Linear publication durable single-dispatch storage", () => {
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
    await harness.seedAuthUsers([f.owner, f.otherOwner]);
    for (const userId of [f.owner, f.otherOwner]) {
      await createProfileRepository(harness.database).ensureWithTrial({
        userId,
        timezone: "Europe/Zagreb",
        now: new Date()
      });
    }
    const { connection } = await seedLinearAccount(harness, []);
    await harness.queryRows(
      "update integration_connections set granted_scopes=array['read','issues:create'],grant_revision=2 where owner_id=$1 and id=$2",
      [f.owner, connection.id]
    );
    const task = await createTaskRepository(harness.database).create(f.owner, {
      title: "Private synthetic task title",
      notes: "Private synthetic notes stay local",
      plannedDate: null,
      plannedMinutes: null
    });
    const [time] = await harness.queryRows<{ expires: Date }>(
      "select clock_timestamp()+interval '5 minutes' as expires"
    );
    input = {
      operationId: randomUUID(),
      taskId: task.id,
      taskVersion: task.version,
      connectionId: connection.id,
      providerSubjectId: connection.providerSubjectId,
      workspaceId: f.workspace,
      viewerId: f.viewer,
      workspaceUrlKey: "synthetic",
      grantRevision: 2,
      scopeVersion: 1,
      teamId: f.team,
      projectId: null,
      policyDigest: hash("policy"),
      catalogDigest: hash("catalog"),
      reviewDigest: hash("review"),
      contentDigest: hash("content"),
      requestDigest: hash("request"),
      conformanceDigest: hash("synthetic binding, not live certification"),
      reviewExpiresAt: time!.expires,
      recoveryIssueId: null
    };
  });

  it("commits one content-free dispatch claim and returns identical intent without a second claim", async () => {
    const row = await begin();
    const replay = await repository().begin(f.owner, input);
    expect(replay).toEqual({ kind: "existing", operation: row });
    expect(row.dispatchExpiresAt.getTime() - row.createdAt.getTime()).toBe(120_000);
    expect(await count()).toBe(1);
    expect(JSON.stringify(row)).not.toContain("Private synthetic");
    expect(await repository().findPendingForTask(f.owner, row.taskId)).toEqual(row);
    expect(await repository().get(f.owner, lookupKey(row))).toEqual(row);
  });

  it("reads an operation only for its exact owner and task, without a current grant", async () => {
    const row = await begin();
    await harness.queryRows(
      "update integration_connections set state='disconnected' where owner_id=$1 and id=$2",
      [f.owner, row.connectionId]
    );
    expect(
      await repository().getForTask(f.owner, { taskId: row.taskId, operationId: row.operationId })
    ).toEqual(row);
    expect(
      await repository().getForTask(f.owner, { taskId: randomUUID(), operationId: row.operationId })
    ).toBeNull();
    expect(
      await repository().getForTask(f.otherOwner, {
        taskId: row.taskId,
        operationId: row.operationId
      })
    ).toBeNull();
    expect(
      await repository().getForTask(f.owner, { taskId: row.taskId, operationId: randomUUID() })
    ).toBeNull();
  });

  it("revalidates the sole current dispatch and refuses substituted tokens", async () => {
    const row = await begin();
    await expect(repository().assertDispatchReady(f.owner, key(row))).resolves.toBeUndefined();
    await expect(
      repository().assertDispatchReady(f.owner, { ...key(row), dispatchToken: randomUUID() })
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(repository().assertDispatchReady(f.otherOwner, key(row))).rejects.toMatchObject({
      code: "not_found"
    });
  });

  it.each([
    "task_version",
    "trash",
    "read_grant",
    "grant_revision",
    "scope_revision",
    "paused",
    "selection",
    "health",
    "backoff",
    "expired_token",
    "expired_review",
    "expired_claim",
    "uncertain",
    "acknowledged",
    "source",
    "deletion_fence"
  ] as const)("rejects changed pre-I/O authority after beginning: %s", async (condition) => {
    const row = await begin();
    if (condition === "task_version")
      await harness.queryRows("update tasks set version=version+1 where owner_id=$1 and id=$2", [
        f.owner,
        row.taskId
      ]);
    if (condition === "trash")
      await createTaskRepository(harness.database).trash(f.owner, row.taskId);
    if (condition === "read_grant")
      await harness.queryRows(
        "update integration_connections set granted_scopes=array['read'] where owner_id=$1 and id=$2",
        [f.owner, row.connectionId]
      );
    if (condition === "grant_revision")
      await harness.queryRows(
        "update integration_connections set grant_revision=grant_revision+1 where owner_id=$1 and id=$2",
        [f.owner, row.connectionId]
      );
    if (condition === "scope_revision")
      await harness.queryRows(
        "update linear_connection_scopes set version=version+1 where owner_id=$1 and connection_id=$2",
        [f.owner, row.connectionId]
      );
    if (condition === "paused")
      await harness.queryRows(
        "update linear_connection_scopes set paused=true where owner_id=$1 and connection_id=$2",
        [f.owner, row.connectionId]
      );
    if (condition === "selection")
      await harness.queryRows(
        "update linear_connection_scopes set selected_scope=$3::jsonb where owner_id=$1 and connection_id=$2",
        [
          f.owner,
          row.connectionId,
          JSON.stringify({
            teams: [{ teamId: f.otherTeam, projectIds: null, includeUnprojected: true }]
          })
        ]
      );
    if (condition === "health")
      await harness.queryRows(
        "update integration_connections set health='degraded' where owner_id=$1 and id=$2",
        [f.owner, row.connectionId]
      );
    if (condition === "backoff")
      await harness.queryRows(
        "update integration_connections set retry_not_before=now()+interval '5 minutes' where owner_id=$1 and id=$2",
        [f.owner, row.connectionId]
      );
    if (condition === "expired_token")
      await harness.queryRows(
        "update integration_connections set access_token_expires_at=now()-interval '1 minute' where owner_id=$1 and id=$2",
        [f.owner, row.connectionId]
      );
    if (condition === "expired_review")
      await harness.queryRows(
        "update linear_issue_publications set created_at=created_at-interval '1 minute',dispatch_expires_at=dispatch_expires_at-interval '1 minute',review_expires_at=now()-interval '1 second' where owner_id=$1 and operation_id=$2",
        [f.owner, row.operationId]
      );
    if (condition === "expired_claim")
      await harness.queryRows(
        "update linear_issue_publications set created_at=created_at-interval '3 minutes',dispatch_expires_at=dispatch_expires_at-interval '3 minutes' where owner_id=$1 and operation_id=$2",
        [f.owner, row.operationId]
      );
    if (condition === "uncertain") await repository().markUncertain(f.owner, key(row));
    if (condition === "acknowledged") await repository().acknowledge(f.owner, acknowledgement(row));
    if (condition === "source") await source(row, { issueId: randomUUID() });
    if (condition === "deletion_fence")
      await harness.queryRows(
        "insert into calendar_account_deletion_fences (owner_id,claim_token,started_at,claim_expires_at) values ($1,$2,now(),now()+interval '10 minutes')",
        [f.owner, randomUUID()]
      );
    await expect(repository().assertDispatchReady(f.owner, key(row))).rejects.toMatchObject({
      code: "authority_changed"
    });
    expect(await count()).toBe(1);
  });

  it.each([
    "requestDigest",
    "contentDigest",
    "reviewDigest",
    "catalogDigest",
    "policyDigest",
    "conformanceDigest"
  ] as const)("rejects substituted %s on an existing operation", async (field) => {
    await begin();
    await expect(
      repository().begin(f.owner, { ...input, [field]: hash("substituted") })
    ).rejects.toMatchObject({ code: "conflict" });
    expect(await count()).toBe(1);
  });

  it("rejects a changed destination, account, version, recovery identity or expiry despite an unchanged request digest", async () => {
    await begin();
    for (const change of [
      { teamId: f.otherTeam },
      { projectId: randomUUID() },
      { connectionId: randomUUID() },
      { taskVersion: input.taskVersion + 1 },
      { recoveryIssueId: randomUUID() },
      { reviewExpiresAt: new Date(input.reviewExpiresAt.getTime() + 1) }
    ]) {
      await expect(repository().begin(f.owner, { ...input, ...change })).rejects.toMatchObject({
        code: "conflict"
      });
    }
  });

  it("coalesces simultaneous same-key confirmations into one dispatch claim", async () => {
    const results = await Promise.all([
      repository().begin(f.owner, input),
      repository().begin(f.owner, input)
    ]);
    expect(results.map(({ kind }) => kind).sort()).toEqual(["dispatch", "existing"]);
    expect(results[0]!.operation.dispatchToken).toBe(results[1]!.operation.dispatchToken);
    expect(await count()).toBe(1);
  });

  it("fences simultaneous distinct-key confirmations for one task", async () => {
    const results = await Promise.allSettled([
      repository().begin(f.owner, input),
      repository().begin(f.owner, { ...input, operationId: randomUUID() })
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({
      reason: { code: "publication_pending" }
    });
    expect(await count()).toBe(1);
  });

  it("keeps a pending task fenced across independent accounts", async () => {
    await begin();
    const { connection } = await seedLinearAccount(harness, [], f.otherViewer);
    await expect(
      repository().begin(f.owner, {
        ...input,
        operationId: randomUUID(),
        connectionId: connection.id,
        providerSubjectId: connection.providerSubjectId,
        viewerId: f.otherViewer,
        grantRevision: 1
      })
    ).rejects.toMatchObject({ code: "publication_pending" });
  });

  it("never reclaims an expired dispatch lease or uncertain hold", async () => {
    const row = await begin();
    await harness.queryRows(
      "update linear_issue_publications set created_at=created_at-interval '3 minutes',dispatch_expires_at=dispatch_expires_at-interval '3 minutes' where owner_id=$1 and operation_id=$2",
      [f.owner, row.operationId]
    );
    const replay = await repository().begin(f.owner, input);
    expect(replay.kind).toBe("existing");
    expect(replay.operation.dispatchToken).toBe(row.dispatchToken);
    expect(replay.operation.dispatchExpiresAt).not.toEqual(row.dispatchExpiresAt);
    const uncertain = await repository().markUncertain(f.owner, key(row));
    expect(uncertain.state).toBe("creation_uncertain");
    expect((await repository().begin(f.owner, input)).kind).toBe("existing");
    await expect(
      repository().begin(f.owner, { ...input, operationId: randomUUID() })
    ).rejects.toMatchObject({ code: "publication_pending" });
  });

  it("records proven local non-dispatch without recycling the original operation key", async () => {
    const row = await begin();
    const terminal = await repository().recordRequestNotSent(f.owner, key(row));
    expect(terminal.state).toBe("not_created");
    expect(terminal.nonCreationReason).toBe("request_not_sent");
    expect(await repository().recordRequestNotSent(f.owner, key(row))).toEqual(terminal);
    expect((await repository().begin(f.owner, input)).kind).toBe("existing");
    expect(await repository().findPendingForTask(f.owner, input.taskId)).toBeNull();
    await expect(repository().acknowledge(f.owner, acknowledgement(row))).rejects.toMatchObject({
      code: "conflict"
    });
    expect((await begin({ operationId: randomUUID() })).state).toBe("dispatching");
  });

  it("does not turn uncertainty or expired dispatch into a noncreation assertion", async () => {
    const row = await begin();
    await harness.queryRows(
      "update linear_issue_publications set created_at=created_at-interval '3 minutes',dispatch_expires_at=dispatch_expires_at-interval '3 minutes' where owner_id=$1 and operation_id=$2",
      [f.owner, row.operationId]
    );
    await expect(repository().recordRequestNotSent(f.owner, key(row))).rejects.toMatchObject({
      code: "conflict"
    });
    await repository().markUncertain(f.owner, key(row));
    await expect(repository().recordRequestNotSent(f.owner, key(row))).rejects.toMatchObject({
      code: "conflict"
    });
    expect((await repository().get(f.owner, lookupKey(row)))?.state).toBe("creation_uncertain");
  });

  it.each([
    "read_only_grant",
    "broad_grant",
    "changed_grant",
    "paused_scope",
    "changed_scope",
    "unselected_team",
    "restricted_project",
    "unprojected_excluded",
    "unhealthy_account",
    "disconnected_account",
    "backoff",
    "expired_token"
  ] as const)("rejects changed authority: %s", async (condition) => {
    if (condition === "read_only_grant")
      await harness.queryRows(
        "update integration_connections set granted_scopes=array['read'] where owner_id=$1",
        [f.owner]
      );
    if (condition === "broad_grant")
      await harness.queryRows(
        "update integration_connections set granted_scopes=array['read','write'] where owner_id=$1",
        [f.owner]
      );
    if (condition === "changed_grant")
      await harness.queryRows(
        "update integration_connections set grant_revision=3 where owner_id=$1",
        [f.owner]
      );
    if (condition === "paused_scope")
      await harness.queryRows("update linear_connection_scopes set paused=true where owner_id=$1", [
        f.owner
      ]);
    if (condition === "changed_scope")
      await harness.queryRows("update linear_connection_scopes set version=2 where owner_id=$1", [
        f.owner
      ]);
    if (condition === "unselected_team") input = { ...input, teamId: f.otherTeam };
    if (condition === "restricted_project" || condition === "unprojected_excluded") {
      await harness.queryRows(
        "update linear_connection_scopes set selected_scope=$2::jsonb where owner_id=$1",
        [
          f.owner,
          JSON.stringify({
            teams: [
              {
                teamId: f.team,
                projectIds: [],
                includeUnprojected: condition !== "unprojected_excluded"
              }
            ]
          })
        ]
      );
      if (condition === "restricted_project") input = { ...input, projectId: randomUUID() };
    }
    if (condition === "unhealthy_account")
      await harness.queryRows(
        "update integration_connections set health='reauthorization_required' where owner_id=$1",
        [f.owner]
      );
    if (condition === "disconnected_account")
      await harness.queryRows(
        "update integration_connections set state='disconnected' where owner_id=$1",
        [f.owner]
      );
    if (condition === "backoff")
      await harness.queryRows(
        "update integration_connections set retry_not_before=now()+interval '5 minutes' where owner_id=$1",
        [f.owner]
      );
    if (condition === "expired_token")
      await harness.queryRows(
        "update integration_connections set access_token_expires_at=now()-interval '1 minute' where owner_id=$1",
        [f.owner]
      );
    await expect(repository().begin(f.owner, input)).rejects.toMatchObject({
      code: "authority_changed"
    });
    expect(await count()).toBe(0);
  });

  it("rejects foreign/missing/trashed/stale tasks and expired/future reviews", async () => {
    const other = await createTaskRepository(harness.database).create(f.otherOwner, {
      title: "Other owner",
      plannedDate: null,
      plannedMinutes: null
    });
    for (const taskId of [other.id, randomUUID()])
      await expect(repository().begin(f.owner, { ...input, taskId })).rejects.toMatchObject({
        code: "authority_changed"
      });
    await expect(
      repository().begin(f.owner, { ...input, taskVersion: input.taskVersion + 1 })
    ).rejects.toMatchObject({ code: "authority_changed" });
    for (const offset of [-600_000, 3_600_000])
      await expect(
        repository().begin(f.owner, {
          ...input,
          reviewExpiresAt: new Date(input.reviewExpiresAt.getTime() + offset)
        })
      ).rejects.toMatchObject({ code: "authority_changed" });
    await createTaskRepository(harness.database).trash(f.owner, input.taskId, {
      expectedVersion: input.taskVersion
    });
    await expect(repository().begin(f.owner, input)).rejects.toMatchObject({
      code: "authority_changed"
    });
    expect(await count()).toBe(0);
  });

  it("allows a completed owned task and a permitted project selection", async () => {
    const projectId = randomUUID();
    await harness.queryRows("update tasks set completed_at=now() where owner_id=$1 and id=$2", [
      f.owner,
      input.taskId
    ]);
    await harness.queryRows(
      "update linear_connection_scopes set selected_scope=$2::jsonb where owner_id=$1",
      [
        f.owner,
        JSON.stringify({
          teams: [{ teamId: f.team, projectIds: [projectId], includeUnprojected: false }]
        })
      ]
    );
    expect((await begin({ projectId })).projectId).toBe(projectId);
  });

  it("rejects an active Linear source", async () => {
    const stub = {
      taskId: input.taskId,
      workspaceId: input.workspaceId,
      issueId: randomUUID()
    } as LinearIssuePublication;
    await source({ ...stub, issueId: randomUUID() });
    await expect(repository().begin(f.owner, input)).rejects.toMatchObject({
      code: "authority_changed"
    });
    expect(await count()).toBe(0);
  });

  it("does not treat an unrelated provider source as Linear publication authority", async () => {
    const stub = {
      taskId: input.taskId,
      workspaceId: input.workspaceId,
      issueId: randomUUID()
    } as LinearIssuePublication;
    await source(stub, { provider: "gmail" });
    expect((await begin()).state).toBe("dispatching");
  });

  it("reserves the supplied exact recovery identity before acknowledgement", async () => {
    const recoveryIssueId = randomUUID();
    await begin({ recoveryIssueId });
    const task = await createTaskRepository(harness.database).create(f.owner, {
      title: "Another task",
      plannedDate: null,
      plannedMinutes: null
    });
    await expect(
      repository().begin(f.owner, {
        ...input,
        operationId: randomUUID(),
        taskId: task.id,
        taskVersion: task.version,
        recoveryIssueId
      })
    ).rejects.toMatchObject({ code: "conflict" });
    expect(await count()).toBe(1);
  });

  it.each(["wrong_task", "wrong_provider", "wrong_digest", "detached"] as const)(
    "retains acknowledgement when local source proof is %s",
    async (condition) => {
      const row = await begin();
      const saved = await repository().acknowledge(f.owner, acknowledgement(row));
      const options: Parameters<typeof source>[1] = {};
      if (condition === "wrong_task")
        options.taskId = (
          await createTaskRepository(harness.database).create(f.owner, {
            title: "Another task",
            plannedDate: null,
            plannedMinutes: null
          })
        ).id;
      if (condition === "wrong_provider") options.provider = "gmail";
      if (condition === "wrong_digest") options.digest = hash("corrupt identity");
      if (condition === "detached") options.state = "detached";
      let linkedSourceId: string;
      if (condition === "wrong_digest") {
        await expect(source(saved, options)).rejects.toThrow();
        linkedSourceId = randomUUID();
      } else linkedSourceId = await source(saved, options);
      await expect(
        repository().completeLocalLink(f.owner, { ...key(row), linkedSourceId })
      ).rejects.toMatchObject({ code: "conflict" });
      expect(await repository().get(f.owner, lookupKey(row))).toEqual(saved);
    }
  );

  it("isolates operation and task recovery by owner and immutable request digest", async () => {
    const row = await begin();
    expect(await repository().get(f.otherOwner, lookupKey(row))).toBeNull();
    expect(await repository().findPendingForTask(f.otherOwner, row.taskId)).toBeNull();
    await expect(
      repository().get(f.owner, { ...lookupKey(row), requestDigest: hash("foreign intent") })
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(repository().markUncertain(f.otherOwner, key(row))).rejects.toMatchObject({
      code: "not_found"
    });
    await expect(
      repository().markUncertain(f.owner, { ...key(row), dispatchToken: randomUUID() })
    ).rejects.toMatchObject({ code: "conflict" });
  });

  it("rejects unknown/private fields before persistence", async () => {
    await expect(
      repository().begin(f.owner, {
        ...input,
        title: "Private body"
      } as BeginLinearIssuePublicationInput)
    ).rejects.toThrow();
    expect(await count()).toBe(0);
  });

  it("retains unknown evidence after connection removal and accepts exact late acknowledgement", async () => {
    const row = await begin();
    await repository().markUncertain(f.owner, key(row));
    await harness.queryRows("delete from integration_connections where owner_id=$1 and id=$2", [
      f.owner,
      input.connectionId
    ]);
    expect((await repository().get(f.owner, lookupKey(row)))?.state).toBe("creation_uncertain");
    const ack = acknowledgement(row);
    const saved = await repository().acknowledge(f.owner, ack);
    expect(saved.state).toBe("provider_acknowledged");
    expect(await repository().acknowledge(f.owner, ack)).toEqual(saved);
    expect(await repository().markUncertain(f.owner, key(row))).toEqual(saved);
    expect((await repository().begin(f.owner, input)).kind).toBe("existing");
  });

  it.each(["uncertain", "acknowledged", "linked", "detached"] as const)(
    "retains the %s publication receipt and local recovery after credential erasure",
    async (condition) => {
      const row = await begin({ recoveryIssueId: randomUUID() });
      if (condition === "uncertain") await repository().markUncertain(f.owner, key(row));
      else await repository().acknowledge(f.owner, acknowledgement(row));
      if (condition === "linked" || condition === "detached") {
        const linked = await repository().linkAcknowledgedIssue(f.owner, key(row));
        if (condition === "detached")
          await createTaskRepository(harness.database).detachIntegrationSourceV2(f.owner, {
            taskId: row.taskId,
            linkId: linked.linkedSourceId!,
            expectedLinkVersion: 1,
            idempotencyKey: randomUUID()
          });
      }
      const retained = await repository().get(f.owner, lookupKey(row));
      const task = await createTaskRepository(harness.database).getById(f.owner, row.taskId);
      const links = await harness.queryRows(
        "select * from task_integration_source_links where owner_id=$1 and task_id=$2",
        [f.owner, row.taskId]
      );
      const metadata = await harness.queryRows(
        "select * from linear_source_metadata where owner_id=$1",
        [f.owner]
      );
      await harness.queryRows(
        "update integration_connections set access_token_expires_at=clock_timestamp() where owner_id=$1 and id=$2",
        [f.owner, row.connectionId]
      );
      const credentials = createLinearCredentialRepository(harness.database);
      const refresh = await credentials.claimRefresh(f.owner, row.connectionId);
      if (refresh.kind !== "claimed") throw new Error("Missing synthetic refresh claim.");
      expect(
        await credentials.failRefresh(f.owner, row.connectionId, {
          claimToken: refresh.claim.claimToken,
          credentialDigest: refresh.claim.credentialDigest,
          reason: "invalid_grant"
        })
      ).toBe(true);
      expect(await repository().get(f.owner, lookupKey(row))).toEqual(retained);
      expect(await createTaskRepository(harness.database).getById(f.owner, row.taskId)).toEqual(
        task
      );
      expect(
        await harness.queryRows(
          "select * from task_integration_source_links where owner_id=$1 and task_id=$2",
          [f.owner, row.taskId]
        )
      ).toEqual(links);
      expect(
        await harness.queryRows("select * from linear_source_metadata where owner_id=$1", [f.owner])
      ).toEqual(metadata);
      expect(
        (await repository().begin(f.owner, { ...input, recoveryIssueId: row.recoveryIssueId })).kind
      ).toBe("existing");
      if (condition === "uncertain") {
        await expect(repository().assertDispatchReady(f.owner, key(row))).rejects.toMatchObject({
          code: "authority_changed"
        });
        await repository().acknowledge(f.owner, acknowledgement(row));
      }
      const recovered = await repository().linkAcknowledgedIssue(f.owner, key(row));
      expect(recovered.state).toBe("linked");
      const sources = await createLinearTaskSourceRepository(harness.database).listForTask(
        f.owner,
        row.taskId
      );
      if (condition === "detached") expect(sources).toEqual([]);
      else expect(sources).toMatchObject([{ identifier: "SYN-23", relationshipMode: "attached" }]);
      expect(
        await harness.queryRows(
          "select count(*)::int as count from linear_issue_publications where owner_id=$1",
          [f.owner]
        )
      ).toEqual([{ count: 1 }]);
    }
  );

  it("freezes acknowledged identity/destination/link and keeps known recovery IDs correlated", async () => {
    const row = await begin({ recoveryIssueId: randomUUID() });
    const ack = acknowledgement(row);
    for (const change of [
      { issueId: randomUUID() },
      { workspaceId: randomUUID() },
      { teamId: f.otherTeam },
      { projectId: randomUUID() },
      { issueUrl: "https://linear.app/other/issue/SYN-23/synthetic-result" },
      { issueIdentifier: "SYN-24" }
    ]) {
      await expect(repository().acknowledge(f.owner, { ...ack, ...change })).rejects.toMatchObject({
        code: "conflict"
      });
    }
    const saved = await repository().acknowledge(f.owner, ack);
    await expect(
      repository().acknowledge(f.owner, {
        ...ack,
        issueUrl: "https://linear.app/synthetic/issue/SYN-23/other-slug"
      })
    ).rejects.toMatchObject({ code: "conflict" });
    expect(await repository().get(f.owner, lookupKey(row))).toEqual(saved);
  });

  it.each([
    "https://linear.app/synthetic/issue/SYN-23/result?private=query",
    "https://linear.app/synthetic/issue/SYN-23/result#fragment",
    "https://linear.app/other/issue/SYN-23/result",
    "https://linear.app/synthetic/issue/SYN-24/result"
  ])(
    "database independently rejects an unsafe or uncorrelated receipt URL: %s",
    async (issueUrl) => {
      const row = await begin();
      await expect(
        harness.queryRows(
          "update linear_issue_publications set state='provider_acknowledged',issue_id=$3,issue_identifier='SYN-23',issue_url=$4,acknowledged_at=now(),updated_at=now() where owner_id=$1 and operation_id=$2",
          [f.owner, row.operationId, randomUUID(), issueUrl]
        )
      ).rejects.toThrow();
      expect(await repository().get(f.owner, lookupKey(row))).toEqual(row);
    }
  );

  it("rejects duplicate exact remote identity across tasks/operations", async () => {
    const a = await begin();
    const task = await createTaskRepository(harness.database).create(f.owner, {
      title: "Second task",
      plannedDate: null,
      plannedMinutes: null
    });
    const b = await begin({
      operationId: randomUUID(),
      taskId: task.id,
      taskVersion: task.version
    });
    const ack = acknowledgement(a);
    await repository().acknowledge(f.owner, ack);
    await expect(repository().acknowledge(f.owner, { ...ack, ...key(b) })).rejects.toMatchObject({
      code: "conflict"
    });
    expect((await repository().get(f.owner, lookupKey(b)))?.state).toBe("dispatching");
  });

  it("requires exact owned active issue provenance before releasing the task hold", async () => {
    const row = await begin();
    await expect(
      repository().completeLocalLink(f.owner, { ...key(row), linkedSourceId: randomUUID() })
    ).rejects.toMatchObject({ code: "conflict" });
    const saved = await repository().acknowledge(f.owner, acknowledgement(row));
    const wrong = await source(saved, { issueId: randomUUID() });
    await expect(
      repository().completeLocalLink(f.owner, { ...key(row), linkedSourceId: wrong })
    ).rejects.toMatchObject({ code: "conflict" });
    const linkId = await source(saved);
    await expect(
      repository().completeLocalLink(f.owner, { ...key(row), linkedSourceId: linkId })
    ).rejects.toMatchObject({ code: "conflict" });
    await harness.queryRows(
      "update task_integration_source_links set state='detached',detached_at=now(),detached_reason='user_unlinked' where owner_id=$1 and id=$2",
      [f.owner, wrong]
    );
    const complete = await repository().completeLocalLink(f.owner, {
      ...key(row),
      linkedSourceId: linkId
    });
    expect(complete.state).toBe("linked");
    expect(await repository().findPendingForTask(f.owner, row.taskId)).toBeNull();
    expect(
      await repository().completeLocalLink(f.owner, { ...key(row), linkedSourceId: linkId })
    ).toEqual(complete);
    await expect(
      repository().completeLocalLink(f.owner, { ...key(row), linkedSourceId: wrong })
    ).rejects.toMatchObject({ code: "conflict" });
    await harness.queryRows(
      "update task_integration_source_links set state='detached',detached_at=now(),detached_reason='user_unlinked' where owner_id=$1 and task_id=$2",
      [f.owner, row.taskId]
    );
    expect(
      await repository().completeLocalLink(f.owner, { ...key(row), linkedSourceId: linkId })
    ).toEqual(complete);
    expect(
      (
        await harness.queryRows(
          "select state from task_integration_source_links where owner_id=$1 and id=$2",
          [f.owner, linkId]
        )
      )[0]?.state
    ).toBe("detached");
    expect((await begin({ operationId: randomUUID() })).state).toBe("dispatching");
  });

  it("atomically links a minimal acknowledgement to the original task and emits one sync change", async () => {
    const row = await begin();
    const saved = await repository().acknowledge(f.owner, acknowledgement(row));
    const task = await createTaskRepository(harness.database).getById(f.owner, row.taskId);
    const linked = await repository().linkAcknowledgedIssue(f.owner, key(row));
    expect(linked.state).toBe("linked");
    expect(linked.linkedSourceId).not.toBeNull();
    const sources = await createLinearTaskSourceRepository(harness.database).listForTask(
      f.owner,
      row.taskId
    );
    expect(sources).toMatchObject([
      {
        linkId: linked.linkedSourceId,
        title: saved.issueIdentifier,
        identifier: saved.issueIdentifier,
        relationshipMode: "attached"
      }
    ]);
    const updated = await createTaskRepository(harness.database).getById(f.owner, row.taskId);
    expect(updated).toMatchObject({
      title: task!.title,
      notes: task!.notes,
      version: task!.version! + 1
    });
    expect(
      await harness.queryRows(
        "select change_kind,revision from task_changes where owner_id=$1 and task_id=$2 order by revision desc limit 1",
        [f.owner, row.taskId]
      )
    ).toEqual([{ change_kind: "upsert", revision: updated!.revision!.toString() }]);
    expect(await repository().linkAcknowledgedIssue(f.owner, key(row))).toEqual(linked);
    expect(
      (await createTaskRepository(harness.database).getById(f.owner, row.taskId))!.version
    ).toBe(updated!.version);
    expect(
      await harness.queryRows(
        "select count(*)::int as count from linear_work_observations where owner_id=$1",
        [f.owner]
      )
    ).toEqual([{ count: 0 }]);
    expect(
      JSON.stringify(
        await harness.queryRows("select * from linear_source_metadata where owner_id=$1", [f.owner])
      )
    ).not.toContain("Private synthetic");
  });

  it("serializes concurrent local recovery into one source, link and task revision", async () => {
    const row = await begin();
    await repository().acknowledge(f.owner, acknowledgement(row));
    const results = await Promise.all(
      Array.from({ length: 4 }, () => repository().linkAcknowledgedIssue(f.owner, key(row)))
    );
    expect(results.every((result) => result.linkedSourceId === results[0]!.linkedSourceId)).toBe(
      true
    );
    expect(
      await harness.queryRows(
        "select (select count(*)::int from integration_source_resources where owner_id=$1) as resources,(select count(*)::int from task_integration_source_links where owner_id=$1) as links,(select count(*)::int from task_changes where owner_id=$1) as changes",
        [f.owner]
      )
    ).toEqual([{ resources: 1, links: 1, changes: 2 }]);
  });

  it.each(["edited", "completed", "trash", "disconnected"] as const)(
    "recovers after %s without replacing local state or restoring a task",
    async (condition) => {
      const row = await begin();
      await repository().acknowledge(f.owner, acknowledgement(row));
      if (condition === "edited")
        await createTaskRepository(harness.database).update(f.owner, row.taskId, {
          title: "Changed local title",
          notes: "Changed local notes"
        });
      if (condition === "completed")
        await harness.queryRows(
          "update tasks set completed_at=clock_timestamp(),version=coalesce(version,0)+1 where owner_id=$1 and id=$2",
          [f.owner, row.taskId]
        );
      if (condition === "trash")
        await createTaskRepository(harness.database).trash(f.owner, row.taskId);
      if (condition === "disconnected")
        await createLinearConnectionRepository(harness.database).purgeConnection(
          f.owner,
          row.connectionId
        );
      const before = await harness.queryRows(
        "select title,notes,planned_date,completed_at,(select deleted_at from task_trash where owner_id=$1 and task_id=$2) as deleted_at from tasks where owner_id=$1 and id=$2",
        [f.owner, row.taskId]
      );
      expect((await repository().linkAcknowledgedIssue(f.owner, key(row))).state).toBe("linked");
      expect(
        await harness.queryRows(
          "select title,notes,planned_date,completed_at,(select deleted_at from task_trash where owner_id=$1 and task_id=$2) as deleted_at from tasks where owner_id=$1 and id=$2",
          [f.owner, row.taskId]
        )
      ).toEqual(before);
      const [latest] = await harness.queryRows(
        "select change_kind from task_changes where owner_id=$1 and task_id=$2 order by revision desc limit 1",
        [f.owner, row.taskId]
      );
      expect(latest!.change_kind).toBe(condition === "trash" ? "delete" : "upsert");
    }
  );

  it("preserves a later observed title/link and tombstone rather than reviving an old acknowledgement", async () => {
    const resource = syntheticLinearResource("issue", { title: "Later provider name" });
    const seeded = await seedLinearAccount(harness, [resource], f.otherViewer);
    const row = await begin();
    await repository().acknowledge(f.owner, {
      ...acknowledgement(row),
      issueId: resource.identity.immutableResourceId
    });
    await harness.queryRows(
      "update integration_source_resources set lifecycle_state='tombstoned',tombstoned_at=clock_timestamp(),tombstone_reason='provider_deleted',lifecycle_version=2 where owner_id=$1 and id=$2",
      [f.owner, seeded.resourceIds[0]!]
    );
    const before = await harness.queryRows(
      "select * from linear_source_metadata where owner_id=$1 and resource_id=$2",
      [f.owner, seeded.resourceIds[0]!]
    );
    await repository().linkAcknowledgedIssue(f.owner, key(row));
    expect(
      await harness.queryRows(
        "select * from linear_source_metadata where owner_id=$1 and resource_id=$2",
        [f.owner, seeded.resourceIds[0]!]
      )
    ).toEqual(before);
    expect(
      (await createLinearTaskSourceRepository(harness.database).listForTask(f.owner, row.taskId))[0]
    ).toMatchObject({ title: resource.title, sourceState: "unavailable", externalHref: null });
    expect(
      await harness.queryRows(
        "select count(*)::int as count from integration_source_resources where owner_id=$1",
        [f.owner]
      )
    ).toEqual([{ count: 1 }]);
  });

  it.each(["other_task", "other_source", "detached"] as const)(
    "does not reassign or restore %s and retains acknowledgement",
    async (condition) => {
      const row = await begin();
      const saved = await repository().acknowledge(f.owner, acknowledgement(row));
      const other = await createTaskRepository(harness.database).create(f.owner, {
        title: "Other task",
        plannedDate: null,
        plannedMinutes: null
      });
      await source(
        saved,
        condition === "other_task"
          ? { taskId: other.id }
          : condition === "other_source"
            ? { issueId: randomUUID() }
            : { state: "detached" }
      );
      const before = await harness.queryRows(
        "select * from task_integration_source_links where owner_id=$1",
        [f.owner]
      );
      await expect(repository().linkAcknowledgedIssue(f.owner, key(row))).rejects.toMatchObject({
        code: "conflict"
      });
      expect(await repository().get(f.owner, lookupKey(row))).toEqual(saved);
      expect(
        await harness.queryRows("select * from task_integration_source_links where owner_id=$1", [
          f.owner
        ])
      ).toEqual(before);
    }
  );

  it("does not restore a link after completed publication is explicitly unlinked", async () => {
    const row = await begin();
    await repository().acknowledge(f.owner, acknowledgement(row));
    const linked = await repository().linkAcknowledgedIssue(f.owner, key(row));
    await createTaskRepository(harness.database).detachIntegrationSourceV2(f.owner, {
      taskId: row.taskId,
      linkId: linked.linkedSourceId!,
      expectedLinkVersion: 1,
      idempotencyKey: randomUUID()
    });
    expect(await repository().linkAcknowledgedIssue(f.owner, key(row))).toEqual(linked);
    expect(
      await createLinearTaskSourceRepository(harness.database).listForTask(f.owner, row.taskId)
    ).toEqual([]);
  });

  it("rolls back identity, metadata, link and task change when receipt completion fails", async () => {
    const row = await begin();
    const saved = await repository().acknowledge(f.owner, acknowledgement(row));
    const task = await createTaskRepository(harness.database).getById(f.owner, row.taskId);
    await harness.queryRows(
      "create function reject_publication_link() returns trigger language plpgsql as $$ begin if new.state='linked' then raise exception 'synthetic rollback'; end if; return new; end $$"
    );
    await harness.queryRows(
      "create trigger reject_publication_link before update on linear_issue_publications for each row execute function reject_publication_link()"
    );
    try {
      await expect(repository().linkAcknowledgedIssue(f.owner, key(row))).rejects.toThrow();
      expect(await repository().get(f.owner, lookupKey(row))).toEqual(saved);
      expect(await createTaskRepository(harness.database).getById(f.owner, row.taskId)).toEqual(
        task
      );
      expect(
        await harness.queryRows(
          "select (select count(*)::int from integration_source_resources where owner_id=$1) as resources,(select count(*)::int from task_integration_source_links where owner_id=$1) as links,(select count(*)::int from linear_source_metadata where owner_id=$1) as metadata,(select count(*)::int from task_changes where owner_id=$1) as changes",
          [f.owner]
        )
      ).toEqual([{ resources: 0, links: 0, metadata: 0, changes: 1 }]);
    } finally {
      await harness.queryRows("drop trigger reject_publication_link on linear_issue_publications");
      await harness.queryRows("drop function reject_publication_link()");
    }
    expect((await repository().linkAcknowledgedIssue(f.owner, key(row))).state).toBe("linked");
  });

  it("requires acknowledgement, exact owner/digest/token and an unfenced surviving task", async () => {
    const row = await begin();
    await expect(repository().linkAcknowledgedIssue(f.owner, key(row))).rejects.toMatchObject({
      code: "conflict"
    });
    await repository().acknowledge(f.owner, acknowledgement(row));
    await expect(repository().linkAcknowledgedIssue(f.otherOwner, key(row))).rejects.toMatchObject({
      code: "not_found"
    });
    await expect(
      repository().linkAcknowledgedIssue(f.owner, { ...key(row), requestDigest: hash("wrong") })
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      repository().linkAcknowledgedIssue(f.owner, { ...key(row), dispatchToken: randomUUID() })
    ).rejects.toMatchObject({ code: "conflict" });
    await harness.queryRows(
      "insert into calendar_account_deletion_fences (owner_id,claim_token,started_at,claim_expires_at) values ($1,$2,now(),now()+interval '10 minutes')",
      [f.owner, randomUUID()]
    );
    await expect(repository().linkAcknowledgedIssue(f.owner, key(row))).rejects.toMatchObject({
      code: "authority_changed"
    });
    await harness.queryRows("delete from tasks where owner_id=$1 and id=$2", [f.owner, row.taskId]);
    await harness.queryRows("delete from calendar_account_deletion_fences where owner_id=$1", [
      f.owner
    ]);
    await expect(repository().linkAcknowledgedIssue(f.owner, key(row))).rejects.toMatchObject({
      code: "not_found"
    });
  });

  it.each(["dispatching", "creation_uncertain", "provider_acknowledged"] as const)(
    "excludes an exact %s publication across accounts before refetch and at capture commit",
    async (state) => {
      const resource = syntheticLinearResource("issue");
      const seeded = await seedLinearAccount(
        harness,
        [resource, syntheticLinearResource("project")],
        f.otherViewer
      );
      const available = createLinearAvailableWorkRepository(harness.database);
      const query = {
        provider: "linear" as const,
        pageSize: 50,
        state: "active" as const,
        includeArchived: false,
        subIssues: "all" as const,
        unprojectedOnly: false
      };
      const page = await available.list(f.owner, query);
      const item = page.items.find(
        ({ resource: entry }) => entry.identity.resourceType === "issue"
      )!;
      const row = await begin({ recoveryIssueId: resource.identity.immutableResourceId });
      if (state === "creation_uncertain") await repository().markUncertain(f.owner, key(row));
      if (state === "provider_acknowledged")
        await repository().acknowledge(f.owner, acknowledgement(row));
      expect(
        (await available.list(f.owner, query)).items.map(
          ({ resource: entry }) => entry.identity.resourceType
        )
      ).toEqual(["project"]);
      await expect(
        available.list(f.owner, {
          ...query,
          position: { at: resource.providerUpdatedAt, id: item.id },
          expectedSnapshot: page.snapshot
        })
      ).rejects.toMatchObject({ code: "conflict" });
      await expect(
        createLinearCaptureResourceRepository(harness.database).resolve(f.owner, {
          ...item.binding!,
          expiresAt: page.captureExpiresAt
        })
      ).rejects.toThrow();
      const claim = await createLinearConnectionRepository(
        harness.database
      ).claimConnectionDiscovery(f.owner, seeded.connection.id, {
        expectedGrantRevision: 1,
        leaseMilliseconds: 120_000
      });
      if (claim.kind !== "claimed") throw new Error("Synthetic claim missing.");
      await expect(
        createTaskRepository(harness.database, {
          assertLinearCaptureAllowed: async () => {}
        }).createFromLinearWorkResource(f.owner, {
          itemId: item.id,
          idempotencyKey: randomUUID(),
          requestDigest: hash(randomUUID()),
          title: "Incoming duplicate",
          listId: null,
          labelIds: [],
          plannedDate: null,
          plannedMinutes: null,
          authority: {
            connectionId: seeded.connection.id,
            expectedProviderSubjectId: seeded.connection.providerSubjectId,
            expectedWorkspaceId: f.workspace,
            expectedViewerId: f.otherViewer,
            expectedGrantRevision: 1,
            expectedScopeVersion: 1,
            expectedObservationVersion: 1,
            claimToken: claim.claim.claimToken,
            handleExpiresAt: page.captureExpiresAt,
            verifiedWorkspace: {
              workspaceId: f.workspace,
              workspaceName: "Synthetic workspace",
              workspaceUrlKey: "synthetic"
            },
            resource
          }
        })
      ).rejects.toThrow();
      expect(
        await harness.queryRows("select count(*)::int as count from tasks where owner_id=$1", [
          f.owner
        ])
      ).toEqual([{ count: 1 }]);
      if (state === "dispatching") {
        await repository().recordRequestNotSent(f.owner, key(row));
        expect((await available.list(f.owner, query)).items).toHaveLength(2);
        expect(
          await createLinearCaptureResourceRepository(harness.database).resolve(f.owner, {
            ...item.binding!,
            expiresAt: page.captureExpiresAt
          })
        ).toMatchObject({ identity: resource.identity });
      }
      if (state === "provider_acknowledged") {
        const linked = await repository().linkAcknowledgedIssue(f.owner, key(row));
        expect((await available.list(f.owner, query)).items).toHaveLength(1);
        await createTaskRepository(harness.database).detachIntegrationSourceV2(f.owner, {
          taskId: row.taskId,
          linkId: linked.linkedSourceId!,
          expectedLinkVersion: 1,
          idempotencyKey: randomUUID()
        });
        expect((await available.list(f.owner, query)).items).toHaveLength(2);
      }
    }
  );

  it("deletion fences block new and late writes; permanent task deletion removes only its receipt", async () => {
    const row = await begin();
    await harness.queryRows(
      "insert into calendar_account_deletion_fences (owner_id,claim_token,started_at,claim_expires_at) values ($1,$2,now(),now()+interval '10 minutes')",
      [f.owner, randomUUID()]
    );
    await expect(repository().begin(f.owner, input)).rejects.toMatchObject({
      code: "authority_changed"
    });
    await expect(repository().markUncertain(f.owner, key(row))).rejects.toMatchObject({
      code: "authority_changed"
    });
    await expect(repository().acknowledge(f.owner, acknowledgement(row))).rejects.toMatchObject({
      code: "authority_changed"
    });
    expect(await repository().get(f.owner, lookupKey(row))).toEqual(row);
    await harness.queryRows("delete from tasks where owner_id=$1 and id=$2", [f.owner, row.taskId]);
    expect(await repository().get(f.owner, lookupKey(row))).toBeNull();
    expect(await count()).toBe(0);
  });

  it("account cleanup erases operation evidence while preserving canonical tasks and rolls back on failure", async () => {
    const row = await begin();
    await harness.queryRows(
      "create function reject_publication_cleanup() returns trigger language plpgsql as $$ begin raise exception 'synthetic rollback'; end $$"
    );
    await harness.queryRows(
      "create trigger reject_publication_cleanup before delete on linear_issue_publications for each row execute function reject_publication_cleanup()"
    );
    try {
      await expect(
        createLinearAdministrationRepository(harness.database).purgeOwnerData(f.owner)
      ).rejects.toThrow();
      expect(await repository().get(f.owner, lookupKey(row))).toEqual(row);
      expect(
        await harness.queryRows(
          "select id from integration_connections where owner_id=$1 and id=$2",
          [f.owner, input.connectionId]
        )
      ).toHaveLength(1);
    } finally {
      await harness.queryRows(
        "drop trigger reject_publication_cleanup on linear_issue_publications"
      );
      await harness.queryRows("drop function reject_publication_cleanup()");
    }
    await createLinearAdministrationRepository(harness.database).purgeOwnerData(f.owner);
    expect(await count()).toBe(0);
    expect(
      await harness.queryRows("select id from tasks where owner_id=$1 and id=$2", [
        f.owner,
        row.taskId
      ])
    ).toHaveLength(1);
  });
});
