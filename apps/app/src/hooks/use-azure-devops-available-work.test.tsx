// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  azureDevOpsAvailableWorkClient,
  AzureDevOpsWorkRequestError,
  type AzureDevOpsAvailableWorkPage,
  type AzureDevOpsCaptureRequest
} from "@/lib/azure-devops-available-work-client";
import { useAzureDevOpsAvailableWork } from "./use-azure-devops-available-work";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const owner = "e0000000-0000-4000-8000-000000000001";
const id = (n: number) => `e${n}000000-0000-4000-8000-000000000002`;
type Input = Parameters<typeof useAzureDevOpsAvailableWork>[0];
let root: Root | null;
let state: ReturnType<typeof useAzureDevOpsAvailableWork>;
let props: Input;

function workItem(n: number) {
  return {
    id: id(n),
    provider: "azure_devops" as const,
    itemKind: "work_item" as const,
    title: `Work item ${n}`,
    number: n,
    typeLabel: "Bug",
    state: { label: "Active", category: "in_progress" as const },
    draft: false,
    relationship: "assigned" as const,
    organization: { id: id(8), name: "Contoso" },
    project: { id: id(9), name: "Planner" },
    repository: null,
    accountLabels: ["Work"],
    externalUrl: `https://dev.azure.com/contoso/Planner/_workitems/edit/${n}`,
    providerUpdatedAt: null,
    lastConfirmedAt: "2026-11-03T10:00:00.000Z",
    stale: false
  };
}
function page(nextCursor: string | null = null): AzureDevOpsAvailableWorkPage {
  return {
    provider: "azure_devops",
    items: [workItem(1), workItem(2)],
    nextCursor,
    sourcesConfigured: true,
    facets: {
      accounts: [],
      organizations: [],
      projects: [],
      repositories: [],
      workItemTypes: ["Bug"],
      itemKinds: ["work_item"]
    }
  };
}
function Harness(input: Input) {
  state = useAzureDevOpsAvailableWork(input);
  return null;
}
async function mount(patch: Partial<Input> = {}) {
  props = { ...props, ...patch };
  root ??= createRoot(document.createElement("div"));
  await act(async () => root?.render(<Harness {...props} />));
  await act(async () => vi.advanceTimersByTimeAsync(200));
}

beforeEach(() => {
  vi.useFakeTimers();
  props = {
    enabled: true,
    ownerId: owner,
    defaultDestination: { kind: "braindump" },
    destinations: [],
    onCaptureResult: vi.fn()
  };
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Azure DevOps available work presentation", () => {
  it("loads facets and rows, then removes a captured row after the server confirms it", async () => {
    vi.spyOn(azureDevOpsAvailableWorkClient, "list").mockResolvedValue(page());
    const capture = vi
      .spyOn(azureDevOpsAvailableWorkClient, "capture")
      .mockImplementation(async (request: AzureDevOpsCaptureRequest) => ({
        provider: "azure_devops",
        itemId: request.itemId,
        taskId: id(5),
        linkId: id(6),
        result: "created",
        requestedDestination: request.destination
      }));
    await mount();
    expect(state.sourcesConfigured).toBe(true);
    expect(state.facets.workItemTypes).toEqual(["Bug"]);
    expect(state.items.map(({ number }) => number)).toEqual([1, 2]);
    await act(async () => state.add(state.items[0]!));
    expect(capture).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "azure_devops", itemId: id(1) }),
      expect.any(AbortSignal)
    );
    expect(state.items.map(({ number }) => number)).toEqual([2]);
    expect(props.onCaptureResult).toHaveBeenCalledWith(
      expect.objectContaining({ result: "created" }),
      "Braindump"
    );
  });

  it("retries an unknown result with the exact original idempotency key", async () => {
    vi.spyOn(azureDevOpsAvailableWorkClient, "list").mockResolvedValue(page());
    const capture = vi
      .spyOn(azureDevOpsAvailableWorkClient, "capture")
      .mockRejectedValueOnce(new AzureDevOpsWorkRequestError(0))
      .mockImplementationOnce(async (request) => ({
        provider: "azure_devops",
        itemId: request.itemId,
        taskId: id(5),
        linkId: id(6),
        result: "already_linked",
        requestedDestination: request.destination
      }));
    await mount();
    await act(async () => state.add(state.items[0]!));
    expect(state.captureStates[id(1)]).toMatchObject({ status: "unknown" });
    expect(state.rowErrors[id(1)]).toContain("unknown");
    await act(async () => {
      await state.retryCapture(id(1));
    });
    expect(capture.mock.calls[1]![0]).toBe(capture.mock.calls[0]![0]);
    expect(state.items.map(({ number }) => number)).toEqual([2]);
  });

  it("keeps a rejected row with reload guidance and does nothing while disabled", async () => {
    const list = vi.spyOn(azureDevOpsAvailableWorkClient, "list").mockResolvedValue(page());
    vi.spyOn(azureDevOpsAvailableWorkClient, "capture").mockRejectedValue(
      new AzureDevOpsWorkRequestError(409)
    );
    await mount();
    await act(async () => state.add(state.items[0]!));
    expect(state.items).toHaveLength(2);
    expect(state.rowErrors[id(1)]).toBe(
      "This Azure DevOps item changed or is unavailable. Reload available work."
    );
    list.mockClear();
    await mount({ enabled: false });
    expect(list).not.toHaveBeenCalled();
    expect(state.items).toEqual([]);
  });

  it("reports a load failure and recovers on retry", async () => {
    const list = vi
      .spyOn(azureDevOpsAvailableWorkClient, "list")
      .mockRejectedValueOnce(new AzureDevOpsWorkRequestError(409))
      .mockResolvedValue(page());
    await mount();
    expect(state.error).toBe("Available Azure DevOps work could not be loaded. Try again.");
    await act(async () => state.retry());
    await act(async () => vi.advanceTimersByTimeAsync(200));
    expect(state.error).toBeNull();
    expect(list).toHaveBeenCalledTimes(2);
  });
});
