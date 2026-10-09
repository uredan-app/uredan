// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { notifications } from "@uredan/ui";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { LinearCaptureResult } from "@/lib/linear-available-work-client";
import type { PlannerTask } from "@/lib/planner";
import { loadTaskSystemTask } from "@/lib/task-system-client";
import { useLinearCaptureFeedback } from "./use-linear-capture-feedback";

vi.mock("@/lib/task-system-client", () => ({ loadTaskSystemTask: vi.fn() }));
type Input = Parameters<typeof useLinearCaptureFeedback>[0];
type Action = Parameters<typeof notifications.action>[1]["action"];
let input: Input;
let feedback: ReturnType<typeof useLinearCaptureFeedback>;
let root: Root;
let mounted: boolean;
let container: HTMLDivElement;
let publish: MockInstance<typeof notifications.action>;
const task: PlannerTask = {
  id: "d0000000-0000-4000-8000-000000000001",
  title: "Canonical title",
  completed: false,
  plannedDate: "2026-10-15",
  backlogWeekStart: null,
  priority: "none",
  sortKey: 1024,
  rolloverCount: 0,
  version: 1
};
const result: LinearCaptureResult = {
  provider: "linear",
  itemId: "d0000000-0000-4000-8000-000000000002",
  taskId: task.id,
  linkId: "d0000000-0000-4000-8000-000000000003",
  result: "created",
  requestedDestination: { kind: "braindump" }
};
function Fixture() {
  feedback = useLinearCaptureFeedback(input);
  return (
    <div id={`${input.host}-linear-available-work`}>
      <button role="tab" aria-selected="true">
        Linear
      </button>
      <button data-action>View task</button>
    </div>
  );
}
async function render() {
  await act(async () => root.render(<Fixture />));
}
const last = () => publish.mock.calls.at(-1)!;
const action = () => last()[1].action;
async function click(value: Action = action()) {
  const event = {
    preventDefault: vi.fn(),
    currentTarget: container.querySelector<HTMLButtonElement>("[data-action]")!
  };
  await act(async () => value.onClick(event as unknown as Parameters<Action["onClick"]>[0]));
  expect(event.preventDefault).toHaveBeenCalled();
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(loadTaskSystemTask).mockReset().mockResolvedValue(task);
  publish = vi.spyOn(notifications, "action").mockReturnValue(1);
  vi.spyOn(notifications, "dismiss").mockReturnValue(1);
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue(
    Object.assign([new DOMRect(0, 0, 100, 44)], { item: () => null })
  );
  input = {
    enabled: true,
    host: "planner",
    ownerId: "synthetic-owner",
    onTaskLoaded: vi.fn(),
    onOpenTask: vi.fn(),
    onViewTrash: vi.fn(),
    announce: vi.fn()
  };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  mounted = true;
  await render();
});
afterEach(async () => {
  if (mounted) await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("confirmed Linear capture feedback", () => {
  it("finishes notification focus handoff for a pointer activation before opening details", async () => {
    await act(async () => feedback(result, "Today"));
    const trigger = container.querySelector<HTMLButtonElement>("[data-action]")!;
    const focus = vi.spyOn(trigger, "focus");
    expect(document.activeElement).not.toBe(trigger);
    input.onOpenTask = vi.fn(() => expect(document.activeElement).not.toBe(trigger));
    await click();
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(input.onOpenTask).toHaveBeenCalledOnce();
  });
  it("loads only the exact canonical task, announces destination and keeps opening optional", async () => {
    await act(async () => feedback(result, "Braindump"));
    expect(loadTaskSystemTask).toHaveBeenCalledExactlyOnceWith(task.id);
    expect(input.onTaskLoaded).toHaveBeenCalledExactlyOnceWith(task);
    expect(input.announce).toHaveBeenLastCalledWith(
      "Added Canonical title from Linear to Braindump."
    );
    expect(action().label).toBe("View task");
    expect(input.onOpenTask).not.toHaveBeenCalled();
  });
  it("opens an existing task from a fresh read without merging or applying the requested placement", async () => {
    await act(async () => feedback({ ...result, result: "already_linked" }, "Today"));
    expect(loadTaskSystemTask).not.toHaveBeenCalled();
    expect(last()[0]).toContain("placement is unchanged");
    await click();
    expect(input.onOpenTask).toHaveBeenCalledWith(task, expect.any(Function));
    expect(input.onTaskLoaded).not.toHaveBeenCalled();
  });
  it("keeps a known trashed task out of the host and offers the existing Trash route", async () => {
    vi.mocked(loadTaskSystemTask).mockResolvedValue({ ...task, trashed: true });
    await act(async () => feedback(result, "Today"));
    expect(action().label).toBe("View Trash");
    expect(input.onTaskLoaded).not.toHaveBeenCalled();
    await act(async () => action().onClick({} as Parameters<Action["onClick"]>[0]));
    expect(input.onViewTrash).toHaveBeenCalledOnce();
    expect(input.onOpenTask).not.toHaveBeenCalled();
  });
  it("does not open or restore an existing task that became trashed before viewing", async () => {
    await act(async () => feedback({ ...result, result: "already_linked" }, "Today"));
    vi.mocked(loadTaskSystemTask).mockResolvedValue({ ...task, trashed: true });
    await click();
    expect(action().label).toBe("View Trash");
    expect(input.onOpenTask).not.toHaveBeenCalled();
    expect(input.onTaskLoaded).not.toHaveBeenCalled();
  });
  it("recovers a failed canonical refresh with a read, never a second capture", async () => {
    vi.mocked(loadTaskSystemTask).mockRejectedValueOnce(new Error("private provider response"));
    await act(async () => feedback(result, "Braindump"));
    expect(last()[1].description).toContain("Capture confirmed");
    expect(JSON.stringify(publish.mock.calls)).not.toContain("private provider response");
    await click();
    expect(loadTaskSystemTask).toHaveBeenCalledTimes(2);
    expect(input.onTaskLoaded).toHaveBeenCalledExactlyOnceWith(task);
    expect(input.onOpenTask).toHaveBeenCalledOnce();
  });
  it("retains read recovery when View task fails", async () => {
    await act(async () => feedback({ ...result, result: "already_linked" }, "Today"));
    vi.mocked(loadTaskSystemTask).mockRejectedValueOnce(new Error("private task text"));
    await click();
    expect(action().label).toBe("View task");
    expect(last()[1].description).toContain("Use View task to retry");
    await click();
    expect(input.onOpenTask).toHaveBeenCalledOnce();
  });
  it("rejects a mismatched canonical task identity", async () => {
    vi.mocked(loadTaskSystemTask).mockResolvedValue({ ...task, id: result.itemId });
    await act(async () => feedback(result, "Today"));
    await click();
    expect(input.onOpenTask).not.toHaveBeenCalled();
    expect(input.onTaskLoaded).not.toHaveBeenCalled();
    expect(last()[1].description).toContain("Capture confirmed");
  });
  it("coalesces repeated activation while a task read is pending", async () => {
    await act(async () => feedback({ ...result, result: "already_linked" }, "Today"));
    const read = deferred<PlannerTask>();
    vi.mocked(loadTaskSystemTask).mockReturnValue(read.promise);
    await click();
    await click();
    expect(loadTaskSystemTask).toHaveBeenCalledOnce();
    await act(async () => read.resolve(task));
    expect(input.onOpenTask).toHaveBeenCalledOnce();
  });
  it("shares an in-flight canonical refresh with an explicit View task action", async () => {
    const read = deferred<PlannerTask>();
    vi.mocked(loadTaskSystemTask).mockReturnValue(read.promise);
    let pending!: Promise<void>;
    await act(async () => {
      pending = feedback(result, "Today");
    });
    await click();
    expect(loadTaskSystemTask).toHaveBeenCalledOnce();
    await act(async () => {
      read.resolve(task);
      await pending;
    });
    expect(input.onTaskLoaded).toHaveBeenCalledOnce();
    expect(input.onOpenTask).toHaveBeenCalledOnce();
  });
  it("ignores an old owner's result callback, action and late task read", async () => {
    const read = deferred<PlannerTask>();
    vi.mocked(loadTaskSystemTask).mockReturnValue(read.promise);
    const previous = feedback;
    let pending!: Promise<void>;
    await act(async () => {
      pending = feedback(result, "Today");
    });
    const oldAction = action();
    input = { ...input, ownerId: "another-owner" };
    await render();
    await click(oldAction);
    await act(async () => {
      read.resolve(task);
      await pending;
    });
    await act(async () => previous(result, "Today"));
    expect(input.onTaskLoaded).not.toHaveBeenCalled();
    expect(input.onOpenTask).not.toHaveBeenCalled();
    expect(publish).toHaveBeenCalledOnce();
    expect(notifications.dismiss).toHaveBeenCalledWith("planner-linear-capture");
  });
  it("invalidates late responses and callbacks on disablement", async () => {
    const read = deferred<PlannerTask>();
    vi.mocked(loadTaskSystemTask).mockReturnValue(read.promise);
    let pending!: Promise<void>;
    await act(async () => {
      pending = feedback(result, "Today");
    });
    const oldAction = action();
    input = { ...input, enabled: false };
    await render();
    await click(oldAction);
    await act(async () => {
      read.resolve(task);
      await pending;
    });
    expect(input.onTaskLoaded).not.toHaveBeenCalled();
    expect(input.onOpenTask).not.toHaveBeenCalled();
  });
  it("merges concurrent confirmed tasks while keeping feedback for the newest result", async () => {
    const read = deferred<PlannerTask>();
    const second = { ...task, id: result.itemId, title: "Second canonical task" };
    vi.mocked(loadTaskSystemTask).mockReturnValueOnce(read.promise).mockResolvedValueOnce(second);
    let pending!: Promise<void>;
    await act(async () => {
      pending = feedback(result, "Braindump");
    });
    await act(async () => feedback({ ...result, taskId: result.itemId }, "Important"));
    const recent = last();
    await act(async () => {
      read.resolve(task);
      await pending;
    });
    expect(input.onTaskLoaded).toHaveBeenCalledTimes(2);
    expect(input.onTaskLoaded).toHaveBeenNthCalledWith(1, second);
    expect(input.onTaskLoaded).toHaveBeenNthCalledWith(2, task);
    expect(last()).toBe(recent);
    expect(last()[0]).toContain("Important");
  });
  it("returns focus to the selected source tab or collapsed rail after opening dismisses feedback", async () => {
    await act(async () => feedback({ ...result, result: "already_linked" }, "Today"));
    await click();
    const restore = vi.mocked(input.onOpenTask).mock.calls[0]![1];
    expect(notifications.dismiss).toHaveBeenCalledWith("planner-linear-capture");
    expect(restore()).toBe(true);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(document.activeElement).toBe(container.querySelector('[role="tab"]'));
    container.querySelector("[data-action]")!.remove();
    expect(restore()).toBe(true);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(document.activeElement).toBe(container.querySelector('[role="tab"]'));
    container.querySelector<HTMLElement>(`#${input.host}-linear-available-work`)!.id =
      "collapsed-fixture";
    const toggle = document.createElement("button");
    toggle.dataset.slot = "braindump-toggle";
    toggle.setAttribute("aria-controls", `${input.host}-desktop-braindump`);
    container.append(toggle);
    expect(restore()).toBe(true);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(document.activeElement).toBe(toggle);
  });
  it("invalidates pending task opening and owned feedback when the host unmounts", async () => {
    await act(async () => feedback({ ...result, result: "already_linked" }, "Today"));
    const read = deferred<PlannerTask>();
    vi.mocked(loadTaskSystemTask).mockReturnValue(read.promise);
    const previousAction = action();
    await click(previousAction);
    await act(async () => root.unmount());
    mounted = false;
    await act(async () => read.resolve(task));
    expect(input.onOpenTask).not.toHaveBeenCalled();
    expect(notifications.dismiss).toHaveBeenCalledWith("planner-linear-capture");
  });
});
