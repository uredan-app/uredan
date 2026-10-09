import { createHash, createHmac, randomUUID } from "node:crypto";

import { linearWorkResourceV1Schema, type ApplicationScope } from "@uredan/application";
import { createLinearConnectionRepository, createLinearObservationRepository } from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { createMockMcpToken, resolveMcpConfig } from "@uredan/mcp/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  linearObservationEnvironment,
  linearObservationFixture as f
} from "../../test-fixtures/linear-observations";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "./runtime";

vi.mock("./linear-available-work-service", async (original) => {
  const service = await original<typeof import("./linear-available-work-service")>();
  const { createIntegrationProviderRegistry, linearProviderManifestV1 } =
    await import("@uredan/application");
  return {
    ...service,
    createLinearAvailableWorkService: () =>
      service.createLinearAvailableWorkService({
        environment: linearObservationEnvironment(),
        registry: createIntegrationProviderRegistry([linearProviderManifestV1]),
        now: () => new Date("2026-10-09T03:00:00Z")
      })
  };
});
import { GET } from "../app/api/work-sources/available/v3/route";
import { POST } from "../app/mcp/route";

const describePostgres =
  process.env.UREDAN_RUN_DB_INTEGRATION === "1" ? describe.sequential : describe.skip;
const origin = "https://app.uredan.test";
const secret = "linear-available-conformance-test-only-secret-at-least-32-characters";
let harness: PostgresTestHarness;
function browser(owner: string = f.ownerId, search = "provider=linear&pageSize=1") {
  const payload = Buffer.from(
    JSON.stringify({
      userId: owner,
      email: "synthetic@example.test",
      name: null,
      sessionId: `browser-${owner}`,
      expiresAt: "2027-01-01T00:00:00.000Z"
    })
  ).toString("base64url");
  return new Request(`${origin}/api/work-sources/available/v3?${search}`, {
    headers: {
      origin,
      [TEST_SESSION_HEADER]: payload,
      [TEST_SESSION_SIGNATURE_HEADER]: createHmac("sha256", secret).update(payload).digest("hex")
    }
  });
}
async function tool(
  input: object,
  owner: string = f.ownerId,
  scopes: ApplicationScope[] = ["work-sources:read"]
) {
  const config = resolveMcpConfig();
  if (!config.enabled) throw new Error();
  const bearer = createMockMcpToken(config, {
    ownerId: owner,
    clientId: "linear-conformance",
    scopes,
    sessionId: "linear-conformance-session",
    exp: Math.floor(Date.now() / 1000) + 3600
  });
  const response = await POST(
    new Request(`${origin}/mcp`, {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        authorization: `Bearer ${bearer}`
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "work_items_available_v3", arguments: input }
      })
    })
  );
  expect(response.status).toBe(200);
  const payload = await response.json();
  expect(payload.error).toBeUndefined();
  return payload.result;
}
async function seed() {
  const candidate = {
    hash: createHash("sha256").update(f.viewerId).digest("hex"),
    keyVersion: "v1"
  };
  const { connection } = await createLinearConnectionRepository().confirmConnection(f.ownerId, {
    id: randomUUID(),
    provider: "linear",
    providerInstance: f.workspaceId,
    providerSubjectHash: candidate.hash,
    providerSubjectKeyVersion: "v1",
    providerSubjectCandidates: [candidate],
    providerAccountHash: candidate.hash,
    providerAccountKeyVersion: "v1",
    providerAccountCandidates: [candidate],
    accountLabel: "Synthetic account",
    grantedScopes: ["read"],
    secret: {
      ciphertext: "A".repeat(32),
      nonce: "B".repeat(16),
      authTag: "C".repeat(22),
      keyVersion: "v1"
    },
    accessTokenExpiresAt: new Date(Date.now() + 3600_000),
    refreshTokenExpiresAt: null
  });
  await harness.queryRows(
    `insert into linear_connection_scopes (owner_id,connection_id,provider_subject_id,workspace_id,viewer_id,workspace_name,workspace_url_key,selected_scope) values ($1,$2,$3,$4,$5,'Synthetic workspace','synthetic',$6::jsonb)`,
    [
      f.ownerId,
      connection.id,
      connection.providerSubjectId,
      f.workspaceId,
      f.viewerId,
      JSON.stringify({ teams: [{ teamId: f.teamId, projectIds: null, includeUnprojected: true }] })
    ]
  );
  const claim = await createLinearConnectionRepository().claimConnectionDiscovery(
    f.ownerId,
    connection.id,
    { expectedGrantRevision: 1, leaseMilliseconds: 120_000 }
  );
  if (claim.kind !== "claimed") throw new Error();
  const now = new Date(Date.now() - 60_000).toISOString();
  const base = {
    title: "Synthetic issue",
    identifier: "SYN-1",
    workspace: { id: f.workspaceId, name: "Synthetic workspace" },
    teams: [{ id: f.teamId, key: "SYN", name: "Synthetic team" }],
    project: null,
    parentId: null,
    parentIdentifier: null,
    providerState: { id: f.stateId, name: "Triage", type: "triage" },
    relationships: ["author"],
    priority: 0,
    estimate: 5,
    dueDate: null,
    startDate: null,
    targetDate: null,
    externalUrl: "https://linear.app/synthetic/issue/SYN-1",
    archivedAt: null,
    providerUpdatedAt: now,
    lastConfirmedAt: now
  };
  await createLinearObservationRepository().confirmSnapshot(f.ownerId, connection.id, {
    expectedProviderSubjectId: connection.providerSubjectId,
    expectedWorkspaceId: f.workspaceId,
    expectedViewerId: f.viewerId,
    expectedGrantRevision: 1,
    expectedScopeVersion: 1,
    claimToken: claim.claim.claimToken,
    resources: [
      linearWorkResourceV1Schema.parse({
        ...base,
        identity: {
          provider: "linear",
          providerInstanceId: f.workspaceId,
          resourceType: "issue",
          immutableResourceId: f.issueId
        }
      }),
      linearWorkResourceV1Schema.parse({
        ...base,
        title: "Synthetic project",
        identifier: null,
        estimate: null,
        providerState: { id: f.stateId, name: "Planned", type: "planned" },
        externalUrl: "https://linear.app/synthetic/project/synthetic-project/overview",
        targetDate: { kind: "timeframe", label: "Q4 2026", precision: "quarter" },
        identity: {
          provider: "linear",
          providerInstanceId: f.workspaceId,
          resourceType: "project",
          immutableResourceId: f.projectId
        }
      })
    ]
  });
}
describePostgres("Available work v3 browser/MCP PostgreSQL parity", () => {
  beforeAll(async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", origin);
    vi.stubEnv("UREDAN_AUTH_MODE", "test");
    vi.stubEnv("UREDAN_TEST_AUTH_SECRET", secret);
    vi.stubEnv("UREDAN_BILLING_MODE", "disabled");
    vi.stubEnv("UREDAN_MCP_ENABLED", "true");
    vi.stubEnv("UREDAN_MCP_AUTH_MODE", "mock");
    vi.stubEnv("UREDAN_MCP_RESOURCE_URL", `${origin}/mcp`);
    vi.stubEnv("UREDAN_MCP_ROLLOUT_OWNER_IDS", "");
    vi.stubEnv("UREDAN_WORK_SOURCES_ENABLED", "true");
    vi.stubEnv("RATE_LIMIT_SECRET", secret);
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  });
  beforeEach(async () => {
    await harness.reset();
    await harness.seedAuthUsers([f.ownerId, f.viewerId]);
    await harness.queryRows(
      "insert into profiles (user_id,timezone) values ($1,'Europe/Zagreb'),($2,'Europe/Zagreb')",
      [f.ownerId, f.viewerId]
    );
    await seed();
  });
  afterAll(async () => {
    try {
      if (harness) {
        await harness.reset();
        await harness.close();
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("returns identical authenticated rows/handles and interoperable paging with no task or provider mutation", async () => {
    const response = await GET(browser());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const page = await response.json();
    const result = await tool({ provider: "linear", pageSize: 1 });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toEqual(page);
    const next = await tool({ provider: "linear", pageSize: 1, cursor: page.nextCursor });
    expect(next.isError).not.toBe(true);
    expect(next.structuredContent.items).toHaveLength(1);
    expect(next.structuredContent.nextCursor).toBeNull();
    expect(next.structuredContent.items[0].id).not.toBe(page.items[0].id);
    expect(
      await harness.queryRows("select count(*)::int as count from tasks where owner_id=$1", [
        f.ownerId
      ])
    ).toEqual([{ count: 0 }]);
    expect(
      await harness.queryRows(
        "select count(*)::int as count from task_integration_source_links where owner_id=$1",
        [f.ownerId]
      )
    ).toEqual([{ count: 0 }]);
  });
  it("rejects missing read scope, another owner, malformed filters and changed grant cursors", async () => {
    expect((await tool({ provider: "linear" }, f.ownerId, ["tasks:read"])).isError).toBe(true);
    expect((await GET(browser(f.viewerId))).status).toBe(503);
    expect((await tool({ provider: "linear" }, f.viewerId)).isError).toBe(true);
    expect((await tool({ provider: "linear", sourceContainer: "private" })).isError).toBe(true);
    const page = await (await GET(browser())).json();
    await harness.queryRows(
      "update integration_connections set grant_revision=grant_revision+1,updated_at=clock_timestamp() where owner_id=$1",
      [f.ownerId]
    );
    const response = await GET(
      browser(f.ownerId, `provider=linear&pageSize=1&cursor=${encodeURIComponent(page.nextCursor)}`)
    );
    expect(response.status).toBe(409);
    const result = await tool({ provider: "linear", pageSize: 1, cursor: page.nextCursor });
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0].text).error.code).toBe("CONFLICT");
  });
});
