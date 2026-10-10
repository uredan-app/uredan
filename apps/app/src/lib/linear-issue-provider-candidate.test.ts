import { describe, expect, it, vi } from "vitest";

import {
  createLinearIssueProviderCandidate,
  linearIssueCandidateOperations,
  LinearIssueCandidateError
} from "./linear-issue-provider-candidate";

const workspaceId = "11111111-1111-4111-8111-111111111111";
const viewerId = "22222222-2222-4222-8222-222222222222";
const teamId = "33333333-3333-4333-8333-333333333333";
const issueId = "44444444-4444-4444-8444-444444444444";
const projectId = "55555555-5555-4555-8555-555555555555";
const stateId = "66666666-6666-4666-8666-666666666666";
const other = "77777777-7777-4777-8777-777777777777";
const now = new Date("2026-10-10T00:00:00Z");
const context = { workspaceId, viewerId, workspaceUrlKey: "synthetic" };
const exact = { issueId, teamId, projectId: null };
const create = {
  ...exact,
  title: "Synthetic reviewed issue",
  description:
    "Explicit reviewed export\n\n[Open in Uredan](https://app.uredan.com/planner?task=88888888-8888-4888-8888-888888888888)"
};
const organization = { id: workspaceId, urlKey: "synthetic" };
const viewer = { id: viewerId, organization };
const issue = {
  id: issueId,
  identifier: "SYN-1",
  url: "https://linear.app/synthetic/issue/SYN-1/synthetic",
  creator: { id: viewerId },
  team: { id: teamId, organization },
  project: null,
  state: { id: stateId, name: "Backlog", type: "backlog" }
};
const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(value), { status, headers });
const created = (resource: unknown = issue) => ({
  data: { issueCreate: { success: true, issue: resource } }
});
const read = (resource: unknown = issue, who: unknown = viewer) => ({
  data: { viewer: who, issue: resource }
});
function candidate(
  providerFetch: typeof globalThis.fetch,
  options: Partial<Parameters<typeof createLinearIssueProviderCandidate>[0]> = {}
) {
  return createLinearIssueProviderCandidate({
    accessToken: "synthetic-access-token",
    grantedScopes: ["read", "issues:create"],
    context,
    beforeRequest: async () => undefined,
    fetch: providerFetch,
    now: () => now,
    ...options
  });
}

describe("uninstalled Linear issue transport candidate", () => {
  it("sends only the five candidate fields through one fixed operation and preserves the reviewed export", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(created()));
    const provider = candidate(fetch);
    const result = await provider.createIssue(create);
    expect(fetch).toHaveBeenCalledOnce();
    const [endpoint, init] = fetch.mock.calls[0]!;
    expect(endpoint).toBe("https://api.linear.app/graphql");
    expect(init).toMatchObject({
      method: "POST",
      cache: "no-store",
      redirect: "error",
      headers: { authorization: "Bearer synthetic-access-token" }
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init!.body as string)).toEqual({
      query: linearIssueCandidateOperations.create,
      variables: {
        input: { id: issueId, title: create.title, description: create.description, teamId }
      }
    });
    expect(result).toEqual({
      acknowledgement: {
        issueId,
        workspaceId,
        teamId,
        projectId: null,
        issueIdentifier: "SYN-1",
        issueUrl: issue.url
      },
      state: issue.state,
      confirmedAt: now
    });
    expect(result).not.toHaveProperty("publicationAuthorized");
    expect(result).not.toHaveProperty("liveVerified");
    expect(linearIssueCandidateOperations.create).not.toMatch(
      /\b(?:issueUpdate|issueDelete|attachmentCreate|draft|assigneeId|stateId|priority|estimate|labelIds|templateId)\b/
    );
  });

  it("includes only the exact optional compatible-project identifier", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(json(created({ ...issue, project: { id: projectId } })));
    const result = await candidate(fetch).createIssue({ ...create, projectId });
    expect(JSON.parse(fetch.mock.calls[0]![1]!.body as string).variables.input.projectId).toBe(
      projectId
    );
    expect(result.acknowledgement.projectId).toBe(projectId);
  });

  it("queries only the reserved exact UUID and checks the current individual viewer", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(read()));
    const result = await candidate(fetch, { grantedScopes: ["read"] }).readExactIssue(exact);
    expect(JSON.parse(fetch.mock.calls[0]![1]!.body as string)).toEqual({
      query: linearIssueCandidateOperations.exact,
      variables: { id: issueId }
    });
    expect(linearIssueCandidateOperations.exact).not.toMatch(
      /\b(?:mutation|issues|search|title|description|attachments|comments)\b/
    );
    expect(result?.acknowledgement.issueId).toBe(issueId);
  });

  it("returns unresolved absence without a noncreation claim or a mutation", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(read(null)));
    const result = await candidate(fetch, { grantedScopes: ["read"] }).readExactIssue(exact);
    expect(result).toBeNull();
    expect(fetch).toHaveBeenCalledOnce();
    expect(JSON.parse(fetch.mock.calls[0]![1]!.body as string).query).toBe(
      linearIssueCandidateOperations.exact
    );
  });

  it("requires targeted create consent even when read-only exact resolution remains possible", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(read()));
    const provider = candidate(fetch, { grantedScopes: ["read"] });
    await expect(provider.createIssue(create)).rejects.toMatchObject({
      code: "permission_required"
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(await provider.readExactIssue(exact)).not.toBeNull();
  });

  it.each([["write"], ["read", "write"], ["read", "admin"], ["issues:create"], []])(
    "rejects a grant outside the accepted individual scope set: %j",
    (...scopes) => {
      const fetch = vi.fn<typeof globalThis.fetch>();
      expect(() => candidate(fetch, { grantedScopes: scopes as string[] })).toThrow(
        LinearIssueCandidateError
      );
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  it.each([
    { ...create, issueId: "44444444-4444-7444-8444-444444444444" },
    { ...create, issueId: "SYN-1" },
    { ...create, title: "  Unreviewed rewrite  " },
    { ...create, title: "" },
    { ...create, description: "x".repeat(200_000) },
    { ...create, assigneeId: other },
    { ...create, stateId },
    { ...create, priority: 1 },
    { ...create, labelIds: [other] },
    { ...create, parentId: other },
    { ...create, templateId: other }
  ])("rejects invalid or expanded creation input before any request (%#)", async (fields) => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    await expect(candidate(fetch).createIssue(fields)).rejects.toMatchObject({
      code: "invalid_input"
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    { ...issue, id: other },
    { ...issue, team: { ...issue.team, id: other } },
    { ...issue, team: { ...issue.team, organization: { ...organization, id: other } } },
    { ...issue, team: { ...issue.team, organization: { ...organization, urlKey: "foreign" } } },
    { ...issue, project: { id: projectId } },
    { ...issue, creator: { id: other } },
    { ...issue, creator: null },
    { ...issue, url: "https://linear.app/foreign/issue/SYN-1" },
    { ...issue, url: "https://linear.app/synthetic/issue/SYN-2" },
    { ...issue, url: "https://linear.app/synthetic/issue/SYN-1?token=private" },
    { ...issue, url: "https://linear.app/synthetic/project/SYN-1" },
    { ...issue, state: { ...issue.state, type: "unknown" } },
    { ...issue, state: { ...issue.state, name: "Invisible\u202e" } }
  ])(
    "never acknowledges a substituted or malformed issue after the sole attempted create (%#)",
    async (resource) => {
      const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(created(resource)));
      const provider = candidate(fetch);
      await expect(provider.createIssue(create)).rejects.toMatchObject({ code: "unknown_result" });
      await expect(provider.createIssue(create)).rejects.toMatchObject({
        code: "already_attempted"
      });
      expect(fetch).toHaveBeenCalledOnce();
    }
  );

  it.each([
    { data: { issueCreate: { success: false, issue } } },
    { data: { issueCreate: { success: true, issue: null } } },
    { data: null },
    { errors: [{ message: "Synthetic private title and token" }], ...created() },
    { data: { issueCreate: { success: true, issue, unreviewed: true } } },
    "Not GraphQL"
  ])("retains an unknown result for partial or malformed GraphQL success (%#)", async (value) => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(value));
    const provider = candidate(fetch);
    const error = await provider.createIssue(create).catch((error: unknown) => error);
    expect(error).toMatchObject({
      code: "unknown_result",
      message: "The Linear issue result could not be confirmed."
    });
    expect(error).not.toHaveProperty("cause");
    await expect(provider.createIssue(create)).rejects.toMatchObject({ code: "already_attempted" });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each([
    { id: other, organization },
    { id: viewerId, organization: { ...organization, id: other } },
    { id: viewerId, organization: { ...organization, urlKey: "foreign" } }
  ])("rejects exact lookup under another viewer/workspace context (%#)", async (who) => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(read(issue, who)));
    await expect(candidate(fetch).readExactIssue(exact)).rejects.toMatchObject({
      code: "unknown_result"
    });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("allows a later exact read after response loss while never sending create again", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockRejectedValueOnce(new Error("synthetic-access-token reviewed notes"))
      .mockResolvedValueOnce(json(read()));
    const provider = candidate(fetch);
    const error = await provider.createIssue(create).catch((error: unknown) => error);
    expect(error).toMatchObject({ code: "unknown_result" });
    expect(String(error)).not.toContain("synthetic-access-token");
    expect(error).not.toHaveProperty("cause");
    const recovered = await provider.readExactIssue(exact);
    expect(recovered?.acknowledgement.issueId).toBe(issueId);
    await expect(provider.createIssue(create)).rejects.toMatchObject({ code: "already_attempted" });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls.map(([, init]) => JSON.parse(init!.body as string).query)).toEqual([
      linearIssueCandidateOperations.create,
      linearIssueCandidateOperations.exact
    ]);
  });

  it("consumes create before asynchronous authority work and prevents concurrent I/O", async () => {
    let release!: () => void;
    const beforeRequest = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        })
    );
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(created()));
    const provider = candidate(fetch, { beforeRequest });
    const first = provider.createIssue(create);
    await expect(provider.createIssue(create)).rejects.toMatchObject({ code: "already_attempted" });
    await expect(provider.readExactIssue(exact)).rejects.toMatchObject({ code: "busy" });
    expect(fetch).not.toHaveBeenCalled();
    expect(beforeRequest).toHaveBeenCalledOnce();
    release();
    await expect(first).resolves.toMatchObject({ acknowledgement: { issueId } });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("rechecks authority without leaking errors or retrying a rejected create", async () => {
    const beforeRequest = vi.fn().mockRejectedValue(new Error("private token and owner data"));
    const fetch = vi.fn<typeof globalThis.fetch>();
    const provider = candidate(fetch, { beforeRequest });
    const error = await provider.createIssue(create).catch((error: unknown) => error);
    expect(error).toMatchObject({ code: "authority_changed" });
    expect(error).not.toHaveProperty("cause");
    expect(String(error)).not.toContain("private");
    await expect(provider.createIssue(create)).rejects.toMatchObject({ code: "already_attempted" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("snapshots exact input and connection context before awaiting authority", async () => {
    const fields = structuredClone(create);
    const binding = structuredClone(context);
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(created()));
    const provider = candidate(fetch, {
      context: binding,
      beforeRequest: async () => {
        fields.title = "Unreviewed replacement";
        fields.description = "Unreviewed private note";
        binding.viewerId = other;
        binding.workspaceId = other;
      }
    });
    await expect(provider.createIssue(fields)).resolves.toMatchObject({
      acknowledgement: { workspaceId }
    });
    const input = JSON.parse(fetch.mock.calls[0]![1]!.body as string).variables.input;
    expect(input.title).toBe(create.title);
    expect(input.description).toBe(create.description);
  });

  it.each([401, 403, 500, 302])(
    "does not retry an HTTP %i or infer noncreation from it",
    async (status) => {
      const fetch = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValue(json({ sensitive: create.description }, status));
      const provider = candidate(fetch);
      await expect(provider.createIssue(create)).rejects.toMatchObject({
        code: [401, 403].includes(status) ? "permission_required" : "unknown_result"
      });
      await expect(provider.createIssue(create)).rejects.toMatchObject({
        code: "already_attempted"
      });
      expect(fetch).toHaveBeenCalledOnce();
    }
  );

  it.each([
    () => new Response("{}", { headers: { "content-length": "16385" } }),
    () => new Response("{}", { headers: { "content-length": "invalid" } }),
    () => new Response("ž".repeat(10_000))
  ])("bounds declared and streamed bytes before trusting a result (%#)", async (response) => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(response());
    await expect(candidate(fetch).createIssue(create)).rejects.toMatchObject({
      code: "budget_exceeded"
    });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each([
    () => new Response(null),
    () => new Response(new Uint8Array([0xff])),
    () => new Response("{ malformed")
  ])("sanitizes missing, invalid UTF-8 and malformed JSON bodies (%#)", async (response) => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(response());
    await expect(candidate(fetch).createIssue(create)).rejects.toMatchObject({
      code: "unknown_result"
    });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("persists a bounded rate hint without automatically retrying after the delay", async () => {
    let clock = now;
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(json({}, 429, { "retry-after": "999999999" }));
    const provider = candidate(fetch, { now: () => clock });
    await expect(provider.createIssue(create)).rejects.toMatchObject({ code: "rate_limited" });
    expect(provider.getRetryAt()).toEqual(new Date(now.getTime() + 900_000));
    const exposed = provider.getRetryAt()!;
    exposed.setTime(0);
    await expect(provider.readExactIssue(exact)).rejects.toMatchObject({ code: "rate_limited" });
    clock = new Date(now.getTime() + 900_001);
    await expect(provider.createIssue(create)).rejects.toMatchObject({ code: "already_attempted" });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("honors GraphQL rate errors even alongside a complete-looking acknowledgement", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      json({
        ...created(),
        errors: [{ extensions: { code: "RATELIMITED" }, message: create.description }]
      })
    );
    const provider = candidate(fetch);
    await expect(provider.createIssue(create)).rejects.toMatchObject({ code: "rate_limited" });
    expect(provider.getRetryAt()).toEqual(new Date(now.getTime() + 60_000));
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("limits the session to two requests and checks expiry again after authority returns", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => json(read()));
    const provider = candidate(fetch);
    await provider.readExactIssue(exact);
    await provider.readExactIssue(exact);
    await expect(provider.readExactIssue(exact)).rejects.toMatchObject({ code: "budget_exceeded" });
    expect(fetch).toHaveBeenCalledTimes(2);
    let clock = now;
    const expired = candidate(fetch, {
      now: () => clock,
      beforeRequest: async () => {
        clock = new Date(now.getTime() + 120_000);
      }
    });
    await expect(expired.createIssue(create)).rejects.toMatchObject({ code: "budget_exceeded" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each(["fetch", "body"])(
    "bounds an unresponsive %s and retains the sole-attempt fence",
    async (stage) => {
      vi.useFakeTimers();
      try {
        const fetch = vi
          .fn<typeof globalThis.fetch>()
          .mockImplementation(() =>
            stage === "fetch"
              ? new Promise<Response>(() => undefined)
              : Promise.resolve(new Response(new ReadableStream({ start() {} })))
          );
        const provider = candidate(fetch);
        const result = provider.createIssue(create).catch((error: unknown) => error);
        await vi.advanceTimersByTimeAsync(10_001);
        expect(await result).toMatchObject({ code: "unknown_result" });
        expect(fetch.mock.calls[0]![1]!.signal?.aborted).toBe(true);
        await expect(provider.createIssue(create)).rejects.toMatchObject({
          code: "already_attempted"
        });
        expect(fetch).toHaveBeenCalledOnce();
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it("discards and closes a late response after an ignored transport abort", async () => {
    vi.useFakeTimers();
    try {
      let release!: (response: Response) => void;
      const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(
        () =>
          new Promise<Response>((resolve) => {
            release = resolve;
          })
      );
      const cancel = vi.fn();
      const provider = candidate(fetch);
      const result = provider.createIssue(create).catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(10_001);
      expect(await result).toMatchObject({ code: "unknown_result" });
      release(new Response(new ReadableStream({ cancel })));
      await Promise.resolve();
      expect(cancel).toHaveBeenCalledOnce();
      await expect(provider.createIssue(create)).rejects.toMatchObject({
        code: "already_attempted"
      });
      expect(fetch).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});
