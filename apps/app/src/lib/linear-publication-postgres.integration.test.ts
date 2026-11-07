import { createHmac, randomUUID } from "node:crypto";
import type {
  ApplicationScope,
  ExternalIssuePublishV2Input,
  IssueReviewPrepareV2Output
} from "@uredan/application";
import { createLinearIssuePublicationRepository, createTaskRepository } from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { createMockMcpToken, resolveMcpConfig } from "@uredan/mcp/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  linearObservationEnvironment,
  linearObservationFixture as f,
  linearObservationWire
} from "../../test-fixtures/linear-observations";
import { seedLinearPublicationPostgresAccount } from "../../test-fixtures/linear-publication-postgres";
import { LINEAR_IDENTITY_QUERY } from "./linear-oauth-provider";
import { linearIssueCandidateOperations } from "./linear-issue-provider-candidate";
import { linearWorkQueries } from "./linear-work-provider";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "./runtime";
vi.mock("server-only", () => ({}));
import { POST as prepare } from "../app/api/task-system/tasks/[taskId]/external-issue-review-v2/route";
import { POST as prepareV1 } from "../app/api/task-system/tasks/[taskId]/external-issue-review/route";
import { POST as publish } from "../app/api/task-system/tasks/[taskId]/external-issues-v2/route";
import { POST as publishV1 } from "../app/api/task-system/tasks/[taskId]/external-issues/route";
import { GET as read } from "../app/api/task-system/tasks/[taskId]/external-issues/operations/[operationId]/route";
import { POST as recover } from "../app/api/task-system/tasks/[taskId]/external-issues/operations/[operationId]/recover/route";
import { POST as mcp } from "../app/mcp/route";

const describePostgres =
  process.env.UREDAN_RUN_DB_INTEGRATION === "1" ? describe.sequential : describe.skip;
const origin = "https://app.uredan.test",
  secret = "linear-publication-v2-synthetic-auth-secret-32-characters";
const scopes: ApplicationScope[] = [
  "tasks:read",
  "tasks:write",
  "external-issues:write",
  "external-issue-reviews:read"
];
let harness: PostgresTestHarness;
let task: NonNullable<Awaited<ReturnType<ReturnType<typeof createTaskRepository>["getById"]>>>;
let connection: Awaited<ReturnType<typeof seedLinearPublicationPostgresAccount>>;
let metadataAt: string,
  changedDefault = false,
  lost = false,
  absent = false,
  wrongExact = "",
  wrongIdentity = false;
let identityEffect: (() => Promise<void>) | undefined,
  creationEffect: (() => Promise<void>) | undefined;
let creationCount = 0,
  exactCount = 0;
const remote = new Map<string, object>();
const requests: { query: string; variables: Record<string, unknown> }[] = [];
const context = (operationId: string = randomUUID()) => ({
  params: Promise.resolve({ taskId: task.id, operationId })
});
function fields(projectId: string | null = null) {
  return {
    provider: "linear" as const,
    taskId: task.id,
    taskVersion: task.version,
    connectionId: connection.id,
    teamId: f.teamId,
    projectId,
    fields: { title: "Explicit reviewed issue", description: "Deliberately exported text" }
  };
}
function browser(method: string, path: string, body?: object, owner: string = f.ownerId) {
  const payload = Buffer.from(
    JSON.stringify({
      userId: owner,
      email: "synthetic@example.test",
      name: null,
      sessionId: `synthetic-${owner}`,
      expiresAt: "2027-01-01T00:00:00.000Z"
    })
  ).toString("base64url");
  return new Request(`${origin}/api/task-system/tasks/${task.id}/${path}`, {
    method,
    headers: {
      origin,
      "content-type": "application/json",
      [TEST_SESSION_HEADER]: payload,
      [TEST_SESSION_SIGNATURE_HEADER]: createHmac("sha256", secret).update(payload).digest("hex")
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
}
async function tool(name: string, args: object, permissions = scopes, owner: string = f.ownerId) {
  const config = resolveMcpConfig();
  if (!config.enabled) throw new Error();
  const token = createMockMcpToken(config, {
    ownerId: owner,
    clientId: "linear-publication-v2",
    sessionId: "synthetic-publication-v2",
    exp: Math.floor(Date.now() / 1000) + 3600,
    scopes: permissions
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
        params: { name, arguments: args }
      })
    })
  );
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.error).toBeUndefined();
  return body.result;
}
async function reviewed(projectId: string | null = null): Promise<ExternalIssuePublishV2Input> {
  const response = await prepare(
    browser("POST", "external-issue-review-v2", fields(projectId)),
    context()
  );
  expect(response.status).toBe(200);
  const review: IssueReviewPrepareV2Output = await response.json();
  expect(review.destination.effectiveDefaultCandidate.name).toBe("Todo");
  expect(review.publicationAuthorized).toBe(false);
  return {
    ...fields(projectId),
    operationId: randomUUID(),
    reviewHandle: review.reviewHandle,
    confirmation: {
      reviewDigest: review.reviewDigest,
      contentDigest: review.contentDigest,
      effect: review.effect
    }
  };
}
const operationInput = (input: ExternalIssuePublishV2Input) => ({
  provider: "linear",
  taskId: task.id,
  operationId: input.operationId
});
const publishBrowser = (input: ExternalIssuePublishV2Input) =>
  publish(browser("POST", "external-issues-v2", input), context());
const recoverBrowser = (input: ExternalIssuePublishV2Input) =>
  recover(
    browser("POST", `external-issues/operations/${input.operationId}/recover`, {}),
    context(input.operationId)
  );
async function counts() {
  return (
    await harness.queryRows<{ operations: number; sources: number }>(
      "select (select count(*)::int from linear_issue_publications) as operations,(select count(*)::int from task_integration_source_links) as sources"
    )
  )[0]!;
}

describePostgres(
  "installed v2 browser/MCP Linear publication with PostgreSQL and fixed synthetic provider",
  () => {
    beforeAll(async () => {
      for (const [name, value] of Object.entries({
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
      }))
        vi.stubEnv(name, value);
      harness = await createPostgresTestHarness();
      await harness.assertMigrationsApplied();
    });
    beforeEach(async () => {
      await harness.reset();
      await harness.seedAuthUsers([f.ownerId, f.viewerId]);
      await harness.queryRows(
        "insert into profiles(user_id,timezone) values($1,'Europe/Zagreb'),($2,'Europe/Zagreb')",
        [f.ownerId, f.viewerId]
      );
      vi.stubEnv("UREDAN_LINEAR_ENABLED", "true");
      vi.stubEnv("UREDAN_LINEAR_ISSUE_CREATE_ENABLED", "true");
      vi.stubEnv("UREDAN_LINEAR_ROLLOUT_OWNER_IDS", f.ownerId);
      connection = await seedLinearPublicationPostgresAccount(harness);
      task = await createTaskRepository().create(f.ownerId, {
        title: "Local private task",
        notes: "Private task notes stay local",
        plannedDate: null,
        plannedMinutes: 45
      });
      vi.stubEnv("UREDAN_LINEAR_ENABLED", "true");
      vi.stubEnv("UREDAN_LINEAR_ISSUE_CREATE_ENABLED", "true");
      vi.stubEnv("UREDAN_LINEAR_ROLLOUT_OWNER_IDS", f.ownerId);
      metadataAt = new Date(Date.now() - 60_000).toISOString();
      changedDefault = lost = absent = wrongIdentity = false;
      wrongExact = "";
      identityEffect = creationEffect = undefined;
      creationCount = exactCount = 0;
      remote.clear();
      requests.length = 0;
      vi.stubGlobal(
        "fetch",
        vi.fn<typeof fetch>(async (url, init) => {
          expect(String(url)).toBe("https://api.linear.app/graphql");
          expect(init?.redirect).toBe("error");
          expect(init?.cache).toBe("no-store");
          expect(new Headers(init?.headers).get("authorization")).toBe(
            "Bearer synthetic-read-create-token"
          );
          const { query, variables } = JSON.parse(String(init?.body));
          requests.push({ query, variables });
          const wire = linearObservationWire(new Date(metadataAt));
          if (query === LINEAR_IDENTITY_QUERY) {
            if (identityEffect) {
              const effect = identityEffect;
              identityEffect = undefined;
              await effect();
            }
            return Response.json({
              data: {
                viewer: {
                  ...wire.viewer,
                  id: wrongIdentity ? f.ownerId : f.viewerId,
                  name: "Synthetic user"
                }
              }
            });
          }
          if (
            [linearWorkQueries.issueDestinationV2, linearWorkQueries.issueDestination].includes(
              query
            )
          ) {
            const state = {
              id: f.stateId,
              name:
                query === linearWorkQueries.issueDestination
                  ? "Backlog"
                  : changedDefault
                    ? "Changed default"
                    : "Todo",
              type: query === linearWorkQueries.issueDestination ? "backlog" : "unstarted",
              position: 1,
              updatedAt: metadataAt,
              archivedAt: null,
              team: { id: f.teamId }
            };
            return Response.json({
              data: {
                viewer: wire.viewer,
                team: {
                  ...wire.team,
                  updatedAt: metadataAt,
                  archivedAt: null,
                  triageEnabled: false,
                  triageIssueState: null,
                  ...(query === linearWorkQueries.issueDestinationV2
                    ? { defaultIssueState: state }
                    : {}),
                  states: { nodes: [state], pageInfo: wire.pageInfo }
                }
              }
            });
          }
          if (query === linearWorkQueries.project)
            return Response.json({ data: { viewer: wire.viewer, project: wire.project } });
          if (query === linearIssueCandidateOperations.create) {
            creationCount++;
            const input = variables.input;
            expect(Object.keys(input).sort()).toEqual(
              [
                "description",
                "id",
                ...(input.projectId ? ["projectId"] : []),
                "teamId",
                "title"
              ].sort()
            );
            expect(input.description).toBe(
              `Deliberately exported text\n\n[Open in Uredan](${origin}/planner?task=${task.id})`
            );
            const issue = {
              id: input.id,
              identifier: "SYN-23",
              url: "https://linear.app/synthetic/issue/SYN-23/reviewed",
              creator: { id: f.viewerId },
              team: { id: f.teamId, organization: { id: f.workspaceId, urlKey: "synthetic" } },
              project: input.projectId ? { id: input.projectId } : null,
              state: { id: f.stateId, name: "Todo", type: "unstarted" }
            };
            remote.set(input.id, issue);
            if (creationEffect) {
              const effect = creationEffect;
              creationEffect = undefined;
              await effect();
            }
            if (lost) throw new Error("synthetic lost response with private provider details");
            return Response.json({ data: { issueCreate: { success: true, issue } } });
          }
          expect(query).toBe(linearIssueCandidateOperations.exact);
          exactCount++;
          const issue = absent
            ? null
            : (structuredClone(remote.get(variables.id) ?? null) as Record<string, unknown> | null);
          if (issue && wrongExact === "creator") issue.creator = { id: f.ownerId };
          if (issue && wrongExact === "id") issue.id = f.issueId;
          if (issue && wrongExact === "project") issue.project = { id: f.projectId };
          if (issue && wrongExact === "workspace")
            issue.team = { id: f.teamId, organization: { id: f.ownerId, urlKey: "synthetic" } };
          return Response.json({
            data: {
              viewer: { id: f.viewerId, organization: { id: f.workspaceId, urlKey: "synthetic" } },
              issue
            }
          });
        })
      );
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
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
      }
    });

    it.each(["browser", "mcp"])(
      "%s publishes the exact reviewed minimal issue and atomically retains one source without editing the task",
      async (transport) => {
        const input = await reviewed();
        const result =
          transport === "browser"
            ? await (await publishBrowser(input)).json()
            : (await tool("external_issue_publish_v2", input)).structuredContent;
        expect(result).toMatchObject({
          status: "linked",
          issue: {
            issueIdentifier: "SYN-23",
            workspaceId: f.workspaceId,
            teamId: f.teamId,
            projectId: null
          }
        });
        expect(creationCount).toBe(1);
        expect(exactCount).toBe(0);
        expect(await counts()).toEqual({ operations: 1, sources: 1 });
        expect(await createTaskRepository().getById(f.ownerId, task.id)).toMatchObject({
          title: task.title,
          notes: task.notes,
          version: task.version + 1,
          plannedMinutes: 45
        });
        const row = await createLinearIssuePublicationRepository().getForTask(f.ownerId, {
          taskId: input.taskId,
          operationId: input.operationId
        });
        expect(row).toMatchObject({
          state: "linked",
          issueId: result.issue.issueId,
          recoveryIssueId: result.issue.issueId
        });
        expect(JSON.stringify(row)).not.toMatch(
          /Private task notes|Deliberately exported|synthetic-read-create-token|reviewHandle/
        );
        expect(JSON.stringify(result)).not.toMatch(/Digest|dispatchToken|Private task notes/);
      }
    );
    it("keeps the selected project in the single mutation, acknowledgement and source identity", async () => {
      const input = await reviewed(f.projectId);
      expect(await (await publishBrowser(input)).json()).toMatchObject({
        status: "linked",
        issue: { projectId: f.projectId }
      });
      expect(creationCount).toBe(1);
      expect(await counts()).toEqual({ operations: 1, sources: 1 });
    });
    it.each([null, f.projectId])(
      "supports selected projects plus unprojected capture for destination %s",
      async (projectId) => {
        await harness.queryRows(
          "update linear_connection_scopes set selected_scope=$1::jsonb,version=version+1 where owner_id=$2",
          [
            JSON.stringify({
              teams: [{ teamId: f.teamId, projectIds: [f.projectId], includeUnprojected: true }]
            }),
            f.ownerId
          ]
        );
        const input = await reviewed(projectId);
        expect(await (await publishBrowser(input)).json()).toMatchObject({
          status: "linked",
          issue: { projectId }
        });
        expect(creationCount).toBe(1);
      }
    );

    it("concurrent browser/MCP confirmation of the same operation sends at most one mutation; replay works with creation off", async () => {
      let input = await reviewed();
      await Promise.all([publishBrowser(input), tool("external_issue_publish_v2", input)]);
      expect(creationCount).toBeLessThanOrEqual(1);
      expect(await counts()).toEqual({ operations: 1, sources: creationCount });
      if (creationCount === 0) {
        // Competing connection metadata leases may conservatively stop the
        // winner before mutation. Only its durable not-created result permits
        // an explicit new review/operation; an unknown result never does.
        expect(
          (await createLinearIssuePublicationRepository().getForTask(f.ownerId, {
            taskId: input.taskId,
            operationId: input.operationId
          }))!.state
        ).toBe("not_created");
        input = await reviewed();
        expect(await (await publishBrowser(input)).json()).toMatchObject({ status: "linked" });
      }
      expect(creationCount).toBe(1);
      vi.stubEnv("UREDAN_LINEAR_ISSUE_CREATE_ENABLED", "false");
      const count = requests.length;
      expect(
        await (
          await publishBrowser({ ...input, reviewHandle: "expired-or-replaced-handle".repeat(8) })
        ).json()
      ).toMatchObject({ status: "linked" });
      expect(requests.length).toBe(count);
      expect(
        (await publishBrowser({ ...input, fields: { ...input.fields, title: "Changed" } })).status
      ).toBe(409);
      expect(creationCount).toBe(1);
    });
    it.each([
      "catalog",
      "task",
      "grant",
      "scope",
      "permission",
      "cohort",
      "create_gate",
      "read_gate",
      "completed"
    ])("rejects changed %s after preparation before publication", async (kind) => {
      const input = await reviewed();
      if (kind === "catalog") changedDefault = true;
      if (kind === "task")
        await createTaskRepository().update(f.ownerId, task.id, { title: "Local edit" });
      if (kind === "grant")
        await harness.queryRows(
          "update integration_connections set grant_revision=grant_revision+1 where owner_id=$1",
          [f.ownerId]
        );
      if (kind === "scope")
        await harness.queryRows(
          "update linear_connection_scopes set version=version+1 where owner_id=$1",
          [f.ownerId]
        );
      if (kind === "permission")
        await harness.queryRows(
          "update integration_connections set granted_scopes=array['read'] where owner_id=$1",
          [f.ownerId]
        );
      if (kind === "cohort") vi.stubEnv("UREDAN_LINEAR_ROLLOUT_OWNER_IDS", f.viewerId);
      if (kind === "create_gate") vi.stubEnv("UREDAN_LINEAR_ISSUE_CREATE_ENABLED", "false");
      if (kind === "read_gate") vi.stubEnv("UREDAN_LINEAR_ENABLED", "false");
      if (kind === "completed") {
        await createTaskRepository().setCompletion(f.ownerId, task.id, true);
      }
      expect((await publishBrowser(input)).status).toBeGreaterThanOrEqual(400);
      expect(creationCount).toBe(0);
      expect(await counts()).toEqual({ operations: 0, sources: 0 });
    });
    it.each(["identity", "grant", "delete", "default"])(
      "checks %s again after durable intent and records no dispatch before the mutation",
      async (kind) => {
        const input = await reviewed();
        if (kind === "identity") wrongIdentity = true;
        if (kind === "default")
          identityEffect = async () => {
            changedDefault = true;
          };
        if (kind === "grant")
          identityEffect = () =>
            harness
              .queryRows(
                "update integration_connections set grant_revision=grant_revision+1 where owner_id=$1",
                [f.ownerId]
              )
              .then(() => undefined);
        if (kind === "delete")
          identityEffect = () =>
            createTaskRepository()
              .trash(f.ownerId, task.id)
              .then(() => undefined);
        const response = await publishBrowser(input);
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ status: "not_created" });
        expect(creationCount).toBe(0);
        expect(await counts()).toEqual({ operations: 1, sources: 0 });
      }
    );
    it("blocks publication while account deletion is fenced without creating an intent or provider issue", async () => {
      const input = await reviewed();
      await harness.queryRows(
        "insert into calendar_account_deletion_fences(owner_id,claim_token,claim_expires_at) values($1,$2,now()+interval '3 minutes')",
        [f.ownerId, randomUUID()]
      );
      expect((await publishBrowser(input)).status).toBeGreaterThanOrEqual(400);
      expect(creationCount).toBe(0);
      expect(await counts()).toEqual({ operations: 0, sources: 0 });
    });

    it("rejects v1 handles in v2 and keeps the original v1 publisher unavailable", async () => {
      const input = await reviewed();
      const oldResponse = await prepareV1(
        browser("POST", "external-issue-review", fields()),
        context()
      );
      const old = await oldResponse.json();
      expect(oldResponse.status).toBe(200);
      expect((await publishBrowser({ ...input, reviewHandle: old.reviewHandle })).status).toBe(409);
      expect((await publishV1(browser("POST", "external-issues", input), context())).status).toBe(
        503
      );
      expect(creationCount).toBe(0);
      expect(await counts()).toEqual({ operations: 0, sources: 0 });
    });
    it.each(["browser", "mcp"])(
      "%s exactly recovers lost provider response through a new runtime with creation off and never redispatches",
      async (transport) => {
        const input = await reviewed();
        lost = true;
        expect(await (await publishBrowser(input)).json()).toMatchObject({
          status: "checking_creation",
          issue: null
        });
        const row = await createLinearIssuePublicationRepository().getForTask(f.ownerId, {
          taskId: input.taskId,
          operationId: input.operationId
        });
        expect(row).toMatchObject({ state: "creation_uncertain", issueId: null });
        expect(remote.has(row!.recoveryIssueId!)).toBe(true);
        vi.stubEnv("UREDAN_LINEAR_ISSUE_CREATE_ENABLED", "false");
        const result =
          transport === "browser"
            ? await (await recoverBrowser(input)).json()
            : (await tool("external_issue_recover_v1", operationInput(input))).structuredContent;
        expect(result).toMatchObject({
          status: "linked",
          issue: { issueId: row!.recoveryIssueId }
        });
        expect(creationCount).toBe(1);
        expect(exactCount).toBe(1);
        expect(await counts()).toEqual({ operations: 1, sources: 1 });
        await recoverBrowser(input);
        expect(exactCount).toBe(1);
        expect(creationCount).toBe(1);
      }
    );
    it.each(["absent", "creator", "workspace", "project", "id", "fingerprint", "read_gate"])(
      "keeps the reserved hold for an unconfirmed %s exact result",
      async (kind) => {
        const input = await reviewed();
        lost = true;
        await publishBrowser(input);
        if (kind === "absent") absent = true;
        if (["creator", "workspace", "project", "id"].includes(kind)) wrongExact = kind;
        if (kind === "fingerprint")
          await harness.queryRows(
            "update linear_issue_publications set conformance_digest=$1 where owner_id=$2",
            ["a".repeat(64), f.ownerId]
          );
        if (kind === "read_gate") {
          vi.stubEnv("UREDAN_LINEAR_ISSUE_CREATE_ENABLED", "false");
          vi.stubEnv("UREDAN_LINEAR_ENABLED", "false");
        }
        expect(await (await recoverBrowser(input)).json()).toMatchObject({
          status: "checking_creation",
          issue: null
        });
        expect(await counts()).toEqual({ operations: 1, sources: 0 });
        expect(creationCount).toBe(1);
        expect(exactCount).toBe(["fingerprint", "read_gate"].includes(kind) ? 0 : 1);
      }
    );
    it("recovers a local link failure after acknowledgement, disconnect, and both kill switches", async () => {
      const input = await reviewed();
      creationEffect = async () => {
        await harness.queryRows(
          `create function test_block_linear_source_link() returns trigger language plpgsql as $$
             begin raise exception 'synthetic local link outage'; end $$`
        );
        await harness.queryRows(
          `create trigger test_block_linear_source_link before insert on task_integration_source_links
           for each row execute function test_block_linear_source_link()`
        );
      };
      try {
        expect(await (await publishBrowser(input)).json()).toMatchObject({
          status: "link_pending",
          issue: { issueIdentifier: "SYN-23" }
        });
        expect(await counts()).toEqual({ operations: 1, sources: 0 });
        expect(
          (await createLinearIssuePublicationRepository().getForTask(f.ownerId, {
            taskId: input.taskId,
            operationId: input.operationId
          }))!.state
        ).toBe("provider_acknowledged");
        await harness.queryRows("drop function test_block_linear_source_link() cascade");
        await harness.queryRows("delete from integration_connections where owner_id=$1", [
          f.ownerId
        ]);
        vi.stubEnv("UREDAN_LINEAR_ISSUE_CREATE_ENABLED", "false");
        vi.stubEnv("UREDAN_LINEAR_ENABLED", "false");
        const count = requests.length;
        expect(await (await recoverBrowser(input)).json()).toMatchObject({ status: "linked" });
        expect(requests.length).toBe(count);
        expect(await counts()).toEqual({ operations: 1, sources: 1 });
      } finally {
        await harness.queryRows("drop function if exists test_block_linear_source_link() cascade");
      }
    });
    it("isolates a known receipt and publisher from a second authenticated synthetic owner", async () => {
      const input = await reviewed();
      await publishBrowser(input);
      expect(
        (await publish(browser("POST", "external-issues-v2", input, f.viewerId), context())).status
      ).toBeGreaterThanOrEqual(400);
      expect(
        (
          await read(
            browser(
              "GET",
              `external-issues/operations/${input.operationId}`,
              undefined,
              f.viewerId
            ),
            context(input.operationId)
          )
        ).status
      ).toBe(404);
      expect((await tool("external_issue_publish_v2", input, scopes, f.viewerId)).isError).toBe(
        true
      );
      expect(creationCount).toBe(1);
      expect(await counts()).toEqual({ operations: 1, sources: 1 });
    });
  }
);
