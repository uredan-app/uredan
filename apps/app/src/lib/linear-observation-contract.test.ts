import { describe, expect, it } from "vitest";
import {
  linearWorkResourceV1Schema,
  linearSelectedScopeV1Schema,
  linearGrantedScopesSchema,
  linearResourceInSelectedScopeV1,
  type LinearWorkResourceV1
} from "@uredan/application";
import {
  linearObservationResourceInputSchema,
  linearObservationSelectedScopeSchema,
  linearObservationGrantedScopesSchema,
  linearObservationInSelectedScope
} from "@uredan/db";

const workspace = "20000000-0000-4000-8000-000000000002";
const team = "30000000-0000-4000-8000-000000000003";
const resource = "40000000-0000-4000-8000-000000000004";
const project = "50000000-0000-4000-8000-000000000005";
const issue: LinearWorkResourceV1 = {
  identity: {
    provider: "linear",
    providerInstanceId: workspace,
    resourceType: "issue",
    immutableResourceId: resource
  },
  title: "Review synthetic design",
  identifier: "SYN-123",
  workspace: { id: workspace, name: "Synthetic workspace" },
  teams: [{ id: team, key: "SYN", name: "Synthetic team" }],
  project: null,
  parentId: null,
  parentIdentifier: null,
  providerState: { id: "60000000-0000-4000-8000-000000000006", name: "Ready", type: "unstarted" },
  relationships: ["assigned"],
  priority: 2,
  estimate: 5,
  dueDate: "2026-10-12",
  startDate: null,
  targetDate: null,
  externalUrl: "https://linear.app/synthetic/issue/SYN-123/review-design",
  archivedAt: null,
  providerUpdatedAt: "2026-10-09T08:00:00.000Z",
  lastConfirmedAt: "2026-10-09T08:05:00.000Z"
};
const projectRow: LinearWorkResourceV1 = {
  ...issue,
  identity: { ...issue.identity, resourceType: "project", immutableResourceId: project },
  title: "Synthetic launch",
  identifier: null,
  estimate: null,
  dueDate: null,
  relationships: ["lead"],
  providerState: { ...issue.providerState, type: "planned" },
  externalUrl: "https://linear.app/synthetic/project/synthetic-launch-abcd/overview",
  targetDate: { kind: "timeframe", label: "Q4 2026", precision: "quarter" }
};

describe("Linear application/persistence projection parity", () => {
  it("retains identical normalized issue, sub-issue and project metadata", () => {
    const values = [
      issue,
      projectRow,
      { ...issue, parentId: project, parentIdentifier: "SYN-2" },
      {
        ...issue,
        identity: {
          ...issue.identity,
          immutableResourceId: "AB000000-0000-4000-8000-000000000001"
        },
        title: " Trimmed "
      },
      { ...projectRow, startDate: { kind: "exact", value: "2026-10-01" } }
    ];
    for (const value of values)
      expect(linearObservationResourceInputSchema.parse(value)).toEqual(
        linearWorkResourceV1Schema.parse(value)
      );
  });

  it("rejects the same untrusted private, malformed, unsafe and cross-kind fields", () => {
    const values = [
      { ...issue, description: "Private source body" },
      { ...issue, teams: [{ ...issue.teams[0]!, description: "Private team data" }] },
      { ...issue, providerState: { ...issue.providerState, description: "Private state" } },
      { ...issue, project: { id: project, name: "Project", description: "Private project" } },
      { ...issue, identity: { ...issue.identity, ownerId: resource } },
      { ...issue, providerState: { ...issue.providerState, type: "planned" } },
      { ...issue, title: "Unsafe\u202e" },
      { ...issue, title: "<script>" },
      { ...issue, title: "a".repeat(361) },
      { ...issue, dueDate: "2026-02-30" },
      { ...issue, identifier: "SYN-987" },
      { ...issue, parentId: resource },
      { ...issue, parentId: null, parentIdentifier: "SYN-2" },
      { ...issue, externalUrl: issue.externalUrl + "?token=secret" },
      { ...issue, externalUrl: issue.externalUrl.replace("linear.app", "evil.example") },
      { ...issue, workspace: { ...issue.workspace, id: project } },
      { ...issue, relationships: ["lead"] },
      { ...projectRow, estimate: 5 },
      { ...projectRow, relationships: ["assigned"] },
      { ...projectRow, dueDate: "2026-10-01" },
      { ...projectRow, targetDate: { kind: "timeframe", label: "Q4", precision: "week" } }
    ];
    for (const value of values) {
      expect(linearWorkResourceV1Schema.safeParse(value).success).toBe(false);
      expect(linearObservationResourceInputSchema.safeParse(value).success).toBe(false);
    }
  });

  it("agrees on per-team project/standalone scope and permission boundaries", () => {
    const selections = [
      { teams: [] },
      { teams: [{ teamId: team, projectIds: null, includeUnprojected: true }] },
      { teams: [{ teamId: team, projectIds: [], includeUnprojected: false }] },
      { teams: [{ teamId: team, projectIds: [project], includeUnprojected: false }] }
    ];
    for (const scope of selections) {
      expect(linearObservationSelectedScopeSchema.parse(scope)).toEqual(
        linearSelectedScopeV1Schema.parse(scope)
      );
      for (const value of [
        issue,
        projectRow,
        { ...issue, project: { id: project, name: "Project" } }
      ]) {
        expect(
          linearObservationInSelectedScope(linearObservationResourceInputSchema.parse(value), scope)
        ).toBe(linearResourceInSelectedScopeV1(value, scope));
      }
    }
    for (const scopes of [
      ["read"],
      ["issues:create", "read"],
      ["read", "read"],
      ["write", "read"],
      ["issues:create"]
    ]) {
      const app = linearGrantedScopesSchema.safeParse(scopes);
      const db = linearObservationGrantedScopesSchema.safeParse(scopes);
      expect(db.success).toBe(app.success);
      if (app.success && db.success) expect(db.data).toEqual(app.data);
    }
  });
});
