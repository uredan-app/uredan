// @vitest-environment happy-dom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  linearPreparedReview,
  linearReviewAccounts,
  linearReviewCatalog,
  linearReviewScope,
  reviewIds as f
} from "../../test-fixtures/linear-issue-review";
import { LinearTaskIssueAction } from "./linear-task-issue-action";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const props: ComponentProps<typeof LinearTaskIssueAction> = {
  taskId: f.task,
  taskVersion: 1,
  ownerId: f.viewer,
  suggestedTitle: "Existing synthetic task",
  taskNotes: "Private task notes",
  mode: "live",
  online: true,
  readOnly: false,
  trashed: false,
  hasLinearSource: false
};
let container: HTMLDivElement;
let root: Root;
let fetcher: ReturnType<typeof vi.fn<typeof fetch>>;
let accounts: ReturnType<typeof linearReviewAccounts>;
let scope: ReturnType<typeof linearReviewScope>;
let catalog: ReturnType<typeof linearReviewCatalog>;
function button(name: string) {
  const match = [...container.querySelectorAll("button")].find(
    (item) => item.textContent?.trim() === name
  );
  if (!match) throw new Error(`Missing ${name}`);
  return match;
}
function field(name: string): HTMLInputElement | HTMLTextAreaElement {
  const label = [...container.querySelectorAll("label")].find(
    (item) => item.textContent?.trim() === name
  );
  const input = label?.htmlFor ? document.getElementById(label.htmlFor) : null;
  if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement))
    throw new Error(`Missing ${name}`);
  return input;
}
async function render(changes: Partial<typeof props> = {}) {
  await act(async () => root.render(<LinearTaskIssueAction {...props} {...changes} />));
}
async function click(name: string) {
  await act(async () => button(name).click());
}
async function edit(name: string, value: string) {
  await act(async () => {
    const input = field(name);
    const prototype =
      input instanceof HTMLInputElement
        ? HTMLInputElement.prototype
        : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function choose(label: string, value: string) {
  const trigger = [...container.querySelectorAll<HTMLButtonElement>('[role="combobox"]')].find(
    (item) =>
      document.getElementById(item.getAttribute("aria-labelledby")?.split(" ")[0] ?? "")
        ?.textContent === label
  );
  if (!trigger) throw new Error(`Missing choice ${label}`);
  await act(async () => trigger.click());
  const option = [...document.body.querySelectorAll('[role="option"]')].find(
    (item) => item.textContent === value
  );
  if (!option) throw new Error(`Missing option ${value}`);
  await act(async () => {
    option.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    option.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    option.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}
function deferred() {
  let resolve!: (value: Response) => void;
  return {
    promise: new Promise<Response>((done) => {
      resolve = done;
    }),
    resolve: (value: Response) => resolve(value)
  };
}
const posts = () => fetcher.mock.calls.filter(([, init]) => init?.method === "POST");
beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  accounts = linearReviewAccounts();
  scope = linearReviewScope();
  catalog = linearReviewCatalog();
  fetcher = vi.fn<typeof fetch>(async (url, init) => {
    const path = String(url);
    if (path.endsWith("/accounts")) return Response.json(accounts);
    if (path.endsWith("/scope")) return Response.json(scope);
    if (path.includes("/catalog")) return Response.json(catalog);
    if (path.endsWith("/external-issue-review"))
      return Response.json(linearPreparedReview(JSON.parse(String(init?.body))));
    throw new Error(`Unexpected ${path}`);
  });
  vi.stubGlobal("fetch", fetcher);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.body.querySelectorAll("[data-base-ui-portal]").forEach((portal) => portal.remove());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("inline Linear issue preparation", () => {
  it("returns focus to task details when a changed source removes the initiating action", async () => {
    const fallback = document.createElement("button");
    document.body.append(fallback);
    const fallbackFocusRef = { current: fallback };
    try {
      await render({ fallbackFocusRef });
      await click("Prepare Linear issue");
      await render({ fallbackFocusRef, hasLinearSource: true });
      await click("Cancel");
      expect(container.textContent).toBe("");
      expect(document.activeElement).toBe(fallback);
      expect(posts()).toEqual([]);
    } finally {
      fallback.remove();
    }
  });
  it("expires a prepared review without losing edited content or preparing again", async () => {
    await render();
    await click("Prepare Linear issue");
    await edit("Issue description", "Preserve this reviewed text");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    await click("Review issue");
    expect(container.textContent).toContain("Complete issue export");
    await act(async () => vi.advanceTimersByTime(600_000));
    expect(container.textContent).not.toContain("Complete issue export");
    expect(container.textContent).toContain("This review changed or expired");
    expect(field("Issue description").value).toBe("Preserve this reviewed text");
    expect(posts()).toHaveLength(1);
  });
  it("preserves the current export when all private notes exceed the description limit", async () => {
    await render({ taskNotes: "x".repeat(4_001) });
    await click("Prepare Linear issue");
    await edit("Issue description", "Keep this selected context");
    await click("Include task notes");
    expect(field("Issue description").value).toBe("Keep this selected context");
    expect(container.textContent).toContain("Select and paste only the notes you want to export");
    expect(posts()).toEqual([]);
  });
  it.each([
    { mode: "mock" as const },
    { ownerId: null },
    { online: false },
    { trashed: true },
    { hasLinearSource: true },
    { hasLinearSource: null }
  ])("does not fetch or insert a step for ineligible context (%#)", async (changes) => {
    await render(changes);
    expect(fetcher).not.toHaveBeenCalled();
    expect(container.textContent).toBe("");
  });
  it("respects independent creation rollout before rendering the secondary action", async () => {
    accounts.issueCreateAvailable = false;
    await render();
    expect(container.textContent).toBe("");
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it("prepares an exact export with notes included only by explicit action and never publishes", async () => {
    await render();
    await click("Prepare Linear issue");
    expect(field("Issue title").value).toBe(props.suggestedTitle);
    expect(field("Issue description").value).toBe("");
    expect(posts()).toEqual([]);
    await edit("Issue title", "Reviewed title");
    await edit("Issue description", "Selected context");
    await click("Include task notes");
    expect(field("Issue description").value).toBe("Selected context\n\nPrivate task notes");
    await render({ taskNotes: "Later private notes" });
    expect(field("Issue description").value).not.toContain("Later private notes");
    await click("Review issue");
    expect(posts()).toHaveLength(1);
    expect(JSON.parse(String(posts()[0]![1]?.body))).toEqual({
      provider: "linear",
      taskId: f.task,
      taskVersion: 1,
      connectionId: f.account,
      teamId: f.team,
      projectId: null,
      fields: { title: "Reviewed title", description: "Selected context\n\nPrivate task notes" }
    });
    expect(container.textContent).toContain("Complete issue export");
    expect(container.textContent).toContain("Backlog (not yet verified)");
    expect(container.textContent).toContain(
      `[Open in Uredan](https://app.uredan.example/planner?task=${f.task})`
    );
    expect(button("Create Linear issue").disabled).toBe(true);
    await click("Create Linear issue");
    expect(posts()).toHaveLength(1);
  });
  it("requires a permitted project when selected scope excludes unprojected issues", async () => {
    scope.selectedScope.teams[0]!.includeUnprojected = false;
    scope.selectedScope.teams[0]!.projectIds = [f.project];
    await render();
    await click("Prepare Linear issue");
    expect(button("Review issue").disabled).toBe(true);
    await choose("Project", "Planner improvements");
    expect(button("Review issue").disabled).toBe(false);
    await click("Review issue");
    expect(JSON.parse(String(posts()[0]![1]?.body)).projectId).toBe(f.project);
  });
  it("asks for an explicit account when multiple independent accounts are connected", async () => {
    accounts.accounts.push({
      ...accounts.accounts[0]!,
      id: f.workflowState,
      label: "Second account"
    });
    await render();
    await click("Prepare Linear issue");
    expect(fetcher).toHaveBeenCalledOnce();
    expect(button("Review issue").disabled).toBe(true);
    await choose("Account", "Synthetic account · Synthetic workspace");
    expect(fetcher.mock.calls.map(([url]) => String(url))).toContain(
      `/api/integrations/linear/accounts/${f.account}/scope`
    );
    expect(button("Review issue").disabled).toBe(false);
  });
  it("does not accept a changed catalog revision and preserves edited fields", async () => {
    catalog.grantRevision = 2;
    await render();
    await click("Prepare Linear issue");
    expect(container.textContent).toContain("This account changed");
    await edit("Issue description", "Keep this text");
    expect(button("Review issue").disabled).toBe(true);
    expect(posts()).toEqual([]);
    catalog.grantRevision = 1;
    await click("Reload account access");
    expect(field("Issue description").value).toBe("Keep this text");
    expect(button("Review issue").disabled).toBe(false);
  });
  it("retains a selected permitted project across a bounded search and declares truncated results", async () => {
    await render();
    await click("Prepare Linear issue");
    await choose("Project (optional)", "Planner improvements");
    catalog.projects = Array.from({ length: 100 }, (_, index) => ({
      id: `c1000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      name: `Search project ${index}`,
      teamIds: [f.team]
    }));
    await edit("Find a project", "Search");
    await click("Search projects");
    expect(container.textContent).toContain("Planner improvements");
    expect(container.textContent).toContain("More projects are available");
    await click("Review issue");
    expect(JSON.parse(String(posts()[0]![1]?.body)).projectId).toBe(f.project);
  });
  it("discards a pending preparation when a reviewed field is edited", async () => {
    await render();
    await click("Prepare Linear issue");
    const pending = deferred();
    fetcher.mockReturnValueOnce(pending.promise);
    await click("Review issue");
    const request = JSON.parse(String(posts()[0]![1]?.body));
    await edit("Issue title", "Later title");
    expect(posts()[0]![1]?.signal?.aborted).toBe(true);
    await act(async () => pending.resolve(Response.json(linearPreparedReview(request))));
    expect(container.textContent).not.toContain("Complete issue export");
    expect(field("Issue title").value).toBe("Later title");
  });
  it.each([
    { taskVersion: 2 },
    { online: false },
    { readOnly: true },
    { trashed: true },
    { hasLinearSource: true },
    { hasLinearSource: null }
  ])("invalidates a review immediately after task or authority changes (%#)", async (changes) => {
    await render();
    await click("Prepare Linear issue");
    await edit("Issue description", "Keep reviewed text");
    await click("Review issue");
    expect(container.textContent).toContain("Complete issue export");
    await render(changes);
    expect(container.textContent).not.toContain("Complete issue export");
    expect(field("Issue description").value).toBe("Keep reviewed text");
    if (!changes.taskVersion) expect(button("Review issue").disabled).toBe(true);
  });
  it("returns focus and forgets local review on cancel without cancelling the task", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    await render();
    await click("Prepare Linear issue");
    await edit("Issue description", "Cancel this local text");
    await click("Cancel");
    await act(async () => frames.splice(0).forEach((frame) => frame(0)));
    expect(document.activeElement).toBe(button("Prepare Linear issue"));
    expect(posts()).toEqual([]);
    await click("Prepare Linear issue");
    expect(field("Issue description").value).toBe("");
  });
  it("does not start provider reads after cancelling a pending access reload", async () => {
    await render();
    await click("Prepare Linear issue");
    const pending = deferred();
    fetcher.mockReturnValueOnce(pending.promise);
    await click("Reload account access");
    const request = fetcher.mock.calls.at(-1)!;
    await click("Cancel");
    expect(request[1]?.signal?.aborted).toBe(true);
    const count = fetcher.mock.calls.length;
    await act(async () => pending.resolve(Response.json(accounts)));
    expect(fetcher).toHaveBeenCalledTimes(count);
    expect(container.textContent).not.toContain("Review Linear issue");
  });
  it("keeps edits after a task conflict and never exposes the raw provider error", async () => {
    await render();
    await click("Prepare Linear issue");
    await edit("Issue description", "Keep exact draft");
    fetcher.mockResolvedValueOnce(
      Response.json({ error: "private provider token" }, { status: 409 })
    );
    await click("Review issue");
    expect(container.textContent).toContain("This task or destination changed");
    expect(container.textContent).not.toContain("private provider");
    expect(field("Issue description").value).toBe("Keep exact draft");
    expect(posts()).toHaveLength(1);
    await click("Reload account access");
    await click("Review issue");
    expect(container.textContent).toContain("Complete issue export");
  });
  it("keeps edits through incremental consent and refreshes permission on return", async () => {
    let submitted: HTMLFormElement | null = null;
    vi.spyOn(HTMLFormElement.prototype, "requestSubmit").mockImplementation(function (
      this: HTMLFormElement
    ) {
      submitted = this;
    });
    await render();
    await click("Prepare Linear issue");
    await edit("Issue description", "Preserved through consent");
    await click("Review issue");
    await click("Enable issue creation");
    expect((submitted as unknown as HTMLFormElement).getAttribute("action")).toBe(
      `/api/integrations/linear/accounts/${f.account}/issue-permission`
    );
    expect(container.textContent).not.toContain("Complete issue export");
    expect(field("Issue description").value).toBe("Preserved through consent");
    accounts.accounts[0]!.issueCreateGranted = true;
    const before = fetcher.mock.calls.length;
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(fetcher.mock.calls.length).toBe(before + 3);
    expect(container.textContent).not.toContain("Enable issue creation");
    expect(field("Issue description").value).toBe("Preserved through consent");
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(fetcher.mock.calls.length).toBe(before + 3);
    expect(posts()).toHaveLength(1);
  });
  it("cannot restore a previous owner's review after switching owners", async () => {
    await render();
    await click("Prepare Linear issue");
    const pending = deferred();
    fetcher.mockReturnValueOnce(pending.promise);
    await click("Review issue");
    const request = JSON.parse(String(posts()[0]![1]?.body));
    await render({ ownerId: f.workflowState });
    expect(posts()[0]![1]?.signal?.aborted).toBe(true);
    await act(async () => pending.resolve(Response.json(linearPreparedReview(request))));
    expect(container.textContent).not.toContain("Complete issue export");
    expect(container.textContent).not.toContain("Review Linear issue");
  });
});
