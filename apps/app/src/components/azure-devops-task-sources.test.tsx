// @vitest-environment happy-dom

import { useTaskSourceUnlinkRevalidation } from "@/hooks/use-task-source-unlink-revalidation";
import { notifications } from "@uredan/ui";
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { AzureDevOpsTaskSources } from "./linear-task-sources";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const owner = "c1000000-0000-4000-8000-000000000001";
const taskId = "c2000000-0000-4000-8000-000000000001";
const linkId = "c3000000-0000-4000-8000-000000000001";
const props: ComponentProps<typeof AzureDevOpsTaskSources> = {
  taskId,
  taskTitle: "Fix sign-in",
  ownerId: owner,
  mode: "live",
  online: true,
  readOnly: false
};
const azureSource = {
  kind: "azure_devops",
  linkId,
  itemKind: "work_item",
  number: 4182,
  title: "Fix sign-in redirect",
  typeLabel: "Bug",
  stateLabel: "Committed",
  organizationName: "Contoso",
  projectName: "Planner",
  repositoryName: null,
  accountLabels: ["Work account"],
  externalHref: "https://dev.azure.com/contoso/Planner/_workitems/edit/4182",
  connectionState: "connected",
  sourceState: "available",
  relationshipMode: "created_from",
  capturedAt: "2026-11-03T09:00:00.000Z",
  lastConfirmedAt: "2026-11-03T10:00:00.000Z",
  linkVersion: 1
};
let container: HTMLDivElement;
let root: Root;
let fetcher: ReturnType<typeof vi.fn<typeof fetch>>;
let present: boolean;
let notices: MockInstance<typeof notifications.action>;

function Harness(input: typeof props) {
  useTaskSourceUnlinkRevalidation({ mode: input.mode, ownerId: input.ownerId, onConfirmed() {} });
  return <AzureDevOpsTaskSources {...input} />;
}
async function render(changes: Partial<typeof props> = {}) {
  await act(async () => root.render(<Harness {...props} {...changes} />));
}
function button(label: string) {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => item.textContent?.trim() === label
  );
  expect(found, label).toBeDefined();
  return found!;
}

beforeEach(() => {
  vi.useFakeTimers();
  present = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  notices = vi.spyOn(notifications, "action");
  fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    if (init?.method === "DELETE") {
      present = false;
      return Response.json({ taskId, linkId, detached: true });
    }
    expect(url).toBe(`/api/task-system/tasks/${taskId}/external-source/v3`);
    return Response.json({ taskId, sources: present ? [azureSource] : [] });
  });
  vi.stubGlobal("fetch", fetcher);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("retained Azure DevOps task sources", () => {
  it("shows validated provenance with an Azure DevOps link and accessible unlink", async () => {
    await render();
    expect(container.textContent).toContain("Bug #4182 · Fix sign-in redirect");
    expect(container.querySelector("section")?.getAttribute("aria-label")).toBe(
      "Azure DevOps sources"
    );
    expect(container.querySelector("a")?.getAttribute("href")).toBe(azureSource.externalHref);
    expect(button("Unlink").disabled).toBe(false);
  });

  it("stays silent for tasks without an Azure DevOps source", async () => {
    present = false;
    await render();
    expect(container.innerHTML).toBe("");
  });

  it("disables unlink while read-only and links while offline", async () => {
    await render({ readOnly: true });
    expect(button("Unlink").disabled).toBe(true);
    await render({ online: false });
    expect(container.querySelector("a[href]")).toBeNull();
  });

  it("unlinks through v3 only after the Undo window and never touches Azure DevOps", async () => {
    await render();
    await act(async () => button("Unlink").click());
    expect(document.body.textContent).toContain("Unlink this task from Azure DevOps?");
    expect(document.body.textContent).toContain("Bug #4182 · Fix sign-in redirect");
    await act(async () => button("Unlink task").click());
    expect(notices).toHaveBeenCalledWith(
      "Removed the Azure DevOps link",
      expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) })
    );
    expect(fetcher.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    const deletes = fetcher.mock.calls.filter(([, init]) => init?.method === "DELETE");
    expect(deletes).toHaveLength(1);
    expect(String(deletes[0]![0])).toBe(`/api/task-system/tasks/${taskId}/external-source/v3`);
    expect(JSON.parse(String(deletes[0]![1]!.body))).toMatchObject({
      linkId,
      expectedLinkVersion: 1
    });
    expect(fetcher.mock.calls.every(([url]) => String(url).startsWith("/api/"))).toBe(true);
  });

  it("cancels the queued unlink when Undo is chosen", async () => {
    await render();
    await act(async () => button("Unlink").click());
    await act(async () => button("Unlink task").click());
    const undo = notices.mock.calls.at(-1)![1]!.action!.onClick as unknown as (event: {
      preventDefault(): void;
    }) => void;
    await act(async () => undo({ preventDefault() {} }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    expect(fetcher.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
    expect(container.textContent).toContain("Bug #4182");
  });
});
