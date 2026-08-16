// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  listener: undefined as
    ((event: { id: string | number; kind: "standard" | "warning" | "error" }) => void) | undefined,
  play: vi.fn(),
  prepare: vi.fn(),
  subscribe: vi.fn(),
  unsubscribe: vi.fn()
}));

vi.mock("@uredan/ui", () => ({
  NotificationToaster: () => null,
  notifications: {
    subscribe: mocks.subscribe
  }
}));

vi.mock("@/lib/notification-sounds", () => ({
  playNotificationSound: mocks.play,
  prepareNotificationSound: mocks.prepare
}));

vi.mock("./theme-runtime", () => ({
  useThemeRuntime: () => ({ appearance: { colorMode: "light" } })
}));

import { AppNotificationToaster } from "./app-notification-toaster";

describe("AppNotificationToaster", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listener = undefined;
    mocks.subscribe.mockImplementation((listener) => {
      mocks.listener = listener;
      return mocks.unsubscribe;
    });
    container = document.createElement("div");
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
  });

  it("registers one audible listener while a scoped toaster stays silent", async () => {
    await act(async () => {
      root.render(
        <>
          <AppNotificationToaster audible />
          <AppNotificationToaster id="scoped" />
        </>
      );
    });

    expect(mocks.subscribe).toHaveBeenCalledOnce();
    window.dispatchEvent(new PointerEvent("pointerdown"));
    expect(mocks.prepare).toHaveBeenCalledOnce();

    mocks.listener?.({ id: "sync", kind: "error" });
    expect(mocks.play).toHaveBeenCalledWith("error", { id: "sync" });
  });

  it("removes the listener and gesture priming when the global toaster unmounts", async () => {
    await act(async () => root.render(<AppNotificationToaster audible />));
    await act(async () => root.render(<AppNotificationToaster />));

    expect(mocks.unsubscribe).toHaveBeenCalledOnce();
    window.dispatchEvent(new KeyboardEvent("keydown"));
    expect(mocks.prepare).not.toHaveBeenCalled();
  });
});
