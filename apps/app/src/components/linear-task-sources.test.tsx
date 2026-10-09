// @vitest-environment happy-dom

import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { linearAvailableIds as f } from "../../test-fixtures/linear-available";
import { linearTaskSourceFixture } from "../../test-fixtures/linear-task-sources";
import { LinearTaskSources } from "./linear-task-sources";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let container: HTMLDivElement;
let root: Root;
let fetcher: ReturnType<typeof vi.fn<typeof fetch>>;
const props: ComponentProps<typeof LinearTaskSources> = {
  taskId: f.task,
  taskTitle: "My renamed local task",
  ownerId: f.account,
  mode: "live" as const,
  online: true,
  readOnly: false
};
async function render(changes: Partial<typeof props> = {}) {
  await act(async () => root.render(<LinearTaskSources {...props} {...changes} />));
}
function deferred() {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>((done) => (resolve = done));
  return { promise, resolve };
}
function reply(taskId = f.task, changes = {}) {
  return Response.json({ taskId, sources: [{ ...linearTaskSourceFixture(), ...changes }] });
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  fetcher = vi.fn<typeof fetch>(async () => reply());
  vi.stubGlobal("fetch", fetcher);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("lazy retained Linear task sources", () => {
  it("reads only the inspected task, preserves focus and does not refetch on local title edits", async () => {
    const input = document.createElement("input");
    document.body.append(input);
    input.focus();
    try {
      await render();
      expect(document.activeElement).toBe(input);
      expect(container.textContent).toContain("SYN-42 · Review planner interactions");
      expect(container.querySelector("a")?.getAttribute("aria-label")).toContain(
        "My renamed local task"
      );
      await render({ taskTitle: "Local edit without source mutation" });
      expect(fetcher).toHaveBeenCalledOnce();
      expect(container.querySelector("a")?.getAttribute("aria-label")).toContain(
        "Local edit without source mutation"
      );
      expect(container.textContent).not.toContain("Local edit without source mutation");
      expect(fetcher.mock.calls[0]![1]?.method).toBe("GET");
      expect(container.querySelector("button")?.textContent).toBe("Unlink");
    } finally {
      input.remove();
    }
  });

  it("reports unknown eligibility until the canonical source read confirms a Linear link", async () => {
    const changed = vi.fn();
    const pending = deferred();
    fetcher.mockReturnValueOnce(pending.promise);
    await render({ onEligibilityChange: changed });
    expect(changed.mock.calls.at(-1)).toEqual([null]);
    await act(async () => pending.resolve(reply()));
    expect(changed.mock.calls.at(-1)).toEqual([true]);
    await render({ online: false, onEligibilityChange: changed });
    expect(changed.mock.calls.at(-1)).toEqual([null]);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("does not read or render mock, unauthenticated or never-loaded offline sources", async () => {
    await render({ mode: "mock" });
    expect(container.innerHTML).toBe("");
    await render({ ownerId: null });
    expect(container.innerHTML).toBe("");
    await render({ online: false });
    expect(container.textContent).toContain("Task sources are available when online.");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    { sources: [] },
    {
      sources: [
        {
          kind: "gmail",
          linkId: f.link,
          externalHref: null,
          accountLabel: null,
          connectionState: "disconnected",
          sourceState: "unavailable",
          draftThreadAvailable: false,
          capturedAt: "2026-10-09T03:00:00.000Z",
          lastConfirmedAt: "2026-10-09T04:00:00.000Z",
          linkVersion: 1
        }
      ]
    }
  ])("does not add an empty Linear section or duplicate legacy Gmail (%#)", async ({ sources }) => {
    const changed = vi.fn();
    fetcher.mockResolvedValue(Response.json({ taskId: f.task, sources }));
    await render({ onEligibilityChange: changed });
    expect(container.innerHTML).toBe("");
    expect(fetcher).toHaveBeenCalledOnce();
    expect(changed.mock.calls.at(-1)).toEqual([false]);
  });

  it("bounds a read failure and retries only the exact source GET without taking focus", async () => {
    fetcher.mockResolvedValueOnce(new Response("private token", { status: 503 }));
    await render();
    expect(container.textContent).toContain("Task sources could not be loaded. Try again.");
    expect(container.textContent).not.toContain("private");
    const retry = container.querySelector<HTMLButtonElement>("button")!;
    retry.focus();
    const pending = deferred();
    fetcher.mockReturnValueOnce(pending.promise);
    await act(async () => retry.click());
    expect(container.textContent).toContain("Loading task sources…");
    await act(async () => pending.resolve(reply()));
    expect(container.querySelector("a")?.getAttribute("href")).toBe(
      "https://linear.app/synthetic/issue/SYN-42"
    );
    expect(fetcher.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
      [`/api/task-system/tasks/${f.task}/external-source/v2`, "GET"],
      [`/api/task-system/tasks/${f.task}/external-source/v2`, "GET"]
    ]);
  });

  it.each(["owner", "task"])("discards a late response after switching %s", async (scope) => {
    const pending = deferred();
    fetcher.mockReturnValueOnce(pending.promise);
    await render();
    const signal = fetcher.mock.calls[0]![1]?.signal;
    const taskId = scope === "task" ? f.project : f.task;
    fetcher.mockResolvedValueOnce(reply(taskId, { title: "Current scope source" }));
    await render(scope === "owner" ? { ownerId: f.workspace } : { taskId });
    expect(signal?.aborted).toBe(true);
    expect(container.textContent).toContain("Current scope source");
    await act(async () => pending.resolve(reply(f.task, { title: "Previous scope secret" })));
    expect(container.textContent).not.toContain("Previous scope secret");
  });

  it("removes already loaded data immediately when the owner changes and the next read is pending", async () => {
    await render();
    const pending = deferred();
    fetcher.mockReturnValueOnce(pending.promise);
    await render({ ownerId: f.workspace });
    expect(container.textContent).not.toContain("Review planner interactions");
    expect(container.textContent).toContain("Loading task sources…");
    await render({ mode: "mock" });
    await act(async () => pending.resolve(reply()));
    expect(container.innerHTML).toBe("");
  });

  it("aborts an unmounted reader and ignores transports that still resolve", async () => {
    const pending = deferred();
    fetcher.mockReturnValueOnce(pending.promise);
    await render();
    const signal = fetcher.mock.calls[0]![1]?.signal;
    await act(async () => root.render(null));
    expect(signal?.aborted).toBe(true);
    await act(async () => pending.resolve(reply()));
    expect(container.innerHTML).toBe("");
  });

  it("keeps loaded text offline, disables links, and revalidates connection loss on reconnect", async () => {
    await render();
    await render({ online: false });
    expect(container.textContent).toContain("Review planner interactions");
    expect(container.textContent).toContain("Open Linear when you are back online.");
    expect(container.querySelector("a")).toBeNull();
    const pending = deferred();
    fetcher.mockReturnValueOnce(pending.promise);
    await render();
    expect(container.textContent).toContain("Checking the source link…");
    expect(container.querySelector("a")).toBeNull();
    await act(async () =>
      pending.resolve(
        reply(f.task, {
          connectionState: "disconnected",
          sourceState: "unavailable",
          externalHref: null
        })
      )
    );
    expect(container.textContent).toContain("Disconnected");
    expect(container.textContent).toContain("Source link unavailable");
    expect(container.textContent).toContain("Last confirmed");
    expect(container.querySelector("a")).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("never renders an unsafe or wrong-task response", async () => {
    fetcher.mockResolvedValueOnce(
      reply(f.project, {
        externalHref: "https://private.example.test/token"
      })
    );
    await render();
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).not.toContain("Review planner interactions");
    expect(container.textContent).toContain("Task sources could not be loaded");
  });
});
