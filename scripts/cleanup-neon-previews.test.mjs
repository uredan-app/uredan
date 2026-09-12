import { describe, expect, it } from "vitest";
import {
  cleanupPreviews,
  createApi,
  listGitHub,
  listNeonBranches,
  planCleanup,
  PREVIEW_PARENT,
  PREVIEW_PROJECT,
  REPOSITORY
} from "./cleanup-neon-previews.mjs";

const parent = {
  id: PREVIEW_PARENT,
  name: "main",
  parent_id: null,
  default: true,
  protected: false
};
const preview = {
  id: "br-stale-preview",
  name: "preview/feat/finished",
  parent_id: PREVIEW_PARENT,
  default: false,
  protected: false
};
const closed = {
  number: 10,
  state: "closed",
  closed_at: "2026-09-01T12:00:00Z",
  head: { ref: "feat/finished", repo: { full_name: REPOSITORY } },
  base: { ref: "main", repo: { full_name: REPOSITORY } }
};
const inventory = () => ({
  branches: [parent, preview],
  pullRequests: [closed],
  gitBranches: [{ name: "main" }]
});
const selected = (data) => planCleanup(data).filter((branch) => branch.remove);

describe("Neon preview cleanup safety", () => {
  it("selects only a direct preview child with a closed PR and deleted Git ref", () => {
    expect(selected(inventory()).map((branch) => branch.id)).toEqual([preview.id]);
  });

  it.each([
    ["protected branch", { protected: true }],
    ["default branch", { default: true }],
    ["unmanaged name", { name: "recovery-drill" }],
    ["root branch", { parent_id: null }],
    ["different parent", { parent_id: "br-other-parent" }],
    ["main preview", { name: "preview/main" }]
  ])("preserves %s", (_description, change) => {
    const data = inventory();
    data.branches[1] = { ...preview, ...change };
    expect(selected(data)).toEqual([]);
  });

  it("preserves a branch with a child even when that child could also be obsolete", () => {
    const data = inventory();
    data.branches.push({
      ...preview,
      id: "br-child",
      name: "preview/child",
      parent_id: preview.id
    });
    expect(selected(data)).toEqual([]);
  });

  it("preserves a retained or reused Git ref", () => {
    const data = inventory();
    data.gitBranches.push({ name: closed.head.ref });
    expect(selected(data)).toEqual([]);
  });

  it.each(["head", "base"])("preserves a ref used as an open PR %s", (side) => {
    const data = inventory();
    data.pullRequests.push({
      ...closed,
      number: 11,
      state: "open",
      [side]: { ref: closed.head.ref, repo: { full_name: REPOSITORY } }
    });
    expect(selected(data)).toEqual([]);
  });

  it("does not infer closure from a deleted ref or a same-named fork PR", () => {
    const data = inventory();
    data.pullRequests = [
      { ...closed, head: { ...closed.head, repo: { full_name: "someone/uredan" } } }
    ];
    expect(selected(data)).toEqual([]);
    data.pullRequests = [];
    expect(selected(data)).toEqual([]);
  });

  it("fails closed for incomplete inventories and a mismatched default parent", () => {
    expect(() => selected({ ...inventory(), pullRequests: null })).toThrow();
    expect(() => selected({ ...inventory(), gitBranches: [{}] })).toThrow();
    expect(() => selected({ ...inventory(), branches: [preview] })).toThrow();
    expect(() =>
      selected({ ...inventory(), branches: [parent, { ...preview, protected: undefined }] })
    ).toThrow();
    expect(() =>
      selected({ ...inventory(), pullRequests: [{ ...closed, closed_at: null }] })
    ).toThrow();
  });
});

describe("cleanup API and reconciliation", () => {
  it("reads every Neon cursor page and rejects repeating cursors", async () => {
    const routes = [];
    const api = async (_service, route) => {
      routes.push(route);
      return routes.length === 1
        ? { branches: [parent], pagination: { next: "next/+" } }
        : { branches: [preview] };
    };
    expect(await listNeonBranches(api)).toEqual([parent, preview]);
    expect(routes[1]).toContain("cursor=next%2F%2B");
    await expect(
      listNeonBranches(async () => ({ branches: [], pagination: { next: "same" } }))
    ).rejects.toThrow("cursor");
  });

  it("reads beyond the first 100 GitHub records", async () => {
    const routes = [];
    const api = async (_service, route) => {
      routes.push(route);
      return routes.length === 1
        ? Array.from({ length: 100 }, () => closed)
        : [{ ...closed, state: "open" }];
    };
    const rows = await listGitHub(api, "pulls", "&state=all");
    expect(rows).toHaveLength(101);
    expect(routes[1]).toContain("page=2&state=all");
  });

  function mockApi({
    reopened = false,
    reusedRef = false,
    protectedLater = false,
    childLater = false,
    gitFailure = false
  } = {}) {
    const calls = [];
    let branchReads = 0;
    let deleted = false;
    const api = async (service, route, options = {}) => {
      calls.push({ service, route, ...options });
      if (service === "neon") {
        expect(route).toMatch(new RegExp(`^/projects/${PREVIEW_PROJECT}/branches`));
        if (options.method === "DELETE") {
          deleted = true;
          return {};
        }
        branchReads += 1;
        const current = { ...preview, protected: protectedLater && branchReads > 1 };
        return {
          branches: deleted
            ? [parent]
            : [
                parent,
                current,
                ...(childLater && branchReads > 1
                  ? [{ ...preview, id: "br-new-child", parent_id: preview.id }]
                  : [])
              ]
        };
      }
      if (route.includes("/git/ref/")) {
        if (gitFailure) throw new Error("GitHub unavailable");
        return reusedRef ? { ref: "refs/heads/feat/finished" } : null;
      }
      if (route.includes("/branches?")) return [{ name: "main" }];
      if (route.includes("state=open")) return reopened ? [{ ...closed, state: "open" }] : [];
      return [closed];
    };
    return { api, calls };
  }

  it("defaults to a dry run with no DELETE calls", async () => {
    const { api, calls } = mockApi();
    expect(await cleanupPreviews({ api, log: () => {} })).toMatchObject({
      candidates: 1,
      deleted: 0,
      remaining: 2
    });
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
  });

  it("deletes a proven obsolete preview and verifies the remaining inventory", async () => {
    const { api, calls } = mockApi();
    expect(await cleanupPreviews({ api, apply: true, log: () => {} })).toMatchObject({
      deleted: 1,
      remaining: 1
    });
    expect(calls.filter((call) => call.method === "DELETE")).toEqual([
      {
        service: "neon",
        route: `/projects/${PREVIEW_PROJECT}/branches/${preview.id}`,
        method: "DELETE",
        allowMissing: true
      }
    ]);
  });

  it.each(["reopened", "reusedRef", "protectedLater", "childLater"])(
    "cancels deletion when %s changes after planning",
    async (reason) => {
      const { api, calls } = mockApi({ [reason]: true });
      expect(await cleanupPreviews({ api, apply: true, log: () => {} })).toMatchObject({
        deleted: 0,
        skipped: 1
      });
      expect(calls.some((call) => call.method === "DELETE")).toBe(false);
    }
  );

  it("aborts on revalidation failures instead of treating them as missing refs", async () => {
    const { api, calls } = mockApi({ gitFailure: true });
    await expect(cleanupPreviews({ api, apply: true, log: () => {} })).rejects.toThrow();
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
  });

  it("redacts upstream errors, refuses redirects, and only tolerates explicit 404s", async () => {
    const api = createApi({
      githubToken: "github-secret",
      neonToken: "neon-secret",
      request: async (_url, options) => {
        expect(options.redirect).toBe("error");
        return { ok: false, status: 403, json: async () => ({ error: "sensitive response" }) };
      }
    });
    await expect(api("github", "/example", { allowMissing: true })).rejects.toThrow("HTTP 403");
    const missing = createApi({
      githubToken: "test",
      neonToken: "test",
      request: async () => ({ ok: false, status: 404 })
    });
    expect(await missing("neon", "/example", { allowMissing: true })).toBeNull();
    await expect(missing("neon", "/example")).rejects.toThrow("HTTP 404");
  });
});
