// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const idleReload = vi.hoisted(() => ({ schedule: vi.fn() }));
vi.mock("@/lib/idle-reload", () => ({ scheduleIdleReload: idleReload.schedule }));

import { OFFLINE_SHELL_PROBE_DELAYS_MS, useOfflineShellRecovery } from "./offline-shell";

function Shell() {
  useOfflineShellRecovery();
  return null;
}

describe("offline shell recovery", () => {
  let container: HTMLDivElement;
  let root: Root;
  let online = true;
  const workerTarget = new EventTarget();
  const controller = { postMessage: vi.fn() };

  function probes() {
    return controller.postMessage.mock.calls.filter(
      ([message]) => (message as { type: string }).type === "uredan:navigation-probe"
    );
  }

  async function mount() {
    await act(async () => root.render(<Shell />));
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    online = true;
    vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        controller,
        addEventListener: workerTarget.addEventListener.bind(workerTarget),
        removeEventListener: workerTarget.removeEventListener.bind(workerTarget)
      }
    });
    window.history.replaceState({}, "", "/tasks/today");
    window.sessionStorage.clear();
    controller.postMessage.mockClear();
    idleReload.schedule.mockClear();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    Reflect.deleteProperty(navigator, "serviceWorker");
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("asks the worker to retry the page on a bounded schedule while online", async () => {
    await mount();
    expect(controller.postMessage).toHaveBeenCalledWith({
      type: "uredan:navigation-status",
      path: "/tasks/today"
    });
    expect(probes()).toHaveLength(0);

    await act(async () => vi.advanceTimersByTimeAsync(OFFLINE_SHELL_PROBE_DELAYS_MS[0]));
    expect(probes()).toEqual([[{ type: "uredan:navigation-probe", path: "/tasks/today" }]]);

    const total = OFFLINE_SHELL_PROBE_DELAYS_MS.reduce((sum, delay) => sum + delay, 0);
    await act(async () => vi.advanceTimersByTimeAsync(total * 2));
    expect(probes()).toHaveLength(OFFLINE_SHELL_PROBE_DELAYS_MS.length);
    expect(idleReload.schedule).not.toHaveBeenCalled();
  });

  it("stops probing and reloads when idle once the worker reports the live page", async () => {
    await mount();
    await act(async () => vi.advanceTimersByTimeAsync(OFFLINE_SHELL_PROBE_DELAYS_MS[0]));
    await act(async () => {
      workerTarget.dispatchEvent(
        new MessageEvent("message", {
          data: { type: "uredan:navigation-recovered", path: "/tasks/today" }
        })
      );
    });
    expect(idleReload.schedule).toHaveBeenCalledTimes(1);

    await act(async () => vi.advanceTimersByTimeAsync(10 * 60_000));
    expect(probes()).toHaveLength(1);
  });

  it("does not probe while the browser is offline", async () => {
    online = false;
    await mount();
    await act(async () => vi.advanceTimersByTimeAsync(10 * 60_000));
    expect(probes()).toHaveLength(0);
  });
});
