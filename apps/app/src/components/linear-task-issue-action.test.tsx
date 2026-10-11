// @vitest-environment happy-dom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  linearPreparedReviewV2 as linearPreparedReview,
  linearReviewAccounts,
  linearReviewCatalog,
  linearReviewScope,
  reviewIds as f
} from "../../test-fixtures/linear-issue-review";
import { LinearTaskIssueAction } from "./linear-task-issue-action";
import {
  linearIssueReservation,
  linearIssueReservationKey,
  type LinearIssueOperation
} from "@/lib/linear-issue-publication-client";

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
let storedResult: LinearIssueOperation | null;
let recoveryResult: LinearIssueOperation | null;
let resultError: boolean;
let publicationResponse: (input: {
  operationId: string;
  [key: string]: unknown;
}) => Promise<Response> | Response;
const uncertain = (): LinearIssueOperation => ({
  provider: "linear",
  taskId: f.task,
  operationId: f.project,
  status: "checking_creation",
  issue: null,
  linkedSourceId: null,
  recordedAt: "2026-10-10T00:00:00.000Z"
});
const acknowledged = (): LinearIssueOperation => ({
  ...uncertain(),
  status: "link_pending",
  issue: {
    issueId: f.project,
    workspaceId: f.workspace,
    teamId: f.team,
    projectId: null,
    issueIdentifier: "SYN-23",
    issueUrl: "https://linear.app/synthetic/issue/SYN-23/reviewed"
  }
});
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
  sessionStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  accounts = linearReviewAccounts();
  scope = linearReviewScope();
  catalog = linearReviewCatalog();
  storedResult = null;
  recoveryResult = null;
  resultError = false;
  publicationResponse = () => {
    throw new Error("Unexpected publication");
  };
  fetcher = vi.fn<typeof fetch>(async (url, init) => {
    const path = String(url);
    if (path.endsWith("/external-issues-v2"))
      return publicationResponse(JSON.parse(String(init?.body)));
    if (path.endsWith("/external-issues/pending"))
      return resultError
        ? Response.json({}, { status: 503 })
        : Response.json({ provider: "linear", taskId: f.task, operation: storedResult });
    if (/\/external-issues\/operations\/[^/]+\/recover$/.test(path)) {
      if (resultError) return Response.json({}, { status: 503 });
      storedResult = recoveryResult ?? storedResult;
      return Response.json(storedResult);
    }
    if (/\/external-issues\/operations\/[^/]+$/.test(path))
      return resultError
        ? Response.json({}, { status: 503 })
        : recoveryResult
          ? Response.json(recoveryResult)
          : Response.json({ code: "not_found", error: "Not found" }, { status: 404 });
    if (path.endsWith("/accounts")) return Response.json(accounts);
    if (path.endsWith("/scope")) return Response.json(scope);
    if (path.includes("/catalog")) return Response.json(catalog);
    if (path.endsWith("/external-issue-review-v2"))
      return Response.json({
        ...linearPreparedReview(JSON.parse(String(init?.body))),
        creationPermission: accounts.accounts[0]?.issueCreateGranted ? "granted" : "required"
      });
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
  async function readyToPublish() {
    accounts.accounts[0]!.issueCreateGranted = true;
    await render();
    await click("Prepare Linear issue");
    await edit("Issue title", "Exact reviewed title");
    await edit("Issue description", "Explicit exported context");
    await click("Review issue");
    expect(button("Create Linear issue").disabled).toBe(false);
  }
  const publications = () => posts().filter(([url]) => String(url).endsWith("/external-issues-v2"));
  const resultFor = (
    operationId: string,
    status: LinearIssueOperation["status"] = "checking_creation"
  ): LinearIssueOperation => ({ ...uncertain(), operationId, status });

  it("retains the exact UUID before a single confirmation, freezes fields, and closes without aborting", async () => {
    const response = deferred();
    let operationId = "";
    publicationResponse = (input) => {
      operationId = input.operationId;
      expect(linearIssueReservation.read(f.viewer, f.task)).toBe(operationId);
      return response.promise;
    };
    await readyToPublish();
    const create = button("Create Linear issue");
    await act(async () => {
      create.click();
      create.click();
    });
    expect(publications()).toHaveLength(1);
    const input = JSON.parse(String(publications()[0]![1]?.body));
    expect(input).toMatchObject({
      taskId: f.task,
      taskVersion: 1,
      connectionId: f.account,
      teamId: f.team,
      projectId: null,
      fields: { title: "Exact reviewed title", description: "Explicit exported context" },
      confirmation: { effect: "creates_visible_issue_may_notify" }
    });
    expect(input.fields.description).not.toContain(props.taskNotes);
    expect(field("Issue title").disabled).toBe(true);
    expect(field("Issue description").disabled).toBe(true);
    expect(container.textContent).not.toContain("cancelling this review creates no issue");
    await click("Close review");
    expect(button("Prepare Linear issue").disabled).toBe(true);
    expect(linearIssueReservation.read(f.viewer, f.task)).toBe(operationId);
    const signal = publications()[0]![1]?.signal;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);
    await act(async () => response.resolve(Response.json(resultFor(operationId))));
    expect(container.textContent).toContain("Checking creation");
    expect(publications()).toHaveLength(1);
  });

  it("keeps an uncertain UUID across task-details remount and null/404 status responses", async () => {
    let operationId = "";
    publicationResponse = (input) => {
      operationId = input.operationId;
      throw new Error("Lost response");
    };
    await readyToPublish();
    await click("Create Linear issue");
    expect(container.textContent).toContain("could not be confirmed");
    await act(async () => root.render(null));
    await render({ trashed: true });
    expect(container.textContent).toContain("Checking creation");
    expect(container.textContent).toContain("previous result is preserved");
    expect(linearIssueReservation.read(f.viewer, f.task)).toBe(operationId);
    expect(publications()).toHaveLength(1);
    await render({ online: false });
    expect(container.textContent).toContain("Offline · retained result");
    expect(linearIssueReservation.read(f.viewer, f.task)).toBe(operationId);
  });
  it("attaches the exact acknowledged result once and preserves focus on background success", async () => {
    const response = deferred();
    let operationId = "";
    publicationResponse = (input) => {
      operationId = input.operationId;
      return response.promise;
    };
    const onLinked = vi.fn();
    await readyToPublish();
    await render({ onLinked });
    await click("Create Linear issue");
    const otherControl = document.createElement("button");
    document.body.append(otherControl);
    otherControl.focus();
    await act(async () =>
      response.resolve(
        Response.json({
          ...acknowledged(),
          operationId,
          status: "linked",
          linkedSourceId: f.project
        })
      )
    );
    expect(onLinked).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(otherControl);
    expect(container.textContent).toContain("Issue linked");
    expect(container.querySelector("[data-linear-issue-review]")).toBeNull();
    expect(linearIssueReservation.read(f.viewer, f.task)).toBeNull();
    expect(publications()).toHaveLength(1);
    otherControl.remove();
  });

  it("releases only a correlated canonical no-send response and preserves edits for a fresh review", async () => {
    publicationResponse = (input) =>
      Response.json(
        {
          error: "Changed",
          code: "task_conflict",
          publicationRequest: {
            version: 2,
            taskId: f.task,
            operationId: input.operationId,
            disposition: "not_dispatched"
          }
        },
        { status: 409 }
      );
    await readyToPublish();
    await click("Create Linear issue");
    expect(linearIssueReservation.read(f.viewer, f.task)).toBeNull();
    expect(field("Issue description").value).toBe("Explicit exported context");
    expect(container.textContent).toContain("request was not sent");
    expect(button("Create Linear issue").disabled).toBe(true);
    const original = JSON.parse(String(publications()[0]![1]?.body)).operationId;
    publicationResponse = (input) => Response.json(resultFor(input.operationId, "not_created"));
    await click("Review issue");
    await click("Create Linear issue");
    expect(publications()).toHaveLength(2);
    expect(JSON.parse(String(publications()[1]![1]?.body)).operationId).not.toBe(original);
    expect(linearIssueReservation.read(f.viewer, f.task)).toBeNull();
  });

  it.each(["unmarked denial", "wrong operation", "server failure", "partial result"])(
    "retains the hold after %s rather than offering duplicate confirmation",
    async (kind) => {
      publicationResponse = (input) => {
        if (kind === "partial result")
          return Response.json({ ...resultFor(input.operationId), issue: {} });
        const proof = {
          version: 2,
          taskId: f.task,
          operationId: kind === "wrong operation" ? f.project : input.operationId,
          disposition: "not_dispatched"
        };
        return Response.json(
          {
            error: "Private raw provider error",
            code: "task_conflict",
            ...(kind === "unmarked denial" ? {} : { publicationRequest: proof })
          },
          { status: kind === "server failure" ? 503 : 409 }
        );
      };
      await readyToPublish();
      await click("Create Linear issue");
      expect(container.textContent).toContain("Checking creation");
      expect(container.textContent).not.toContain("Private raw provider error");
      expect(linearIssueReservation.read(f.viewer, f.task)).not.toBeNull();
      expect(button("Create Linear issue").disabled).toBe(true);
      expect(publications()).toHaveLength(1);
    }
  );
  it("adopts another tab's durable winner after its own canonical pre-send rejection", async () => {
    publicationResponse = (input) => {
      storedResult = uncertain();
      return Response.json(
        {
          error: "Changed",
          code: "task_conflict",
          publicationRequest: {
            version: 2,
            taskId: f.task,
            operationId: input.operationId,
            disposition: "not_dispatched"
          }
        },
        { status: 409 }
      );
    };
    await readyToPublish();
    await click("Create Linear issue");
    expect(container.textContent).toContain("Checking creation");
    expect(linearIssueReservation.read(f.viewer, f.task)).toBe(f.project);
    expect(button("Create Linear issue").disabled).toBe(true);
    expect(publications()).toHaveLength(1);
  });

  it("refuses to send when its recovery identity cannot be retained", async () => {
    await readyToPublish();
    vi.spyOn(linearIssueReservation, "retain").mockImplementation(() => {
      throw new Error("Storage unavailable");
    });
    await click("Create Linear issue");
    expect(publications()).toEqual([]);
    expect(container.textContent).toContain("No request was sent");
    expect(field("Issue description").value).toBe("Explicit exported context");
  });

  it("does not replace a known UUID with another pending operation", async () => {
    publicationResponse = (input) => {
      recoveryResult = resultFor(input.operationId);
      throw new Error("Lost response");
    };
    await readyToPublish();
    await click("Create Linear issue");
    const original = recoveryResult!.operationId;
    storedResult = uncertain();
    await render({ readOnly: true });
    expect(linearIssueReservation.read(f.viewer, f.task)).toBe(original);
    expect(container.textContent).toContain("Checking creation");
    expect(publications()).toHaveLength(1);
  });

  it("fences a late publication across owner changes while preserving the original recovery identity", async () => {
    const response = deferred();
    let operationId = "";
    publicationResponse = (input) => {
      operationId = input.operationId;
      return response.promise;
    };
    const onLinked = vi.fn();
    await readyToPublish();
    await click("Create Linear issue");
    await render({ ownerId: f.project, onLinked });
    await act(async () => response.resolve(Response.json(resultFor(operationId))));
    expect(onLinked).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain("Checking creation");
    expect(linearIssueReservation.read(f.viewer, f.task)).toBe(operationId);
    expect(linearIssueReservation.read(f.project, f.task)).toBeNull();
  });

  it("keeps corrupted retained identity blocked rather than replacing it after absence", async () => {
    sessionStorage.setItem(linearIssueReservationKey(f.viewer, f.task), "invalid");
    await render();
    expect(container.textContent).toContain("could not be read on this device");
    expect(button("Prepare Linear issue").disabled).toBe(true);
    expect(publications()).toEqual([]);
  });

  it("blocks new publication from completed tasks while retaining an existing receipt", async () => {
    await render({ completed: true });
    expect(container.textContent).toBe("");
    storedResult = uncertain();
    await render({ completed: true, online: false });
    await render({ completed: true });
    expect(container.textContent).toContain("Checking creation");
    expect(publications()).toEqual([]);
  });
  it("discovers an unknown receipt with creation disabled and blocks preparation", async () => {
    storedResult = uncertain();
    accounts.issueCreateAvailable = false;
    await render({ trashed: true });
    expect(container.textContent).toContain("Checking creation");
    expect(button("Check creation").disabled).toBe(false);
    expect(container.querySelector("a")).toBeNull();
    expect(posts()).toEqual([]);
  });
  it("finishes acknowledged local linking with an empty exact-operation request and refreshes sources once", async () => {
    storedResult = acknowledged();
    recoveryResult = { ...storedResult, status: "linked", linkedSourceId: f.project };
    const onLinked = vi.fn();
    await render({ onLinked });
    expect(button("Prepare Linear issue").disabled).toBe(true);
    await click("Finish linking");
    expect(container.textContent).toContain("Issue linked");
    expect(onLinked).toHaveBeenCalledOnce();
    expect(posts()).toHaveLength(1);
    expect(posts()[0]).toMatchObject([
      `/api/task-system/tasks/${f.task}/external-issues/operations/${f.project}/recover`,
      { body: "{}", method: "POST" }
    ]);
    expect(container.querySelector("a")).toBeNull();
  });
  it("refreshes retained receipts in read-only without invoking recovery", async () => {
    storedResult = acknowledged();
    await render({ readOnly: true });
    await click("Refresh status");
    expect(container.textContent).toContain("Issue created · linking pending");
    expect(posts()).toEqual([]);
  });
  it("keeps a hold on recovery failure and never clears it on a null pending read", async () => {
    storedResult = uncertain();
    await render();
    resultError = true;
    await click("Check creation");
    expect(container.textContent).toContain("previous result is preserved");
    expect(container.textContent).toContain("Checking creation");
    expect(button("Prepare Linear issue").disabled).toBe(true);
    resultError = false;
    storedResult = null;
    recoveryResult = uncertain();
    await render({ readOnly: true });
    expect(container.textContent).toContain("Checking creation");
    expect(
      fetcher.mock.calls.some(([url]) => String(url).endsWith(`/operations/${f.project}`))
    ).toBe(true);
  });
  it("retains the receipt offline and requires an online read before new actions", async () => {
    storedResult = acknowledged();
    await render();
    const count = fetcher.mock.calls.length;
    await render({ online: false });
    expect(container.textContent).toContain("Offline · retained result");
    expect(button("Finish linking").getAttribute("aria-disabled")).toBe("true");
    expect(fetcher.mock.calls).toHaveLength(count);
    await render({ online: true });
    expect(button("Finish linking").disabled).toBe(false);
    expect(posts()).toEqual([]);
  });
  it("requires an authoritative pending read before preparation and recovers an initial read failure", async () => {
    resultError = true;
    await render();
    expect(button("Prepare Linear issue").disabled).toBe(true);
    expect(container.textContent).toContain("Refresh before preparing another issue");
    resultError = false;
    button("Refresh status").focus();
    await click("Refresh status");
    expect(button("Prepare Linear issue").disabled).toBe(false);
    expect(document.activeElement).toBe(button("Prepare Linear issue"));
    expect(posts()).toEqual([]);
  });
  it("fences a late pending response across owner changes", async () => {
    const delayed = deferred();
    const original = fetcher.getMockImplementation()!;
    let first = true;
    fetcher.mockImplementation(async (url, init) => {
      if (first && String(url).endsWith("/pending")) {
        first = false;
        return delayed.promise;
      }
      return original(url, init);
    });
    await render();
    await render({ ownerId: f.account });
    await act(async () =>
      delayed.resolve(
        Response.json({ provider: "linear", taskId: f.task, operation: acknowledged() })
      )
    );
    expect(container.textContent).not.toContain("Issue created · linking pending");
    expect(button("Prepare Linear issue").disabled).toBe(false);
  });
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
    expect(
      fetcher.mock.calls.filter(([url]) => !String(url).endsWith("/external-issues/pending"))
    ).toEqual([]);
    expect(container.textContent).toBe("");
  });
  it("respects independent creation rollout before rendering the secondary action", async () => {
    accounts.issueCreateAvailable = false;
    await render();
    expect(container.textContent).toBe("");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("prepares an exact export with explicit notes and waits for confirmation", async () => {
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
    expect(container.textContent).toContain("Todo (Linear default)");
    expect(container.textContent).toContain(
      `[Open in Uredan](https://app.uredan.example/planner?task=${f.task})`
    );
    expect(button("Create Linear issue").disabled).toBe(true);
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
    expect(fetcher).toHaveBeenCalledTimes(2);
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
