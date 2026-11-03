// @vitest-environment happy-dom
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { linearAvailableFixture } from "../../test-fixtures/linear-available";
import { LINEAR_WORK_DRAG_TYPE, useLinearWorkDrag } from "./use-linear-work-drag";

type Input = Omit<Parameters<typeof useLinearWorkDrag>[0], "root">;
const day = {
  key: "2026-10-09",
  label: "Friday, Oct 9",
  destination: { kind: "planner_date" as const, plannedDate: "2026-10-09" }
};
let input: Input;
let current: ReturnType<typeof useLinearWorkDrag>;
let container: HTMLDivElement;
let root: Root;
let capture: ReturnType<typeof vi.fn<Input["capture"]>>;
let announce: ReturnType<typeof vi.fn<Input["announce"]>>;

function Fixture() {
  const ref = useRef<HTMLDivElement>(null);
  current = useLinearWorkDrag({ ...input, root: ref });
  const item = input.items[0];
  return (
    <div ref={ref}>
      <aside id="planner-linear-available-work">
        {item ? (
          <article
            data-available-work-item={item.id}
            draggable
            onDragStart={(event) => current.start(item, event)}
          >
            <span data-press>Source row space</span>
            <button data-control>Source action</button>
            <a data-link href="https://linear.app/synthetic/issue/SYN-42">
              Open source
            </a>
          </article>
        ) : null}
        <input type="search" aria-label="Search available work" />
      </aside>
      <div data-drop="day">Friday, Oct 9</div>
      <div data-outside>No destination</div>
    </div>
  );
}
const source = () => container.querySelector<HTMLElement>("[data-available-work-item]")!;
const press = () => container.querySelector<HTMLElement>("[data-press]")!;
const target = () => container.querySelector<HTMLElement>("[data-drop]")!;
async function render() {
  await act(async () => {
    root.render(<Fixture />);
  });
}
async function start(
  options: { target?: HTMLElement; pointerType?: string; button?: number; pointer?: boolean } = {}
) {
  const transfer = new DataTransfer();
  const event = new DragEvent("dragstart", {
    bubbles: true,
    cancelable: true,
    dataTransfer: transfer
  });
  // The DOM shim does not populate DragEvent.dataTransfer from its initializer.
  Object.defineProperty(event, "dataTransfer", { value: transfer });
  await act(async () => {
    if (options.pointer !== false)
      (options.target ?? press()).dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          button: options.button ?? 0,
          pointerType: options.pointerType ?? "mouse"
        })
      );
    source().dispatchEvent(event);
  });
  return { transfer, event };
}
async function drop(transfer: DataTransfer, element = target(), type = "drop") {
  const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer });
  Object.defineProperty(event, "dataTransfer", { value: transfer });
  await act(async () => {
    element.dispatchEvent(event);
  });
  return event;
}
async function ownedStart() {
  const gesture = await start();
  expect(current.active).toBe(true);
  expect(gesture.transfer.getData(LINEAR_WORK_DRAG_TYPE)).not.toBe("");
  return gesture;
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  capture = vi.fn(async () => null);
  announce = vi.fn();
  input = {
    host: "planner",
    ownerId: "00000000-0000-4000-8000-000000000001",
    scopeKey: "all-issues",
    enabled: true,
    items: linearAvailableFixture().items,
    blockedItemIds: [],
    resolveDestination: (element) => (element.closest('[data-drop="day"]') ? day : null),
    capture,
    announce
  };
  await render();
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Linear native drag intent", () => {
  it("does not activate without a source press", async () => {
    const { event } = await start({ pointer: false });
    expect(event.defaultPrevented).toBe(true);
    expect(current.active).toBe(false);
    expect(capture).not.toHaveBeenCalled();
  });
  it("exposes only a versioned opaque item/session payload and writes nothing at pickup/hover", async () => {
    const { transfer } = await start();
    const payload = JSON.parse(transfer.getData(LINEAR_WORK_DRAG_TYPE));
    expect(Object.keys(payload).sort()).toEqual(["itemId", "provider", "sessionId", "version"]);
    expect(payload).toMatchObject({ itemId: input.items[0]!.id, provider: "linear", version: 1 });
    expect(payload.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(transfer.types).toEqual([LINEAR_WORK_DRAG_TYPE]);
    const [first] = input.items;
    expect(transfer.getData(LINEAR_WORK_DRAG_TYPE)).not.toContain(
      first?.provider === "linear" ? first.captureHandle : "unreachable"
    );
    expect(current.active).toBe(true);
    expect(capture).not.toHaveBeenCalled();
    const over = await drop(transfer, target(), "dragover");
    expect(over.defaultPrevented).toBe(true);
    expect(current.destination).toEqual(day);
    expect(transfer.dropEffect).toBe("copy");
    expect(capture).not.toHaveBeenCalled();
  });
  it("captures exactly once after a valid drop and ignores replay", async () => {
    const { transfer } = await start();
    expect((await drop(transfer)).defaultPrevented).toBe(true);
    expect(capture).toHaveBeenCalledExactlyOnceWith(input.items[0], day.destination);
    expect(current.active).toBe(false);
    await drop(transfer);
    expect(capture).toHaveBeenCalledTimes(1);
  });
  it("rejects a changed transfer payload", async () => {
    const { transfer } = await start();
    transfer.setData(LINEAR_WORK_DRAG_TYPE, '{"provider":"linear"}');
    expect((await drop(transfer)).defaultPrevented).toBe(false);
    expect(capture).not.toHaveBeenCalled();
    expect(current.active).toBe(false);
  });
  it("rejects another gesture's session token", async () => {
    const first = await start();
    const old = first.transfer.getData(LINEAR_WORK_DRAG_TYPE);
    await act(async () => document.dispatchEvent(new DragEvent("dragend")));
    const second = await start();
    second.transfer.setData(LINEAR_WORK_DRAG_TYPE, old);
    await drop(second.transfer);
    expect(capture).not.toHaveBeenCalled();
    expect(current.active).toBe(false);
  });
  it("ignores an external transfer when there is no owned session", async () => {
    const transfer = new DataTransfer();
    transfer.setData(
      LINEAR_WORK_DRAG_TYPE,
      JSON.stringify({
        version: 1,
        provider: "linear",
        itemId: input.items[0]!.id,
        sessionId: crypto.randomUUID()
      })
    );
    await drop(transfer);
    expect(capture).not.toHaveBeenCalled();
  });
  it("rejects a target outside the host even when a resolver would match", async () => {
    const foreign = document.createElement("div");
    foreign.dataset.drop = "day";
    document.body.append(foreign);
    try {
      const { transfer } = await start();
      await drop(transfer, foreign);
      expect(capture).not.toHaveBeenCalled();
      expect(current.active).toBe(false);
    } finally {
      foreign.remove();
    }
  });
  it("rejects an ordinary outside drop without any fallback", async () => {
    const { transfer } = await start();
    const outside = container.querySelector<HTMLElement>("[data-outside]")!;
    expect((await drop(transfer, outside, "dragover")).defaultPrevented).toBe(false);
    expect(transfer.dropEffect).toBe("none");
    await drop(transfer, outside);
    expect(capture).not.toHaveBeenCalled();
  });
  it("Escape cancels before host handlers and preserves native cancellation", async () => {
    const handler = vi.fn();
    const documentHandler = vi.fn();
    container.addEventListener("keydown", handler);
    document.addEventListener("keydown", documentHandler, true);
    const { transfer } = await ownedStart();
    const escapeEvent = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true
    });
    await act(async () => target().dispatchEvent(escapeEvent));
    await drop(transfer);
    expect(handler).not.toHaveBeenCalled();
    expect(documentHandler).not.toHaveBeenCalled();
    expect(escapeEvent.defaultPrevented).toBe(false);
    expect(capture).not.toHaveBeenCalled();
    expect(current.active).toBe(false);
    container.removeEventListener("keydown", handler);
    document.removeEventListener("keydown", documentHandler, true);
  });
  it.each(["blur", "offline"])("cancels on window %s", async (type) => {
    const { transfer } = await start();
    await act(async () => window.dispatchEvent(new Event(type)));
    await drop(transfer);
    expect(capture).not.toHaveBeenCalled();
    expect(current.active).toBe(false);
  });
  it("keeps focus already owned by another control on cancellation", async () => {
    const search = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.focus();
    await start();
    await act(async () => document.dispatchEvent(new DragEvent("dragend")));
    expect(document.activeElement).toBe(search);
  });
  it.each(["touch", "mouse"])(
    "rejects a %s press on an interactive control",
    async (pointerType) => {
      const { event } = await start({
        target: container.querySelector<HTMLElement>("[data-control]")!,
        pointerType
      });
      expect(event.defaultPrevented).toBe(true);
      expect(current.active).toBe(false);
    }
  );
  it("does not enable a touch drag from row space", async () => {
    const { event } = await start({ pointerType: "touch" });
    expect(event.defaultPrevented).toBe(true);
    expect(current.active).toBe(false);
  });
  it("does not enable a secondary-button drag", async () => {
    const { event } = await start({ button: 2 });
    expect(event.defaultPrevented).toBe(true);
  });
  it.each(["owner", "query", "disabled"])("cancels when %s context changes", async (change) => {
    const { transfer } = await ownedStart();
    input = {
      ...input,
      ...(change === "owner"
        ? { ownerId: "00000000-0000-4000-8000-000000000002" }
        : change === "query"
          ? { scopeKey: "projects" }
          : { enabled: false })
    };
    await render();
    await drop(transfer);
    expect(capture).not.toHaveBeenCalled();
    expect(current.active).toBe(false);
  });
  it.each(["handle", "stale", "unknown", "pending", "removed"])(
    "cancels when source authority becomes %s",
    async (change) => {
      const { transfer } = await ownedStart();
      const item = input.items[0]!;
      input = {
        ...input,
        items:
          change === "removed"
            ? []
            : [
                {
                  ...item,
                  ...(change === "handle"
                    ? { captureHandle: "replacement" }
                    : change === "stale"
                      ? { stale: true }
                      : change === "unknown"
                        ? item.provider === "linear"
                          ? { providerState: { ...item.providerState, type: "unknown" as const } }
                          : {}
                        : {})
                }
              ],
        blockedItemIds: change === "pending" ? [item.id] : []
      };
      await render();
      await drop(transfer);
      expect(capture).not.toHaveBeenCalled();
      expect(current.active).toBe(false);
    }
  );
  it("cancels a source removed outside a React update", async () => {
    const { transfer } = await ownedStart();
    source().remove();
    await drop(transfer);
    expect(capture).not.toHaveBeenCalled();
    expect(current.active).toBe(false);
  });
  it("never retries a thrown capture automatically", async () => {
    capture.mockRejectedValueOnce(new Error("Synthetic transport failure"));
    const { transfer } = await start();
    await drop(transfer);
    await drop(transfer);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith(
      "This item could not be captured. Retry from Available work."
    );
  });
  it.each(["disabled", "no-owner"])("cannot start in an initially %s host", async (reason) => {
    input = { ...input, ...(reason === "disabled" ? { enabled: false } : { ownerId: null }) };
    await render();
    const { event } = await start();
    expect(event.defaultPrevented).toBe(true);
    expect(current.active).toBe(false);
    expect(capture).not.toHaveBeenCalled();
  });
});
