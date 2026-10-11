import { randomUUID } from "node:crypto";
import { vi } from "vitest";
import {
  ApplicationError,
  createExternalIssueApplication,
  createExternalIssueApplicationV2,
  createIssueReviewApplicationV2,
  resolveLinearIssueDestinationContextV2,
  type IssueReviewBindingV2,
  type ExternalIssueApplicationV2Ports,
  createIssueReviewApplication,
  createTrustedBrowserPrincipal,
  externalIssueRecordV1Schema,
  resolveLinearIssueDestinationContextV1,
  type ExternalIssueApplicationPorts,
  type ExternalIssueRecordV1,
  type IssueReviewApplicationPorts,
  type IssueReviewBindingV1,
  type IssueReviewPrepareV1Input
} from "../../src/index";
const owner = "11111111-1111-4111-8111-111111111111";
const taskId = "22222222-2222-4222-8222-222222222222";
const account = "33333333-3333-4333-8333-333333333333";
const workspace = "44444444-4444-4444-8444-444444444444";
const viewer = "55555555-5555-4555-8555-555555555555";
const teamId = "66666666-6666-4666-8666-666666666666";
const stateId = "77777777-7777-4777-8777-777777777777";
const projectId = "88888888-8888-4888-8888-888888888888";
const subject = "99999999-9999-4999-8999-999999999999";
const time = new Date("2026-10-09T18:00:00.000Z");
const input: IssueReviewPrepareV1Input = {
  provider: "linear",
  taskId,
  taskVersion: 0,
  connectionId: account,
  teamId,
  projectId: null,
  fields: { title: "Explicit title", description: "" }
};
function reviewFixture() {
  let now = new Date(time);
  const task = {
    id: taskId,
    version: 0,
    state: "active" as "active" | "completed" | "trashed",
    hasLinearSource: false
  };
  const selected = { teamId, projectIds: null as string[] | null, includeUnprojected: true };
  const connection = {
    id: account,
    providerSubjectId: subject,
    workspaceId: workspace,
    viewerId: viewer,
    grantRevision: 1,
    scopeVersion: 1,
    policyDigest: "a".repeat(64),
    accountLabel: "Synthetic account",
    grantedScopes: ["read"] as ("read" | "issues:create")[],
    selectedScope: { teams: [selected] }
  };
  const destination = resolveLinearIssueDestinationContextV1({
    workspace: { id: workspace, name: "Synthetic workspace" },
    viewerId: viewer,
    team: { id: teamId, key: "ENG", name: "Engineering" },
    teamUpdatedAt: time.toISOString(),
    selectedTeam: selected,
    triageEnabled: false,
    triageState: null,
    states: [
      {
        id: stateId,
        name: "Backlog",
        type: "backlog",
        position: 1,
        updatedAt: time.toISOString(),
        teamId
      }
    ],
    lastConfirmedAt: time.toISOString()
  });
  const bindings = new Map<string, { owner: string; value: IssueReviewBindingV1 }>();
  const ports: IssueReviewApplicationPorts = {
    appOrigin: "https://app.uredan.test",
    clock: () => now,
    assertAvailable: vi.fn(async () => {}),
    entitlements: { canWrite: vi.fn(async () => true) },
    tasks: {
      getTask: vi.fn(async (requestedOwner, id) =>
        requestedOwner === owner && id === taskId ? structuredClone(task) : null
      )
    },
    connections: {
      getConnection: vi.fn(async (requestedOwner, id) =>
        requestedOwner === owner && id === account ? structuredClone(connection) : null
      )
    },
    destinations: {
      read: vi.fn(async () => ({ destination: structuredClone(destination), project: null }))
    },
    handles: {
      seal: vi.fn(async (requestedOwner, value) => {
        const handle = `opaque_${bindings.size.toString().padStart(32, "0")}`;
        bindings.set(handle, { owner: requestedOwner, value });
        return handle;
      }),
      open: vi.fn(async (requestedOwner, handle) => {
        const result = bindings.get(handle);
        if (!result || result.owner !== requestedOwner) throw new Error("invalid");
        return result.value;
      })
    }
  };
  return {
    ports,
    application: createIssueReviewApplication(ports),
    principal: createTrustedBrowserPrincipal(owner),
    task,
    connection,
    destination,
    bindings,
    getTime() {
      return now;
    },
    setTime(value: Date) {
      now = value;
    }
  };
}

export const publicationIds = {
  owner,
  taskId,
  account,
  workspace,
  viewer,
  teamId,
  subject,
  projectId
};
export async function publicationFixture(version: 1 | 2 = 1) {
  const f = reviewFixture();
  f.connection.grantedScopes.push("issues:create");
  const bindingsV2 = new Map<string, IssueReviewBindingV2>();
  const todo = {
    id: stateId,
    name: "Todo",
    type: "unstarted",
    position: 2,
    updatedAt: time.toISOString(),
    teamId
  };
  const destinationV2 = resolveLinearIssueDestinationContextV2({
    workspace: f.destination.workspace,
    viewerId: viewer,
    team: f.destination.team,
    teamUpdatedAt: time.toISOString(),
    selectedTeam: f.destination.selectedTeam,
    triageEnabled: false,
    triageState: null,
    defaultState: todo,
    states: [todo],
    lastConfirmedAt: time.toISOString()
  });
  const applicationV2 = createIssueReviewApplicationV2({
    ...f.ports,
    destinations: { read: async () => ({ destination: destinationV2, project: null }) },
    handles: {
      async seal(requestedOwner, value) {
        if (requestedOwner !== owner) throw new Error();
        const handle = `v2_${randomUUID()}`;
        bindingsV2.set(handle, value);
        return handle;
      },
      async open(requestedOwner, handle) {
        const binding = bindingsV2.get(handle);
        if (requestedOwner !== owner || !binding) throw new Error();
        return binding;
      }
    }
  });
  const prepared = await (version === 1 ? f.application : applicationV2).prepare(
    f.principal,
    input
  );
  const operationId = randomUUID();
  const publicationInput = {
    ...input,
    operationId,
    reviewHandle: prepared.reviewHandle,
    confirmation: {
      contentDigest: prepared.contentDigest,
      reviewDigest: prepared.reviewDigest,
      effect: prepared.effect
    }
  };
  const records = new Map<string, ExternalIssueRecordV1>();
  const events: string[] = [];
  const ack = {
    issueId: randomUUID(),
    workspaceId: workspace,
    teamId,
    projectId: null,
    issueIdentifier: "ENG-23",
    issueUrl: "https://linear.app/synthetic/issue/ENG-23/reviewed"
  };
  const stored = (ownerId: string, id: string) => {
    const row = records.get(id);
    if (!row || row.ownerId !== ownerId) throw new ApplicationError("NOT_FOUND", "Not found.");
    return row;
  };
  const operations: ExternalIssueApplicationPorts["operations"] = {
    findPendingForTask: vi.fn(
      async (requestedOwner, id) =>
        [...records.values()].find(
          (row) =>
            row.ownerId === requestedOwner &&
            row.taskId === id &&
            ["dispatching", "creation_uncertain", "provider_acknowledged"].includes(row.state)
        ) ?? null
    ),
    getForTask: vi.fn<ExternalIssueApplicationPorts["operations"]["getForTask"]>(
      async (requestedOwner, key) => {
        const row = records.get(key.operationId);
        return row && row.ownerId === requestedOwner && row.taskId === key.taskId
          ? structuredClone(row)
          : null;
      }
    ),
    begin: vi.fn<ExternalIssueApplicationPorts["operations"]["begin"]>(
      async (requestedOwner, intent) => {
        events.push("begin");
        const existing = records.get(intent.operationId);
        if (existing) throw new ApplicationError("CONFLICT", "Concurrent reservation.");
        if (
          [...records.values()].some(
            (row) =>
              row.ownerId === requestedOwner &&
              row.taskId === intent.taskId &&
              ["dispatching", "creation_uncertain", "provider_acknowledged"].includes(row.state)
          )
        )
          throw new ApplicationError("CONFLICT", "Pending publication.");
        const row = externalIssueRecordV1Schema.parse({
          ...intent,
          ownerId: requestedOwner,
          dispatchToken: randomUUID(),
          dispatchExpiresAt: new Date(f.getTime().getTime() + 120000),
          state: "dispatching",
          issueId: null,
          issueIdentifier: null,
          issueUrl: null,
          linkedSourceId: null,
          updatedAt: f.getTime()
        });
        records.set(row.operationId, row);
        return { kind: "dispatch", operation: structuredClone(row) };
      }
    ),
    assertDispatchReady: vi.fn<ExternalIssueApplicationPorts["operations"]["assertDispatchReady"]>(
      async (requestedOwner, key) => {
        events.push("ready");
        const row = stored(requestedOwner, key.operationId);
        if (
          row.state !== "dispatching" ||
          row.dispatchToken !== key.dispatchToken ||
          row.dispatchExpiresAt <= f.getTime() ||
          row.reviewExpiresAt <= f.getTime()
        )
          throw new ApplicationError("CONFLICT", "Claim expired.");
      }
    ),
    recordRequestNotSent: vi.fn<
      ExternalIssueApplicationPorts["operations"]["recordRequestNotSent"]
    >(async (requestedOwner, key) => {
      events.push("not_sent");
      const row = stored(requestedOwner, key.operationId);
      if (row.dispatchExpiresAt <= f.getTime()) throw new ApplicationError("CONFLICT", "Expired.");
      row.state = "not_created";
      return structuredClone(row);
    }),
    markUncertain: vi.fn<ExternalIssueApplicationPorts["operations"]["markUncertain"]>(
      async (requestedOwner, key) => {
        events.push("uncertain");
        const row = stored(requestedOwner, key.operationId);
        if (row.state === "dispatching") row.state = "creation_uncertain";
        return structuredClone(row);
      }
    ),
    acknowledge: vi.fn<ExternalIssueApplicationPorts["operations"]["acknowledge"]>(
      async (requestedOwner, value) => {
        events.push("ack");
        const row = stored(requestedOwner, value.operationId);
        Object.assign(row, {
          issueId: value.issueId,
          issueIdentifier: value.issueIdentifier,
          issueUrl: value.issueUrl,
          state: "provider_acknowledged"
        });
        return structuredClone(row);
      }
    ),
    linkAcknowledgedIssue: vi.fn<
      ExternalIssueApplicationPorts["operations"]["linkAcknowledgedIssue"]
    >(async (requestedOwner, key) => {
      events.push("link");
      const row = stored(requestedOwner, key.operationId);
      row.state = "linked";
      row.linkedSourceId = randomUUID();
      return structuredClone(row);
    })
  };
  const create = vi.fn(async () => {
    events.push("create");
    return structuredClone(ack);
  });
  const assertReady = vi.fn(async () => {
    events.push("protocol_ready");
  });
  const ports: ExternalIssueApplicationPorts = {
    assertPrincipalCurrent: vi.fn(async () => {}),
    clock: f.getTime,
    entitlements: f.ports.entitlements,
    reviews: f.application,
    assertAvailable: vi.fn(async () => {}),
    operations,
    protocol: {
      prepare: vi.fn(async () => ({
        conformanceDigest: "b".repeat(64),
        workspaceUrlKey: "synthetic",
        recoveryIssueId: ack.issueId,
        assertReady,
        create
      })),
      resolve: vi.fn(async () => ({
        conformanceDigest: "b".repeat(64),
        acknowledgement: structuredClone(ack)
      }))
    }
  };
  const portsV2: ExternalIssueApplicationV2Ports = {
    ...ports,
    reviews: applicationV2,
    protocol: {
      prepare: vi.fn(async () => ({
        conformanceDigest: "b".repeat(64),
        workspaceUrlKey: "synthetic",
        recoveryIssueId: ack.issueId,
        assertReady,
        create
      })),
      resolve: ports.protocol.resolve
    }
  };
  return {
    ...f,
    prepared,
    destinationV2,
    applicationV2: createExternalIssueApplicationV2(portsV2),
    portsV2,
    reviewPorts: f.ports,
    reviewApplication: f.application,
    ports,
    application: createExternalIssueApplication(ports),
    publicationInput,
    operationInput: { provider: "linear" as const, taskId, operationId },
    records,
    events,
    ack,
    create,
    assertReady,
    stored
  };
}
