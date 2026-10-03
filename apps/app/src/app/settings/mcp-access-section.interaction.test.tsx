// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { McpAccessSection, type McpAccessSectionProps } from "./mcp-access-section";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const connection = {
  id: "grant-1",
  clientLabel: "Codex MCP testing",
  scopes: ["tasks:read" as const],
  connectedAt: "2026-10-03T10:00:00.000Z",
  lastUsedAt: null
};

const baseProps: McpAccessSectionProps = {
  enabled: true,
  unavailable: false,
  readOnly: false,
  endpoint: "https://app.uredan.example/mcp",
  timeZone: "Europe/Zagreb",
  connections: [connection],
  connectionsStatus: "ready",
  onDisconnect: vi.fn(async () => undefined)
};

function button(label: string) {
  const result = [...document.body.querySelectorAll("button")].find(
    (element) => element.textContent?.trim() === label
  );
  expect(result).toBeDefined();
  return result!;
}

describe("AI access connection controls", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      callback(0);
      return 1;
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.querySelectorAll("[data-base-ui-portal]").forEach((portal) => portal.remove());
    vi.restoreAllMocks();
  });

  it("keeps copy focus and exposes manual recovery when the clipboard fails", async () => {
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    await act(async () => root.render(<McpAccessSection {...baseProps} />));
    const copy = button("Copy endpoint");
    copy.focus();
    await act(async () => copy.click());
    expect(writeText).toHaveBeenCalledWith(baseProps.endpoint);
    expect(document.activeElement).toBe(copy);
    expect(container.textContent).toContain("Endpoint copied.");

    writeText.mockRejectedValue(new Error("Clipboard unavailable"));
    await act(async () => copy.click());
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "The endpoint could not be copied."
    );
    expect(document.activeElement).toBe(copy);
  });

  it("cancels disconnect without revocation and returns focus to the named client", async () => {
    const onDisconnect = vi.fn(async () => undefined);
    await act(async () =>
      root.render(<McpAccessSection {...baseProps} onDisconnect={onDisconnect} />)
    );
    const disconnect = button("Disconnect");
    await act(async () => disconnect.click());
    expect(document.body.textContent).toContain("Disconnect Codex MCP testing?");
    expect(document.body.textContent).toContain("This does not delete tasks");
    await act(async () => button("Keep connected").click());
    expect(onDisconnect).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(disconnect);
  });

  it("retains failed connections and allows retry before announcing success", async () => {
    const onDisconnect = vi
      .fn()
      .mockRejectedValueOnce(new Error("Revocation failed"))
      .mockResolvedValueOnce(undefined);
    await act(async () =>
      root.render(<McpAccessSection {...baseProps} onDisconnect={onDisconnect} />)
    );
    await act(async () => button("Disconnect").click());
    await act(async () => button("Disconnect client").click());
    expect(document.body.textContent).toContain("Codex MCP testing is still connected.");
    expect(container.querySelector('[aria-label="Disconnect Codex MCP testing"]')).not.toBeNull();
    await act(async () => button("Try disconnecting again").click());
    expect(onDisconnect).toHaveBeenNthCalledWith(2, connection);
    expect(container.textContent).toContain("Codex MCP testing disconnected.");
    expect(document.activeElement?.textContent).toBe("AI access");
  });
});
