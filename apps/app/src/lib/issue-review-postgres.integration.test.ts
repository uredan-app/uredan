import { createHmac } from "node:crypto";

import { createTrustedBrowserPrincipal, type ApplicationScope } from "@uredan/application";
import { createTaskRepository } from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { createMockMcpToken, resolveMcpConfig } from "@uredan/mcp/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  linearObservationEnvironment,
  linearObservationFixture as f
} from "../../test-fixtures/linear-observations";
import { seedLinearPostgresAccount } from "../../test-fixtures/linear-postgres";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "./runtime";

const state = vi.hoisted(() => ({
  calls: 0,
  metadataAt: "",
  partial: false,
  forbidden: false,
  enabled: true,
  beforeResponse: undefined as (() => Promise<void>) | undefined
}));
vi.mock("server-only", () => ({}));
vi.mock("./issue-review-application-server", async (original) => {
  const module = await original<typeof import("./issue-review-application-server")>();
  const {
    createIntegrationProviderRegistry,
    linearProviderManifestV1,
    createTrustedBrowserPrincipal
  } = await import("@uredan/application");
  const { createLinearAdministrationRepository, createLinearConnectionRepository } =
    await import("@uredan/db");
  const { linearObservationEnvironment, linearObservationWire } =
    await import("../../test-fixtures/linear-observations");
  const { linearWorkQueries } = await import("./linear-work-provider");
  const { getReadablePlannerContext } = await import("./planner-server");
  function runtime(
    input: Parameters<typeof module.createIssueReviewApplicationRuntime>[0],
    dependencies: Parameters<typeof module.createIssueReviewApplicationRuntime>[1] = {}
  ) {
    return module.createIssueReviewApplicationRuntime(input, {
      ...dependencies,
      environment: {
        ...linearObservationEnvironment(),
        NEXT_PUBLIC_APP_URL: "https://app.uredan.test",
        get UREDAN_LINEAR_ISSUE_CREATE_ENABLED() {
          return String(state.enabled);
        }
      },
      registry: createIntegrationProviderRegistry([linearProviderManifestV1]),
      access: async (owner, id) => {
        const scope = await createLinearAdministrationRepository().getScope(owner, id);
        const connection = await createLinearConnectionRepository().getConnection(owner, id);
        if (!scope || !connection) throw new Error("Synthetic account missing");
        return {
          accessToken: "synthetic-read-token",
          connectionId: id,
          grantRevision: connection.grantRevision,
          identity: {
            viewerId: scope.viewerId,
            viewerName: "Synthetic user",
            workspaceId: scope.workspaceId,
            workspaceName: scope.workspaceName,
            workspaceUrlKey: scope.workspaceUrlKey
          }
        };
      },
      fetch: async (_url, init) => {
        state.calls++;
        if (state.forbidden) return new Response("private raw provider response", { status: 403 });
        const { query, variables } = JSON.parse(String(init?.body));
        expect(query).not.toMatch(/\b(?:mutation|description|attachments|comments|documents)\b/);
        const wire = linearObservationWire(new Date(state.metadataAt));
        const team = {
          ...wire.team,
          updatedAt: state.metadataAt,
          archivedAt: null,
          triageEnabled: false,
          triageIssueState: null,
          states: {
            nodes: [
              {
                id: f.stateId,
                name: "Backlog",
                type: "backlog",
                position: 1,
                updatedAt: state.metadataAt,
                archivedAt: null,
                team: { id: f.teamId }
              }
            ],
            pageInfo: wire.pageInfo
          }
        };
        const destinationV2 = query === linearWorkQueries.issueDestinationV2;
        if (destinationV2) {
          const todo = { ...team.states.nodes[0]!, name: "Todo", type: "unstarted" };
          Object.assign(team, {
            defaultIssueState: todo,
            states: { ...team.states, nodes: [todo] }
          });
        }
        if (query === linearWorkQueries.issueDestination || destinationV2)
          expect(variables).toEqual({ id: f.teamId });
        else {
          expect(query).toBe(linearWorkQueries.project);
          expect(variables).toEqual({ id: f.projectId, teamIds: [f.teamId], viewerId: f.viewerId });
        }
        if (state.beforeResponse) {
          const action = state.beforeResponse;
          state.beforeResponse = undefined;
          await action();
        }
        return Response.json({
          data: {
            viewer: wire.viewer,
            ...([linearWorkQueries.issueDestination, linearWorkQueries.issueDestinationV2].includes(
              query
            )
              ? { team }
              : { project: wire.project })
          },
          ...(state.partial ? { errors: [{ message: "private error" }] } : {})
        });
      }
    });
  }
  return {
    ...module,
    createIssueReviewApplicationRuntime: runtime,
    getBrowserIssueReviewApplication: async (headers: Headers) => {
      const context = await getReadablePlannerContext(headers);
      const ownerId = context.session.user.id;
      return {
        ...runtime(
          { ownerId, canWrite: context.entitlement.canWrite },
          {
            entitlements: {
              async canWrite(owner) {
                const fresh = await getReadablePlannerContext(headers);
                return fresh.session.user.id === owner && fresh.entitlement.canWrite;
              }
            }
          }
        ),
        ownerId,
        principal: createTrustedBrowserPrincipal(ownerId)
      };
    }
  };
});
import { POST as prepare } from "../app/api/task-system/tasks/[taskId]/external-issue-review/route";
import { POST as prepareV2 } from "../app/api/task-system/tasks/[taskId]/external-issue-review-v2/route";
import { POST as mcp } from "../app/mcp/route";
import { createIssueReviewApplicationRuntime } from "./issue-review-application-server";

const describePostgres =
  process.env.UREDAN_RUN_DB_INTEGRATION === "1" ? describe.sequential : describe.skip;
const origin = "https://app.uredan.test";
const secret = "linear-issue-review-synthetic-auth-secret-at-least-32-characters";
let reviewVersion: 1 | 2 = 1;
let harness: PostgresTestHarness;
let seeded: Awaited<ReturnType<typeof seedLinearPostgresAccount>>;
let task: NonNullable<Awaited<ReturnType<ReturnType<typeof createTaskRepository>["getById"]>>>;
function input() {
  return {
    provider: "linear" as const,
    taskId: task.id,
    taskVersion: task.version,
    connectionId: seeded.connection.id,
    teamId: f.teamId,
    projectId: null as string | null,
    fields: { title: task.title, description: "" }
  };
}
function browser(body: object, owner: string = f.ownerId) {
  const payload = Buffer.from(
    JSON.stringify({
      userId: owner,
      email: "synthetic@example.test",
      name: null,
      sessionId: `browser-${owner}`,
      expiresAt: "2027-01-01T00:00:00.000Z"
    })
  ).toString("base64url");
  return new Request(
    `${origin}/api/task-system/tasks/${task.id}/external-issue-review${reviewVersion === 2 ? "-v2" : ""}`,
    {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        [TEST_SESSION_HEADER]: payload,
        [TEST_SESSION_SIGNATURE_HEADER]: createHmac("sha256", secret).update(payload).digest("hex")
      },
      body: JSON.stringify(body)
    }
  );
}
async function tool(
  value: object,
  scopes: ApplicationScope[] = ["tasks:read", "external-issue-reviews:read"]
) {
  const config = resolveMcpConfig();
  if (!config.enabled) throw new Error();
  const token = createMockMcpToken(config, {
    ownerId: f.ownerId,
    clientId: "linear-review-conformance",
    sessionId: "linear-review-session",
    exp: Math.floor(Date.now() / 1_000) + 3600,
    scopes
  });
  const response = await mcp(
    new Request(`${origin}/mcp`, {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: `external_issue_review_prepare_v${reviewVersion}`, arguments: value }
      })
    })
  );
  expect(response.status).toBe(200);
  const payload = await response.json();
  expect(payload.error).toBeUndefined();
  return payload.result;
}
async function canonical() {
  return (
    await harness.queryRows(
      `select (select jsonb_agg(t) from tasks t where owner_id=$1) as tasks,(select count(*)::int from task_integration_source_links where owner_id=$1) as links,(select count(*)::int from task_changes where owner_id=$1) as changes`,
      [f.ownerId]
    )
  )[0];
}
const post = (value = input(), owner: string = f.ownerId) =>
  (reviewVersion === 1 ? prepare : prepareV2)(browser(value, owner), {
    params: Promise.resolve({ taskId: task.id })
  });
describePostgres.each([1, 2] as const)(
  "Linear reviewed issue browser/MCP PostgreSQL parity v%s",
  (version) => {
    beforeAll(async () => {
      reviewVersion = version;
      const environment = {
        ...linearObservationEnvironment(),
        VERCEL_ENV: "",
        UREDAN_LINEAR_ISSUE_CREATE_ENABLED: "true",
        NEXT_PUBLIC_APP_URL: origin,
        UREDAN_AUTH_MODE: "test",
        UREDAN_TEST_AUTH_SECRET: secret,
        UREDAN_BILLING_MODE: "disabled",
        UREDAN_MCP_ENABLED: "true",
        UREDAN_MCP_AUTH_MODE: "mock",
        UREDAN_MCP_RESOURCE_URL: `${origin}/mcp`,
        UREDAN_MCP_ROLLOUT_OWNER_IDS: "",
        RATE_LIMIT_SECRET: secret
      };
      for (const [key, value] of Object.entries(environment)) vi.stubEnv(key, value);
      harness = await createPostgresTestHarness();
      await harness.assertMigrationsApplied();
    }, 30_000);
    beforeEach(async () => {
      Object.assign(state, {
        calls: 0,
        metadataAt: new Date().toISOString(),
        partial: false,
        forbidden: false,
        enabled: true,
        beforeResponse: undefined
      });
      vi.stubEnv("UREDAN_BILLING_MODE", "disabled");
      await harness.reset();
      await harness.seedAuthUsers([f.ownerId, f.viewerId]);
      await harness.queryRows(
        "insert into profiles(user_id,timezone) values($1,'Europe/Zagreb'),($2,'Europe/Zagreb')",
        [f.ownerId, f.viewerId]
      );
      seeded = await seedLinearPostgresAccount(harness);
      task = await createTaskRepository().create(f.ownerId, {
        title: "Local private task",
        notes: "Private notes never selected",
        plannedDate: null,
        plannedMinutes: 45
      });
    });
    afterAll(async () => {
      try {
        if (harness) {
          try {
            await harness.reset();
          } finally {
            await harness.close();
          }
        }
      } finally {
        vi.unstubAllEnvs();
      }
    });
    it.each(["standalone", "project"])(
      "prepares identical %s review through browser and MCP without task/source mutation",
      async (kind) => {
        const before = await canonical();
        const value = input();
        if (kind === "project") value.projectId = f.projectId;
        const response = await post(value);
        expect(response.status).toBe(200);
        expect(response.headers.get("cache-control")).toBe("no-store");
        const browserReview = await response.json();
        const result = await tool(value);
        expect(result.isError).not.toBe(true);
        expect(result.structuredContent.reviewDigest).toBe(browserReview.reviewDigest);
        expect(browserReview.publicationAuthorized).toBe(false);
        if (version === 2)
          expect(browserReview.destination).toMatchObject({
            version: 2,
            effectiveDefaultCandidate: { name: "Todo", basis: "configured_team_default" }
          });
        expect(browserReview.creationPermission).toBe("required");
        expect(browserReview.exportedDescription).not.toContain(task.notes);
        expect(await canonical()).toEqual(before);
        const verified = await createIssueReviewApplicationRuntime({
          ownerId: f.ownerId,
          canWrite: true
        })[reviewVersion === 1 ? "application" : "applicationV2"].validateReview(
          createTrustedBrowserPrincipal(f.ownerId),
          value,
          browserReview.reviewHandle
        );
        expect(verified.binding).toMatchObject({
          taskVersion: task.version,
          providerSubjectId: seeded.connection.providerSubjectId,
          workspaceId: f.workspaceId
        });
        expect(state.calls).toBe(kind === "project" ? 6 : 3);
      }
    );
    it("requires the separate preparation permission rather than task or Gmail draft write", async () => {
      for (const scopes of [
        ["tasks:read"],
        ["tasks:read", "tasks:write"],
        ["tasks:read", "external-drafts:write"]
      ] as ApplicationScope[][])
        expect((await tool(input(), scopes)).isError).toBe(true);
      expect(state.calls).toBe(0);
    });
    it("accepts completed tasks but rejects Trash at the real active-task boundary", async () => {
      await harness.queryRows(
        "update tasks set completed_at=now(),version=version+1 where owner_id=$1 and id=$2",
        [f.ownerId, task.id]
      );
      task = (await createTaskRepository().getById(f.ownerId, task.id))!;
      expect((await post()).status).toBe(200);
      await harness.queryRows(
        "insert into task_trash(owner_id,task_id,deleted_at) values($1,$2,now())",
        [f.ownerId, task.id]
      );
      state.calls = 0;
      expect((await post()).status).toBe(404);
      expect(state.calls).toBe(0);
    });
    it("rejects existing active Linear source and foreign task access", async () => {
      await harness.queryRows(
        "insert into task_integration_source_links(owner_id,task_id,resource_id,provider,direction_policy_version) values($1,$2,$3,'linear','linear-v1')",
        [f.ownerId, task.id, seeded.resourceIds[0]]
      );
      expect((await post()).status).toBe(409);
      expect((await post(input(), f.viewerId)).status).toBe(503);
      expect(state.calls).toBe(0);
    });
    it.each(["scope", "grant", "task", "kill"])(
      "invalidates preparation after in-flight %s replacement",
      async (kind) => {
        state.beforeResponse = async () => {
          if (kind === "scope")
            await harness.queryRows(
              "update linear_connection_scopes set version=version+1 where owner_id=$1 and connection_id=$2",
              [f.ownerId, seeded.connection.id]
            );
          if (kind === "grant")
            await harness.queryRows(
              "update integration_connections set grant_revision=grant_revision+1 where owner_id=$1 and id=$2",
              [f.ownerId, seeded.connection.id]
            );
          if (kind === "task")
            await harness.queryRows(
              "update tasks set version=version+1 where owner_id=$1 and id=$2",
              [f.ownerId, task.id]
            );
          if (kind === "kill") state.enabled = false;
        };
        expect((await post()).status).toBe(kind === "kill" ? 503 : 409);
        const [row] = await harness.queryRows(
          "select count(*)::int as claims from integration_connection_discovery_claims where owner_id=$1 and connection_id=$2",
          [f.ownerId, seeded.connection.id]
        );
        expect(row!.claims).toBe(0);
      }
    );
    it.each(["content", "task", "scope", "grant", "consent", "catalog"])(
      "invalidates an existing review on later %s changes",
      async (kind) => {
        const value = input();
        const response = await post(value);
        expect(response.status).toBe(200);
        const review = await response.json();
        const app = createIssueReviewApplicationRuntime({
          ownerId: f.ownerId,
          canWrite: true
        })[reviewVersion === 1 ? "application" : "applicationV2"];
        if (kind === "content") value.fields.description = "New deliberate export";
        if (kind === "task")
          await harness.queryRows(
            "update tasks set version=version+1 where owner_id=$1 and id=$2",
            [f.ownerId, task.id]
          );
        if (kind === "scope")
          await harness.queryRows(
            "update linear_connection_scopes set version=version+1 where owner_id=$1 and connection_id=$2",
            [f.ownerId, seeded.connection.id]
          );
        if (["grant", "consent"].includes(kind)) {
          await harness.queryRows(
            "update integration_connections set grant_revision=grant_revision+1,granted_scopes=$3::text[] where owner_id=$1 and id=$2",
            [
              f.ownerId,
              seeded.connection.id,
              kind === "consent" ? "{read,issues:create}" : "{read}"
            ]
          );
        }
        if (kind === "catalog")
          state.metadataAt = new Date(Date.parse(state.metadataAt) + 1_000).toISOString();
        await expect(
          app.validateReview(createTrustedBrowserPrincipal(f.ownerId), value, review.reviewHandle)
        ).rejects.toMatchObject({ code: "CONFLICT" });
      }
    );
    it("fails closed on partial GraphQL results and records only bounded health", async () => {
      const before = await canonical();
      state.partial = true;
      expect((await post()).status).toBe(503);
      const [connection] = await harness.queryRows(
        "select health,state,status_reason as reason from integration_connections where owner_id=$1 and id=$2",
        [f.ownerId, seeded.connection.id]
      );
      expect(connection).toMatchObject({
        health: "degraded",
        state: "stale",
        reason: "work_refresh_unavailable"
      });
      expect(await canonical()).toEqual(before);
    });
    it("records targeted permission loss and rejects later reads without provider I/O", async () => {
      state.forbidden = true;
      expect((await post()).status).toBe(403);
      state.calls = 0;
      expect((await post()).status).toBe(403);
      expect(state.calls).toBe(0);
      const [connection] = await harness.queryRows(
        "select health,state from integration_connections where owner_id=$1 and id=$2",
        [f.ownerId, seeded.connection.id]
      );
      expect(connection).toMatchObject({
        health: "reauthorization_required",
        state: "permission_required"
      });
    });
  }
);
