import { isActiveLinearWorkV1 } from "@uredan/application";
import { describe, expect, it, vi } from "vitest";

import {
  createLinearWorkProvider,
  linearWorkQueries,
  linearWorkRetryAt,
  LinearWorkResourceOutOfScopeError,
  type LinearProviderContinuation
} from "./linear-work-provider";

const workspaceId = "11111111-1111-4111-8111-111111111111";
const viewerId = "22222222-2222-4222-8222-222222222222";
const teamId = "33333333-3333-4333-8333-333333333333";
const secondTeamId = "44444444-4444-4444-8444-444444444444";
const issueId = "55555555-5555-4555-8555-555555555555";
const projectId = "66666666-6666-4666-8666-666666666666";
const stateId = "77777777-7777-4777-8777-777777777777";
const parentId = "88888888-8888-4888-8888-888888888888";
const now = new Date("2026-10-09T00:00:00Z");
const context = { workspaceId, viewerId };
const viewer = {
  id: viewerId,
  organization: { id: workspaceId, name: "Synthetic workspace", urlKey: "synthetic" }
};
const team = { id: teamId, key: "SYN", name: "Synthetic team", organization: { id: workspaceId } };
const scope = { teams: [{ teamId, projectIds: null, includeUnprojected: true }] };
const pageInfo: { hasNextPage: boolean; endCursor: string | null } = {
  hasNextPage: false,
  endCursor: null
};
const issue = {
  id: issueId,
  identifier: "SYN-1",
  title: "Synthetic issue",
  updatedAt: now.toISOString(),
  archivedAt: null,
  dueDate: "2026-10-12",
  priority: 2,
  estimate: 5,
  url: "https://linear.app/synthetic/issue/SYN-1/synthetic-issue",
  team,
  project: null,
  parent: { id: parentId, identifier: "SYN-2" },
  state: { id: stateId, name: "Triage", type: "triage" },
  assignee: null,
  creator: null
};
const project = {
  id: projectId,
  name: "Synthetic project",
  updatedAt: now.toISOString(),
  archivedAt: null,
  priority: 1,
  url: "https://linear.app/synthetic/project/synthetic-project-abc123/overview",
  startDate: "2026-10-01",
  startDateResolution: "month",
  targetDate: "2027-01-01",
  targetDateResolution: "quarter",
  status: { id: stateId, name: "Planned", type: "planned" },
  lead: { id: viewerId },
  creator: null,
  members: { nodes: [{ id: viewerId }], pageInfo },
  teams: { nodes: [team], pageInfo }
};
const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(value), { status, headers });
const issuePage = (nodes: unknown[] = [issue], info = pageInfo) => ({
  data: { viewer, issues: { nodes, pageInfo: info } }
});
const projectPage = (nodes: unknown[] = [project]) => ({
  data: { viewer, projects: { nodes, pageInfo } }
});
const provider = (fetch: typeof globalThis.fetch, clock = () => now) =>
  createLinearWorkProvider({ accessToken: "synthetic-access", context, fetch, now: clock });

describe("bounded Linear work provider", () => {
  it("classifies only a complete named project read with an empty selected-team join as out of scope", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(
        json({ data: { viewer, project: { ...project, teams: { nodes: [], pageInfo } } } })
      );
    await expect(
      provider(fetch).getResource({ kind: "project", resourceId: projectId, scope })
    ).rejects.toBeInstanceOf(LinearWorkResourceOutOfScopeError);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetch.mock.calls[0]![1]!.body as string)).toEqual({
      query: linearWorkQueries.project,
      variables: { id: projectId, teamIds: [teamId], viewerId }
    });
  });

  it.each([
    [
      "partial teams",
      { teams: { nodes: [], pageInfo: { hasNextPage: true, endCursor: "next" } } },
      "invalid_response"
    ],
    [
      "partial members",
      { members: { nodes: [], pageInfo: { hasNextPage: true, endCursor: "next" } } },
      "invalid_response"
    ],
    [
      "foreign member",
      { members: { nodes: [{ id: secondTeamId }], pageInfo } },
      "invalid_response"
    ],
    ["substituted UUID", { id: parentId }, "identity_mismatch"],
    [
      "foreign workspace URL",
      { url: "https://linear.app/other/project/project-abc123" },
      "identity_mismatch"
    ],
    ["issue URL", { url: "https://linear.app/synthetic/issue/SYN-1" }, "invalid_response"],
    [
      "unsafe URL",
      { url: "https://linear.app.evil.test/synthetic/project/project-abc123" },
      "invalid_response"
    ],
    ["unexpected content", { description: "private content" }, "invalid_response"],
    ["malformed status", { status: null }, "invalid_response"]
  ])("does not turn %s into project scope-loss evidence", async (_name, changes, code) => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      json({
        data: { viewer, project: { ...project, teams: { nodes: [], pageInfo }, ...changes } }
      })
    );
    await expect(
      provider(fetch).getResource({ kind: "project", resourceId: projectId, scope })
    ).rejects.toMatchObject({ code });
  });

  it.each([
    ["foreign viewer", { ...viewer, id: secondTeamId }],
    ["foreign workspace", { ...viewer, organization: { ...viewer.organization, id: secondTeamId } }]
  ])("rejects %s before classifying the empty project join", async (_name, otherViewer) => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      json({
        data: { viewer: otherViewer, project: { ...project, teams: { nodes: [], pageInfo } } }
      })
    );
    await expect(
      provider(fetch).getResource({ kind: "project", resourceId: projectId, scope })
    ).rejects.toMatchObject({ code: "identity_mismatch" });
  });

  it("rejects partial GraphQL success and empty list/catalog rows without classifying exact scope loss", async () => {
    const empty = { ...project, teams: { nodes: [], pageInfo } };
    await expect(
      provider(
        vi.fn<typeof globalThis.fetch>().mockResolvedValue(
          json({
            data: { viewer, project: empty },
            errors: [{ message: "Synthetic partial result" }]
          })
        )
      ).getResource({ kind: "project", resourceId: projectId, scope })
    ).rejects.toMatchObject({ code: "invalid_response" });
    await expect(
      provider(
        vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(projectPage([empty])))
      ).listProjects({ scope })
    ).rejects.toMatchObject({ code: "invalid_response" });
    await expect(
      provider(
        vi.fn<typeof globalThis.fetch>().mockResolvedValue(
          json({
            data: {
              viewer,
              projects: {
                nodes: [{ id: projectId, name: project.name, teams: { nodes: [], pageInfo } }],
                pageInfo
              }
            }
          })
        )
      ).listProjectCatalog({ teamIds: [teamId] })
    ).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("requests fixed metadata-only queries and explicit team/project restrictions without an assignment default", async () => {
    for (const query of Object.values(linearWorkQueries)) {
      expect(query).not.toMatch(
        /\b(?:mutation|description|comments|history|attachments|documents|customers|email|sourceCode)\b/
      );
      expect(query).toContain("viewer { id organization { id name urlKey } }");
    }
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(issuePage()));
    const page = await provider(fetch).listIssues({
      scope,
      search: "Synthetic",
      updatedSince: "2026-10-08T00:00:00Z"
    });
    expect(page.items[0]).toMatchObject({
      identity: {
        provider: "linear",
        providerInstanceId: workspaceId,
        resourceType: "issue",
        immutableResourceId: issueId
      },
      parentId,
      parentIdentifier: "SYN-2",
      relationships: [],
      estimate: 5,
      dueDate: "2026-10-12"
    });
    expect(isActiveLinearWorkV1(page.items[0]!)).toBe(true);
    expect(page.complete).toBe(true);
    const [endpoint, init] = fetch.mock.calls[0]!;
    expect(endpoint).toBe("https://api.linear.app/graphql");
    expect(init).toMatchObject({
      method: "POST",
      redirect: "error",
      cache: "no-store",
      headers: { authorization: "Bearer synthetic-access" }
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init!.body as string)).toEqual({
      query: linearWorkQueries.issues,
      variables: {
        after: null,
        filter: {
          and: [
            {
              or: [
                {
                  team: { id: { eq: teamId } },
                  or: [{ project: { null: false } }, { project: { null: true } }]
                }
              ]
            },
            { title: { containsIgnoreCase: "Synthetic" } },
            { updatedAt: { gte: "2026-10-08T00:00:00Z" } }
          ]
        }
      }
    });
    expect(JSON.stringify(page)).not.toContain("synthetic-access");
  });

  it("returns one multi-team project with verified lead/member context and approximate dates", async () => {
    const twoTeams = {
      teams: [
        ...scope.teams,
        { teamId: secondTeamId, projectIds: [projectId], includeUnprojected: true }
      ]
    };
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(
        json(
          projectPage([
            { ...project, teams: { nodes: [team, { ...team, id: secondTeamId }], pageInfo } }
          ])
        )
      );
    const page = await provider(fetch).listProjects({ scope: twoTeams });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      title: "Synthetic project",
      identifier: null,
      project: null,
      parentId: null,
      relationships: ["lead", "member"],
      estimate: null,
      dueDate: null,
      startDate: { kind: "timeframe", label: "2026-10", precision: "month" },
      targetDate: { kind: "timeframe", label: "2027 Q1", precision: "quarter" }
    });
    expect(JSON.parse(fetch.mock.calls[0]![1]!.body as string).variables).toMatchObject({
      teamIds: [teamId, secondTeamId],
      viewerId
    });
  });

  it("catalogs only accessible teams and projects in the explicitly requested teams", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(json({ data: { viewer, teams: { nodes: [team], pageInfo } } }))
      .mockResolvedValueOnce(
        json({
          data: {
            viewer,
            projects: {
              nodes: [
                { id: projectId, name: "Synthetic project", teams: { nodes: [team], pageInfo } }
              ],
              pageInfo
            }
          }
        })
      );
    const source = provider(fetch);
    expect((await source.listTeams()).items).toEqual([
      { id: teamId, key: "SYN", name: "Synthetic team" }
    ]);
    expect((await source.listProjectCatalog({ teamIds: [teamId] })).items[0]?.id).toBe(projectId);
    expect(JSON.parse(fetch.mock.calls[1]![1]!.body as string).variables.filter).toEqual({
      accessibleTeams: { some: { id: { in: [teamId] } } }
    });
    await expect(source.listProjectCatalog({ teamIds: [] })).rejects.toMatchObject({
      code: "invalid_context"
    });
  });

  it("binds searched and exact-ID catalogs to private continuations and verifies returned IDs", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        json({
          data: {
            viewer,
            teams: { nodes: [team], pageInfo: { hasNextPage: true, endCursor: "teams-next" } }
          }
        })
      )
      .mockResolvedValueOnce(
        json({
          data: {
            viewer,
            projects: {
              nodes: [
                { id: projectId, name: "Synthetic project", teams: { nodes: [team], pageInfo } }
              ],
              pageInfo
            }
          }
        })
      );
    const source = provider(fetch);
    const first = await source.listTeams({ teamIds: [teamId], search: "Synthetic" });
    expect(JSON.parse(fetch.mock.calls[0]![1]!.body as string).variables.filter).toEqual({
      id: { in: [teamId] },
      name: { containsIgnoreCase: "Synthetic" }
    });
    await expect(
      source.listTeams({ teamIds: [teamId], search: "Changed", continuation: first.continuation! })
    ).rejects.toMatchObject({ code: "invalid_context" });
    await source.listProjectCatalog({
      teamIds: [teamId],
      projectIds: [projectId],
      search: "Project"
    });
    expect(JSON.parse(fetch.mock.calls[1]![1]!.body as string).variables.filter).toEqual({
      and: [
        { accessibleTeams: { some: { id: { in: [teamId] } } } },
        { id: { in: [projectId] } },
        { name: { containsIgnoreCase: "Project" } }
      ]
    });
    await expect(
      provider(
        vi
          .fn<typeof globalThis.fetch>()
          .mockResolvedValue(
            json({ data: { viewer, teams: { nodes: [{ ...team, id: secondTeamId }], pageInfo } } })
          )
      ).listTeams({ teamIds: [teamId] })
    ).rejects.toMatchObject({ code: "scope_mismatch" });
    await expect(
      provider(
        vi.fn<typeof globalThis.fetch>().mockResolvedValue(
          json({
            data: {
              viewer,
              projects: {
                nodes: [
                  { id: parentId, name: "Other project", teams: { nodes: [team], pageInfo } }
                ],
                pageInfo
              }
            }
          })
        )
      ).listProjectCatalog({ teamIds: [teamId], projectIds: [projectId] })
    ).rejects.toMatchObject({ code: "scope_mismatch" });
  });

  it("checks the local fence before every provider request and preserves its safe error", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      json({
        data: {
          viewer,
          teams: { nodes: [team], pageInfo: { hasNextPage: true, endCursor: "teams-next" } }
        }
      })
    );
    const changed = new Error("local scope changed");
    const beforeRequest = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(changed);
    const source = createLinearWorkProvider({
      accessToken: "synthetic-access",
      context,
      fetch,
      now: () => now,
      beforeRequest
    });
    const first = await source.listTeams();
    await expect(source.listTeams({ continuation: first.continuation! })).rejects.toBe(changed);
    expect(beforeRequest).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("does not fetch anything for an empty selection or an explicitly empty project/unprojected scope", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const source = provider(fetch);
    const empty = { teams: [{ teamId, projectIds: [], includeUnprojected: false }] };
    expect((await source.listIssues({ scope: empty })).items).toEqual([]);
    expect((await source.listProjects({ scope: empty })).complete).toBe(true);
    expect((await source.listIssues({ scope: { teams: [] } })).complete).toBe(true);
    await expect(
      source.getResource({ kind: "issue", resourceId: issueId, scope: empty })
    ).rejects.toMatchObject({ code: "scope_mismatch" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("enforces optional project restrictions even when the provider ignores its filter", async () => {
    const restricted = { teams: [{ teamId, projectIds: [projectId], includeUnprojected: false }] };
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(issuePage()));
    await expect(provider(fetch).listIssues({ scope: restricted })).rejects.toMatchObject({
      code: "scope_mismatch"
    });
    expect(JSON.parse(fetch.mock.calls[0]![1]!.body as string).variables.filter.and[0]).toEqual({
      or: [{ team: { id: { eq: teamId } }, or: [{ project: { id: { in: [projectId] } } }] }]
    });
    const included = provider(
      vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValue(
          json(issuePage([{ ...issue, project: { id: projectId, name: "Selected project" } }]))
        )
    );
    expect((await included.listIssues({ scope: restricted })).items).toHaveLength(1);
    await expect(
      provider(
        vi
          .fn<typeof globalThis.fetch>()
          .mockResolvedValue(json(projectPage([{ ...project, id: parentId }])))
      ).listProjects({ scope: restricted })
    ).rejects.toMatchObject({ code: "scope_mismatch" });
  });

  it.each([
    ["unselected team", { ...issue, team: { ...team, id: secondTeamId } }, "scope_mismatch"],
    [
      "other workspace",
      { ...issue, team: { ...team, organization: { id: secondTeamId } } },
      "identity_mismatch"
    ],
    [
      "different workspace URL",
      { ...issue, url: "https://linear.app/other/issue/SYN-1" },
      "identity_mismatch"
    ],
    [
      "identifier mismatch",
      { ...issue, url: "https://linear.app/synthetic/issue/SYN-2" },
      "invalid_response"
    ],
    [
      "unsafe URL",
      { ...issue, url: "https://linear.app.evil.test/synthetic/issue/SYN-1" },
      "invalid_response"
    ],
    ["description returned", { ...issue, description: "private content" }, "invalid_response"],
    ["self parent", { ...issue, parent: { id: issueId, identifier: "SYN-1" } }, "invalid_response"],
    ["null state", { ...issue, state: null }, "invalid_response"],
    ["non-date due date", { ...issue, dueDate: "2026-02-30" }, "invalid_response"],
    ["invalid points", { ...issue, estimate: -1 }, "invalid_response"],
    ["unsafe title", { ...issue, title: "private\u202e text" }, "invalid_response"]
  ])("rejects %s before exposing a projection", async (_name, node, code) => {
    await expect(
      provider(
        vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(issuePage([node])))
      ).listIssues({ scope })
    ).rejects.toMatchObject({ code });
  });

  it("checks viewer and workspace identity on every page and exact UUID on refetch", async () => {
    for (const differentViewer of [
      { ...viewer, id: secondTeamId },
      { ...viewer, organization: { ...viewer.organization, id: secondTeamId } }
    ]) {
      await expect(
        provider(
          vi
            .fn<typeof globalThis.fetch>()
            .mockResolvedValue(json({ data: { ...issuePage().data, viewer: differentViewer } }))
        ).listIssues({ scope })
      ).rejects.toMatchObject({ code: "identity_mismatch" });
    }
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(json({ data: { viewer, issue: { ...issue, id: parentId } } }));
    await expect(
      provider(fetch).getResource({ kind: "issue", resourceId: issueId, scope })
    ).rejects.toMatchObject({ code: "identity_mismatch" });
    const source = provider(
      vi.fn<typeof globalThis.fetch>().mockResolvedValue(json({ data: { viewer, issue: null } }))
    );
    await expect(
      source.getResource({ kind: "issue", resourceId: issueId, scope })
    ).rejects.toMatchObject({ code: "resource_unavailable" });
  });

  it("retains completed/archive context, handles unknown states conservatively and accepts provider-confirmed changed links", async () => {
    for (const node of [
      { ...issue, state: { ...issue.state, type: "completed" } },
      { ...issue, archivedAt: now.toISOString() },
      { ...issue, state: { ...issue.state, type: "future_state" } }
    ]) {
      const value = (
        await provider(
          vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(issuePage([node])))
        ).listIssues({ scope })
      ).items[0]!;
      expect(isActiveLinearWorkV1(value)).toBe(false);
    }
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      json({
        data: {
          viewer: { ...viewer, organization: { ...viewer.organization, urlKey: "renamed" } },
          issue: {
            ...issue,
            identifier: "NEW-23",
            url: "https://linear.app/renamed/issue/NEW-23/renamed-title"
          }
        }
      })
    );
    expect(
      (await provider(fetch).getResource({ kind: "issue", resourceId: issueId, scope })).identity
        .immutableResourceId
    ).toBe(issueId);
  });

  it("exposes only verified workspace context and rejects a slug change within one refresh", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(issuePage()));
    const adapter = provider(fetch);
    expect(adapter.getWorkspaceContext()).toBeNull();
    await adapter.listIssues({ scope });
    expect(adapter.getWorkspaceContext()).toEqual({
      workspaceId,
      viewerId,
      workspaceName: "Synthetic workspace",
      workspaceUrlKey: "synthetic"
    });
    const context = adapter.getWorkspaceContext()!;
    context.workspaceUrlKey = "caller-change";
    expect(adapter.getWorkspaceContext()!.workspaceUrlKey).toBe("synthetic");
    fetch.mockResolvedValueOnce(
      json({
        data: {
          viewer: { ...viewer, organization: { ...viewer.organization, urlKey: "renamed" } },
          issues: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } }
        }
      })
    );
    await expect(adapter.listIssues({ scope })).rejects.toMatchObject({ code: "scope_mismatch" });
    expect(adapter.getWorkspaceContext()!.workspaceUrlKey).toBe("synthetic");
  });

  it("never interprets HTTP 200 partial errors, missing/null nodes or unknown payload fields as a successful page", async () => {
    for (const body of [
      { ...issuePage(), errors: [{ message: "private failure" }] },
      { data: { viewer, issues: null } },
      issuePage([null]),
      { data: { ...issuePage().data, private: "private content" } },
      { ...issuePage(), private: "private content" },
      issuePage([issue, issue]),
      issuePage(Array.from({ length: 51 }, () => issue))
    ]) {
      await expect(
        provider(vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(body))).listIssues({
          scope
        })
      ).rejects.toMatchObject({
        code: "invalid_response",
        message: "Linear work could not be read."
      });
    }
    for (const status of [401, 403])
      await expect(
        provider(
          vi.fn<typeof globalThis.fetch>().mockResolvedValue(json({ private: "body" }, status))
        ).listIssues({ scope })
      ).rejects.toMatchObject({ code: "permission_required" });
  });

  it("binds pagination to this session, kind, selection and filters, consumes handles once, and rejects looping cursors", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        json(issuePage([issue], { hasNextPage: true, endCursor: "provider-cursor" }))
      )
      .mockResolvedValueOnce(
        json(issuePage([], { hasNextPage: true, endCursor: "provider-cursor" }))
      );
    const source = provider(fetch);
    const first = await source.listIssues({ scope });
    expect(first.complete).toBe(false);
    expect(JSON.stringify(first.continuation)).not.toContain("provider-cursor");
    for (const value of [
      { scope, search: "changed", continuation: first.continuation! },
      {
        scope: { teams: [{ ...scope.teams[0]!, projectIds: [projectId] }] },
        continuation: first.continuation!
      },
      { scope, continuation: { ...first.continuation! } as LinearProviderContinuation }
    ])
      await expect(source.listIssues(value)).rejects.toMatchObject({ code: "invalid_context" });
    await expect(
      source.listProjects({ scope, continuation: first.continuation! })
    ).rejects.toMatchObject({ code: "invalid_context" });
    await expect(
      provider(fetch).listIssues({ scope, continuation: first.continuation! })
    ).rejects.toMatchObject({ code: "invalid_context" });
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect(
      source.listIssues({ scope, continuation: first.continuation! })
    ).rejects.toMatchObject({ code: "invalid_response" });
    await expect(
      source.listIssues({ scope, continuation: first.continuation! })
    ).rejects.toMatchObject({ code: "invalid_context" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("honors millisecond request/endpoint/complexity reset signals and GraphQL RATELIMITED errors", async () => {
    expect(
      linearWorkRetryAt(
        new Headers({
          "X-RateLimit-Requests-Remaining": "0",
          "X-RateLimit-Requests-Reset": String(now.getTime() + 3_000),
          "X-RateLimit-Complexity-Remaining": "0",
          "X-RateLimit-Complexity-Reset": String(now.getTime() + 8_000)
        }),
        now
      )
    ).toEqual(new Date(now.getTime() + 8_000));
    expect(
      linearWorkRetryAt(
        new Headers({
          "X-RateLimit-Endpoint-Requests-Remaining": "0",
          "X-RateLimit-Endpoint-Requests-Reset": String(now.getTime() + 99_999_999)
        }),
        now
      )
    ).toEqual(new Date(now.getTime() + 900_000));
    for (const status of [200, 400]) {
      const fetch = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValue(
          json({ errors: [{ message: "private", extensions: { code: "RATELIMITED" } }] }, status)
        );
      const source = provider(fetch);
      await expect(source.listIssues({ scope })).rejects.toMatchObject({
        code: "rate_limited",
        retryAt: new Date(now.getTime() + 60_000)
      });
      await expect(source.listTeams()).rejects.toMatchObject({ code: "rate_limited" });
      expect(fetch).toHaveBeenCalledTimes(1);
    }
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      json(issuePage(), 200, {
        "X-RateLimit-Requests-Remaining": "0",
        "X-RateLimit-Requests-Reset": String(now.getTime() + 3_000)
      })
    );
    const source = provider(fetch);
    expect((await source.listIssues({ scope })).retryAt).toEqual(new Date(now.getTime() + 3_000));
    await expect(source.listTeams()).rejects.toMatchObject({ code: "rate_limited" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("cancels oversized streams and bounds response length and query complexity", async () => {
    const cancel = vi.fn();
    const oversized = () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            controller.enqueue(new Uint8Array(256 * 1_024));
          },
          cancel
        })
      );
    await expect(
      provider(vi.fn<typeof globalThis.fetch>().mockResolvedValue(oversized())).listIssues({
        scope
      })
    ).rejects.toMatchObject({ code: "budget_exceeded" });
    expect(cancel).toHaveBeenCalledOnce();
    const headerCases: Record<string, string>[] = [
      { "content-length": "524289" },
      { "X-Complexity": "7501" }
    ];
    for (const headers of headerCases)
      await expect(
        provider(
          vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(issuePage(), 200, headers))
        ).listIssues({ scope })
      ).rejects.toMatchObject({ code: "budget_exceeded" });
  });

  it("keeps nested project team/member pagination complete and avoids fabricated membership", async () => {
    for (const node of [
      {
        ...project,
        teams: { ...project.teams, pageInfo: { hasNextPage: true, endCursor: "next" } }
      },
      { ...project, members: { nodes: [{ id: secondTeamId }], pageInfo } },
      {
        ...project,
        members: { ...project.members, pageInfo: { hasNextPage: true, endCursor: "next" } }
      },
      { ...project, teams: { nodes: [{ ...team, id: secondTeamId }], pageInfo } }
    ])
      await expect(
        provider(
          vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(projectPage([node])))
        ).listProjects({ scope })
      ).rejects.toBeInstanceOf(Error);
    const resource = (
      await provider(
        vi
          .fn<typeof globalThis.fetch>()
          .mockResolvedValue(
            json(projectPage([{ ...project, lead: null, members: { nodes: [], pageInfo } }]))
          )
      ).listProjects({ scope })
    ).items[0]!;
    expect(resource.relationships).toEqual([]);
  });

  it("prevents concurrent requests, expires read sessions and sanitizes network failures", async () => {
    let resolve!: (response: Response) => void;
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        })
    );
    let time = now;
    const source = provider(fetch, () => time);
    const pending = source.listIssues({ scope });
    await expect(source.listTeams()).rejects.toMatchObject({ code: "busy" });
    resolve(json(issuePage()));
    await pending;
    time = new Date(now.getTime() + 120_000);
    await expect(source.listIssues({ scope })).rejects.toMatchObject({ code: "budget_exceeded" });
    expect(fetch).toHaveBeenCalledTimes(1);
    const failing = provider(
      vi
        .fn<typeof globalThis.fetch>()
        .mockRejectedValue(new Error("synthetic-access private content"))
    );
    await expect(failing.listIssues({ scope })).rejects.toMatchObject({
      message: "Linear work could not be read.",
      code: "invalid_response"
    });
    try {
      await failing.listIssues({ scope });
    } catch (error) {
      expect(error).not.toHaveProperty("cause");
    }
  });

  it("aborts a slow request and never leaks the network failure", async () => {
    vi.useFakeTimers();
    try {
      const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init!.signal!.addEventListener("abort", () => reject(new Error("private timeout")));
          })
      );
      const assertion = expect(provider(fetch).listIssues({ scope })).rejects.toMatchObject({
        code: "invalid_response",
        message: "Linear work could not be read."
      });
      await vi.advanceTimersByTimeAsync(10_000);
      await assertion;
      expect(fetch.mock.calls[0]![1]!.signal!.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("bounds the resources read in one session without returning a truncated final page", async () => {
    const nodes = Array.from({ length: 50 }, (_, index) => ({
      ...issue,
      id: `99999999-9999-4999-8999-${String(index).padStart(12, "0")}`
    }));
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation(async () => json(issuePage(nodes)));
    const source = provider(fetch);
    for (let page = 0; page < 150; page += 1) await source.listIssues({ scope });
    await expect(source.listIssues({ scope })).rejects.toMatchObject({ code: "budget_exceeded" });
    expect(fetch).toHaveBeenCalledTimes(150);
  });
});
