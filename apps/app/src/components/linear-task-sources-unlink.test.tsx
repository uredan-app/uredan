// @vitest-environment happy-dom

import { useTaskSourceUnlinkRevalidation } from "@/hooks/use-task-source-unlink-revalidation";
import { taskSourceUnlinks } from "@/lib/task-source-unlink-runtime";
import { notifications } from "@uredan/ui";
import { act, createRef, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { linearAvailableIds as f } from "../../test-fixtures/linear-available";
import { linearTaskSourceFixture } from "../../test-fixtures/linear-task-sources";
import { LinearTaskSources } from "./linear-task-sources";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const props: ComponentProps<typeof LinearTaskSources> = {
  taskId: f.task,
  taskTitle: "My local task",
  ownerId: f.account,
  mode: "live",
  online: true,
  readOnly: false
};
let container: HTMLDivElement, root: Root, fetcher: ReturnType<typeof vi.fn<typeof fetch>>;
let notices: MockInstance<typeof notifications.action>;
let source = linearTaskSourceFixture();
let sources: ReturnType<typeof linearTaskSourceFixture>[];
let present: boolean;
let calls: { method: string; body: unknown }[];
let unlinkOutcome: "confirmed" | "rejected" | "unknown";
let readFailed: boolean;
let onConfirmed: ReturnType<typeof vi.fn<(taskId: string, linkId: string) => void>>;
const completionRef = createRef<HTMLButtonElement>();
function Harness({ visible = true, ...input }: typeof props & { visible?: boolean }) {
  useTaskSourceUnlinkRevalidation({ mode: input.mode, ownerId: input.ownerId, onConfirmed });
  return (
    <>
      <input aria-label="Notes draft" />
      <button ref={completionRef}>Complete task</button>
      {visible ? <LinearTaskSources {...input} completionFocusTarget={completionRef} /> : null}
    </>
  );
}
async function render(changes: Partial<typeof props> & { visible?: boolean } = {}) {
  await act(async () => root.render(<Harness {...props} {...changes} />));
}
function button(label: string) {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => item.textContent?.trim() === label
  );
  expect(found, label).toBeDefined();
  return found!;
}
async function click(label: string) {
  await act(async () => button(label).click());
}
async function confirm() {
  await click("Unlink");
  await click("Unlink task");
}
function deletes() {
  return calls.filter(({ method }) => method === "DELETE");
}
function undo() {
  const action = notices.mock.calls.at(-1)?.[1]?.action;
  expect(action?.label).toBe("Undo");
  action?.onClick?.({ preventDefault: vi.fn() } as never);
}
function read() {
  return Response.json({ taskId: f.task, sources: present ? sources : [] });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  taskSourceUnlinks.activateOwner(null);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  source = linearTaskSourceFixture();
  sources = [source];
  present = true;
  calls = [];
  unlinkOutcome = "confirmed";
  readFailed = false;
  onConfirmed = vi.fn();
  notices = vi.spyOn(notifications, "action").mockReturnValue(1);
  fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    const method = init?.method ?? "GET";
    calls.push({ method, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (method === "GET")
      return readFailed ? new Response("private response", { status: 503 }) : read();
    if (method !== "DELETE") throw new Error("Unexpected method");
    if (unlinkOutcome === "rejected") return new Response("private rejection", { status: 409 });
    if (unlinkOutcome === "unknown") return Response.json({}, { status: 503 });
    present = false;
    return Response.json({ taskId: f.task, linkId: f.link, detached: true });
  });
  vi.stubGlobal("fetch", fetcher);
});
afterEach(async () => {
  await act(async () => root.unmount());
  taskSourceUnlinks.activateOwner(null);
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("retained Linear local Unlink and Undo", () => {
  it("cancel keeps the source without creating an intent or a mutation", async () => {
    await render();
    await click("Unlink");
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("SYN-42");
    await click("Keep linked");
    await act(async () => vi.advanceTimersByTimeAsync(6_000));
    expect(deletes()).toEqual([]);
    expect(container.querySelector("a")).not.toBeNull();
    expect(notices).not.toHaveBeenCalled();
  });
  it("Undo restores only source presentation and leaves an edited draft intact", async () => {
    await render();
    await confirm();
    expect(container.querySelector("a")).toBeNull();
    const draft = container.querySelector("input")!;
    draft.value = "My unsaved local notes";
    await act(async () => undo());
    await act(async () => vi.advanceTimersByTimeAsync(6_000));
    expect(container.querySelector("a")).not.toBeNull();
    expect(document.activeElement).toBe(button("Unlink"));
    expect(draft.value).toBe("My unsaved local notes");
    expect(deletes()).toEqual([]);
    expect(onConfirmed).not.toHaveBeenCalled();
  });
  it("dispatches the reviewed exact association once after Undo expires, revalidates and keeps the task", async () => {
    await render();
    await confirm();
    await act(async () => vi.advanceTimersByTimeAsync(5_499));
    expect(deletes()).toEqual([]);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(deletes()).toHaveLength(1);
    expect(deletes()[0]?.body).toEqual({
      linkId: f.link,
      expectedLinkVersion: source.linkVersion,
      idempotencyKey: expect.any(String)
    });
    expect(onConfirmed).toHaveBeenCalledExactlyOnceWith(f.task, f.link);
    expect(container.querySelector("section")).toBeNull();
    expect(button("Complete task")).not.toBeNull();
  });
  it("keeps Undo effective while details close and reopen for the same owner", async () => {
    await render();
    await confirm();
    await render({ visible: false });
    await render();
    expect(container.querySelector("a")).toBeNull();
    await act(async () => undo());
    expect(container.querySelector("a")).not.toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(6_000));
    expect(deletes()).toEqual([]);
  });
  it("focuses the exact restored source when another unlink is still queued", async () => {
    sources = [source, { ...source, linkId: f.project, title: "Another retained source" }];
    await render();
    await confirm();
    const firstUndo = notices.mock.calls.at(-1)![1].action;
    await confirm();
    const secondUndo = notices.mock.calls.at(-1)![1].action;
    await act(async () => firstUndo.onClick({ preventDefault: vi.fn() } as never));
    expect(document.activeElement?.getAttribute("data-linear-source-unlink")).toBe(f.link);
    expect(container.querySelectorAll("[data-linear-source-unlink]")).toHaveLength(1);
    await act(async () => secondUndo.onClick({ preventDefault: vi.fn() } as never));
    expect(document.activeElement?.getAttribute("data-linear-source-unlink")).toBe(f.project);
    await act(async () => vi.advanceTimersByTimeAsync(6_000));
    expect(deletes()).toEqual([]);
  });
  it("requires fresh review when the exact link version changes during confirmation", async () => {
    await render();
    await click("Unlink");
    sources = [{ ...source, linkVersion: source.linkVersion + 1 }];
    await render({ online: false });
    await render();
    expect(button("Unlink task").disabled).toBe(true);
    await click("Unlink task");
    await click("Keep linked");
    await confirm();
    await act(async () => vi.advanceTimersByTimeAsync(5_500));
    expect(deletes()).toHaveLength(1);
    expect(deletes()[0]?.body).toMatchObject({ expectedLinkVersion: source.linkVersion + 1 });
  });
  it("commits in the background after details close, without reopening or focusing them", async () => {
    await render();
    await confirm();
    await render({ visible: false });
    const draft = container.querySelector("input")!;
    draft.focus();
    await act(async () => vi.advanceTimersByTimeAsync(5_500));
    expect(document.activeElement).toBe(draft);
    expect(onConfirmed).toHaveBeenCalledOnce();
    expect(deletes()).toHaveLength(1);
    await render();
    expect(container.querySelector("section")).toBeNull();
    expect(deletes()).toHaveLength(1);
  });
  it("restores a known rejection and requires fresh review of the current link version", async () => {
    unlinkOutcome = "rejected";
    await render();
    await confirm();
    source = { ...source, linkVersion: source.linkVersion + 1 };
    sources = [source];
    await act(async () => vi.advanceTimersByTimeAsync(5_500));
    expect(container.querySelector("a")).not.toBeNull();
    expect(button("Unlink").disabled).toBe(false);
    expect(onConfirmed).not.toHaveBeenCalled();
    const old = deletes()[0]?.body;
    unlinkOutcome = "confirmed";
    await confirm();
    await act(async () => vi.advanceTimersByTimeAsync(5_500));
    expect(deletes()).toHaveLength(2);
    expect(deletes()[1]?.body).toMatchObject({ expectedLinkVersion: source.linkVersion });
    expect(deletes()[1]?.body).not.toEqual(old);
    expect(container.textContent).not.toContain("private");
  });
  it("unknown result disables new Unlink/Open and explicitly replays the unchanged original intent", async () => {
    unlinkOutcome = "unknown";
    await render();
    await confirm();
    await act(async () => vi.advanceTimersByTimeAsync(5_500));
    expect(container.textContent).toContain("Unlink result not confirmed");
    expect(container.querySelector("a")).toBeNull();
    expect(button("Unlink").disabled).toBe(true);
    expect(onConfirmed).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(deletes()).toHaveLength(1);
    unlinkOutcome = "rejected";
    await click("Check original unlink");
    expect(container.textContent).toContain("Unlink result not confirmed");
    expect(deletes()[1]?.body).toEqual(deletes()[0]?.body);
    unlinkOutcome = "confirmed";
    await click("Check original unlink");
    expect(deletes()[2]?.body).toEqual(deletes()[0]?.body);
    expect(onConfirmed).toHaveBeenCalledOnce();
    expect(container.querySelector("section")).toBeNull();
  });
  it("retains unknown recovery across closing details even when the new source read fails", async () => {
    unlinkOutcome = "unknown";
    await render();
    await confirm();
    await act(async () => vi.advanceTimersByTimeAsync(5_500));
    await render({ visible: false });
    readFailed = true;
    await render();
    expect(container.textContent).toContain("Task sources could not be loaded");
    expect(button("Check original unlink").disabled).toBe(false);
    unlinkOutcome = "confirmed";
    await click("Check original unlink");
    expect(deletes()[1]?.body).toEqual(deletes()[0]?.body);
    expect(onConfirmed).toHaveBeenCalledOnce();
  });
  it("settles exact authoritative absence without another DELETE or touching a newer link", async () => {
    unlinkOutcome = "unknown";
    await render();
    await confirm();
    await act(async () => vi.advanceTimersByTimeAsync(5_500));
    await render({ visible: false });
    sources = [{ ...source, linkId: f.project, linkVersion: 1 }];
    await render();
    expect(container.querySelector("a")).not.toBeNull();
    expect(container.textContent).not.toContain("Unlink result not confirmed");
    expect(onConfirmed).toHaveBeenCalledExactlyOnceWith(f.task, f.link);
    expect(deletes()).toHaveLength(1);
  });
  it("does not replay a confirmed DELETE when the follow-up source read fails", async () => {
    await render();
    await confirm();
    readFailed = true;
    await act(async () => vi.advanceTimersByTimeAsync(5_500));
    expect(container.textContent).toContain("Task sources could not be loaded");
    expect(container.querySelector("a")).toBeNull();
    readFailed = false;
    await click("Try loading sources again");
    expect(container.querySelector("section")).toBeNull();
    expect(deletes()).toHaveLength(1);
    expect(onConfirmed).toHaveBeenCalledOnce();
  });
  it.each(["offline", "readOnly"])("disables mutation in %s task details", async (state) => {
    await render();
    await render(state === "offline" ? { online: false } : { readOnly: true });
    expect(button("Unlink").disabled).toBe(true);
    await act(async () => button("Unlink").click());
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(deletes()).toEqual([]);
  });
  it("keeps local unlink available for a disconnected retained source", async () => {
    sources = [
      { ...source, connectionState: "disconnected", sourceState: "unavailable", externalHref: null }
    ];
    await render();
    expect(container.querySelector("a")).toBeNull();
    expect(button("Unlink").disabled).toBe(false);
    await confirm();
    await act(async () => vi.advanceTimersByTimeAsync(5_500));
    expect(deletes()).toHaveLength(1);
  });
  it("blocks confirmation if access is lost while review is open", async () => {
    await render();
    await click("Unlink");
    await render({ readOnly: true });
    expect(button("Unlink task").disabled).toBe(true);
    await click("Unlink task");
    await act(async () => vi.advanceTimersByTimeAsync(6_000));
    expect(deletes()).toEqual([]);
  });
  it("contains queued work and late dispatched callbacks when the owner changes", async () => {
    await render();
    await confirm();
    await render({ ownerId: f.workspace });
    await act(async () => vi.advanceTimersByTimeAsync(5_500));
    expect(deletes()).toEqual([]);
    await render();
    let resolve!: (response: Response) => void;
    fetcher.mockImplementationOnce(
      async () =>
        new Promise((done) => {
          resolve = done;
        })
    );
    await confirm();
    await act(async () => vi.advanceTimersByTimeAsync(5_500));
    await render({ ownerId: f.workspace });
    await act(async () =>
      resolve(Response.json({ taskId: f.task, linkId: f.link, detached: true }))
    );
    expect(onConfirmed).not.toHaveBeenCalled();
    expect(container.querySelector("a")).not.toBeNull();
  });
});
