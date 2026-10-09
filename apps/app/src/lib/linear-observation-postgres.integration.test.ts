import { createHash } from "node:crypto";

import { createIntegrationProviderRegistry, linearProviderManifestV1 } from "@uredan/application";
import {
  createCalendarIntegrationRepository,
  createLinearAdministrationRepository,
  createLinearConnectionRepository,
  createLinearObservationRepository,
  createProfileRepository
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  linearObservationEnvironment,
  linearObservationFixture as f,
  linearObservationWire
} from "../../test-fixtures/linear-observations";
import { createLinearObservationService } from "./linear-observation-service";
import { linearWorkQueries } from "./linear-work-provider";

const describePostgres =
  process.env.UREDAN_RUN_DB_INTEGRATION === "1" ? describe.sequential : describe.skip;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
let harness: PostgresTestHarness;

function fixture() {
  const wire = linearObservationWire();
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url, init) => {
    expect(url).toBe("https://api.linear.app/graphql");
    const { query } = JSON.parse(init!.body as string);
    if (query === linearWorkQueries.issues)
      return Response.json({
        data: { viewer: wire.viewer, issues: { nodes: [wire.issue], pageInfo: wire.pageInfo } }
      });
    if (query === linearWorkQueries.projects)
      return Response.json({
        data: { viewer: wire.viewer, projects: { nodes: [wire.project], pageInfo: wire.pageInfo } }
      });
    throw new Error("Unexpected synthetic GraphQL operation.");
  });
  const options = {
    environment: linearObservationEnvironment(),
    registry: createIntegrationProviderRegistry([linearProviderManifestV1]),
    administration: createLinearAdministrationRepository(harness.database),
    connections: createLinearConnectionRepository(harness.database),
    observations: createLinearObservationRepository(harness.database),
    ownerDeletionFence: createCalendarIntegrationRepository(harness.database),
    access: async () => ({
      accessToken: "synthetic-access",
      connectionId: f.accountId,
      grantRevision: 1,
      identity: wire.identity
    }),
    fetch
  };
  return { wire, fetch, options, service: createLinearObservationService(options) };
}

describePostgres("Linear provider-to-observation transaction", () => {
  beforeAll(async () => {
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);
  afterAll(async () => {
    if (harness) {
      try {
        await harness.reset();
      } finally {
        await harness.close();
      }
    }
  });
  beforeEach(async () => {
    await harness.reset();
    await harness.seedAuthUsers([f.ownerId]);
    await createProfileRepository(harness.database).ensureWithTrial({
      userId: f.ownerId,
      timezone: "Europe/Zagreb",
      now: new Date()
    });
    const subject = { hash: hash("synthetic-viewer"), keyVersion: "v1" };
    const account = { hash: hash("synthetic-account"), keyVersion: "v1" };
    const saved = await createLinearConnectionRepository(harness.database).confirmConnection(
      f.ownerId,
      {
        id: f.accountId,
        provider: "linear",
        providerInstance: f.workspaceId,
        providerSubjectHash: subject.hash,
        providerSubjectKeyVersion: "v1",
        providerSubjectCandidates: [subject],
        providerAccountHash: account.hash,
        providerAccountKeyVersion: "v1",
        providerAccountCandidates: [account],
        accountLabel: "Synthetic account",
        grantedScopes: ["read"],
        secret: {
          ciphertext: "A".repeat(32),
          nonce: "B".repeat(16),
          authTag: "C".repeat(22),
          keyVersion: "v1"
        },
        accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
        refreshTokenExpiresAt: null
      }
    );
    await harness.queryRows(
      `insert into linear_connection_scopes
      (owner_id,connection_id,provider_subject_id,workspace_id,viewer_id,workspace_name,workspace_url_key,selected_scope)
      values ($1,$2,$3,$4,$5,'Synthetic workspace','synthetic',$6::jsonb)`,
      [
        f.ownerId,
        f.accountId,
        saved.connection.providerSubjectId,
        f.workspaceId,
        f.viewerId,
        JSON.stringify({
          teams: [{ teamId: f.teamId, projectIds: null, includeUnprojected: true }]
        })
      ]
    );
  });

  it("confirms both kinds and owner-scoped metadata atomically without creating tasks or links", async () => {
    const t = fixture();
    const result = await t.service.refresh(f.ownerId, f.accountId);
    expect(result).toMatchObject({ status: "confirmed", resourceCount: 2 });
    const stored = await harness.queryRows<{
      resource_kind: string;
      projection: { identity: { immutableResourceId: string } };
    }>(
      "select resource_kind, projection from linear_work_observations where owner_id=$1 order by resource_kind",
      [f.ownerId]
    );
    expect(stored.map(({ resource_kind }) => resource_kind)).toEqual(["issue", "project"]);
    expect(
      new Set(stored.map(({ projection }) => projection.identity.immutableResourceId)).size
    ).toBe(2);
    expect(await harness.queryRows("select id from tasks where owner_id=$1", [f.ownerId])).toEqual(
      []
    );
    expect(
      await harness.queryRows("select id from task_integration_source_links where owner_id=$1", [
        f.ownerId
      ])
    ).toEqual([]);
    expect(
      await harness.queryRows(
        "select claim_token from integration_connection_discovery_claims where owner_id=$1",
        [f.ownerId]
      )
    ).toEqual([]);
    expect(
      await createLinearConnectionRepository(harness.database).getConnection(f.ownerId, f.accountId)
    ).toMatchObject({ health: "healthy", state: null, consecutiveFailures: 0 });
  });

  it("updates verified workspace labels and URLs atomically while preserving resource and scope identity", async () => {
    const t = fixture();
    await t.service.refresh(f.ownerId, f.accountId);
    const before = await harness.queryRows(
      "select id, immutable_resource_id from integration_source_resources where owner_id=$1 order by id",
      [f.ownerId]
    );
    t.wire.viewer.organization.name = "Renamed workspace";
    t.wire.viewer.organization.urlKey = "renamed";
    t.wire.issue.url = "https://linear.app/renamed/issue/SYN-1";
    t.wire.project.url = "https://linear.app/renamed/project/synthetic-project/overview";
    await t.service.refresh(f.ownerId, f.accountId);
    expect(
      await harness.queryRows(
        "select id, immutable_resource_id from integration_source_resources where owner_id=$1 order by id",
        [f.ownerId]
      )
    ).toEqual(before);
    expect(
      await createLinearAdministrationRepository(harness.database).getScope(f.ownerId, f.accountId)
    ).toMatchObject({
      workspaceId: f.workspaceId,
      workspaceName: "Renamed workspace",
      workspaceUrlKey: "renamed",
      version: 1,
      grantRevision: 1
    });
    const projections = await harness.queryRows<{
      projection: { workspace: { name: string }; externalUrl: string };
    }>("select projection from linear_work_observations where owner_id=$1", [f.ownerId]);
    expect(projections).toHaveLength(2);
    for (const { projection } of projections) {
      expect(projection.workspace.name).toBe("Renamed workspace");
      expect(projection.externalUrl).toContain("https://linear.app/renamed/");
    }
  });

  it("preserves a prior complete snapshot after partial HTTP 200 errors and defers further work", async () => {
    const t = fixture();
    await t.service.refresh(f.ownerId, f.accountId);
    const before = await harness.queryRows(
      "select resource_id, projection, version, last_confirmed_at from linear_work_observations where owner_id=$1 order by resource_id",
      [f.ownerId]
    );
    t.fetch.mockResolvedValueOnce(
      Response.json({
        data: {
          viewer: t.wire.viewer,
          issues: {
            nodes: [{ ...t.wire.issue, title: "Uncommitted change" }],
            pageInfo: t.wire.pageInfo
          }
        }
      })
    );
    t.fetch.mockResolvedValueOnce(
      Response.json({ errors: [{ message: "Private provider content" }], data: {} })
    );
    await expect(t.service.refresh(f.ownerId, f.accountId)).rejects.toMatchObject({
      code: "unavailable"
    });
    expect(
      await harness.queryRows(
        "select resource_id, projection, version, last_confirmed_at from linear_work_observations where owner_id=$1 order by resource_id",
        [f.ownerId]
      )
    ).toEqual(before);
    const connection = await createLinearConnectionRepository(harness.database).getConnection(
      f.ownerId,
      f.accountId
    );
    expect(connection).toMatchObject({
      health: "degraded",
      state: "stale",
      consecutiveFailures: 1,
      statusReason: "work_refresh_unavailable"
    });
    expect(connection!.retryNotBefore!.getTime()).toBeGreaterThan(Date.now());
    const calls = t.fetch.mock.calls.length;
    await expect(t.service.refresh(f.ownerId, f.accountId)).resolves.toMatchObject({
      status: "deferred"
    });
    expect(t.fetch).toHaveBeenCalledTimes(calls);
  });

  it("coalesces independent coordinators under one database lease", async () => {
    const t = fixture();
    let arrived!: () => void;
    let release!: () => void;
    const arrival = new Promise<void>((resolve) => {
      arrived = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    t.fetch.mockImplementationOnce(async () => {
      arrived();
      await gate;
      return Response.json({
        data: {
          viewer: t.wire.viewer,
          issues: { nodes: [t.wire.issue], pageInfo: t.wire.pageInfo }
        }
      });
    });
    const first = t.service.refresh(f.ownerId, f.accountId);
    await arrival;
    try {
      await expect(
        createLinearObservationService(t.options).refresh(f.ownerId, f.accountId)
      ).resolves.toMatchObject({ status: "coalesced" });
      expect(t.fetch).toHaveBeenCalledOnce();
    } finally {
      release();
    }
    await expect(first).resolves.toMatchObject({ status: "confirmed", resourceCount: 2 });
    expect(t.fetch).toHaveBeenCalledTimes(2);
    expect(
      await harness.queryRows("select version from linear_work_observations where owner_id=$1", [
        f.ownerId
      ])
    ).toEqual([{ version: 1 }, { version: 1 }]);
  });

  it("keeps a complete quota-exhausted result healthy while persisting its reset deadline", async () => {
    const t = fixture();
    const retry = new Date(Date.now() + 60_000);
    t.fetch.mockResolvedValueOnce(
      Response.json({
        data: {
          viewer: t.wire.viewer,
          issues: { nodes: [t.wire.issue], pageInfo: t.wire.pageInfo }
        }
      })
    );
    t.fetch.mockResolvedValueOnce(
      Response.json(
        {
          data: {
            viewer: t.wire.viewer,
            projects: { nodes: [t.wire.project], pageInfo: t.wire.pageInfo }
          }
        },
        {
          headers: {
            "X-RateLimit-Requests-Remaining": "0",
            "X-RateLimit-Requests-Reset": String(retry.getTime())
          }
        }
      )
    );
    await expect(t.service.refresh(f.ownerId, f.accountId)).resolves.toMatchObject({
      status: "confirmed",
      resourceCount: 2
    });
    expect(
      await createLinearConnectionRepository(harness.database).getConnection(f.ownerId, f.accountId)
    ).toMatchObject({
      health: "healthy",
      state: null,
      retryNotBefore: retry,
      consecutiveFailures: 0
    });
    await expect(t.service.refresh(f.ownerId, f.accountId)).resolves.toMatchObject({
      status: "deferred",
      retryAt: retry.toISOString()
    });
    expect(t.fetch).toHaveBeenCalledTimes(2);
  });
});
