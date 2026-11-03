// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { slackCallbackNotification } from "./slack-integrations-controller";
import {
  SlackIntegrationsSection,
  type SlackIntegrationsSectionProps,
  type SlackWorkspace
} from "./slack-integrations-section";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const acme: SlackWorkspace = {
  id: "3c3a4a0e-1f1d-4b55-8c1e-2c0d7b9a1e01",
  workspaceLabel: "Acme",
  organizationInstall: false,
  health: "healthy",
  state: null,
  statusReason: null,
  linkState: "linked",
  grantedCapabilities: ["selected_message_capture"],
  retainedUnusedScopes: [],
  lastSuccessfulAction: "linked",
  lastSuccessfulActionAt: "2026-11-03T09:15:00.000Z"
};

const uninstalled: SlackWorkspace = {
  ...acme,
  id: "8b2f1c4d-5e6a-4b7c-9d8e-0f1a2b3c4d5e",
  workspaceLabel: "Globex Grid",
  organizationInstall: true,
  health: "revoked",
  state: "disconnected",
  statusReason: "app_uninstalled",
  linkState: "revoked",
  grantedCapabilities: []
};

const baseProps: SlackIntegrationsSectionProps = {
  enabled: true,
  available: true,
  readOnly: false,
  timeZone: "Europe/Zagreb",
  workspaces: [],
  connectionsStatus: "ready",
  onInstall: vi.fn(),
  onLink: vi.fn(),
  onReconnect: vi.fn(),
  onDisconnect: vi.fn()
};

function render(props: Partial<SlackIntegrationsSectionProps> = {}) {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(<SlackIntegrationsSection {...baseProps} {...props} />);
  return host;
}

function button(host: ParentNode, label: string) {
  return [...host.querySelectorAll("button")].find((node) => node.textContent?.includes(label));
}

describe("SlackIntegrationsSection", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("renders nothing while the Slack gate is off", () => {
    expect(render({ enabled: false }).textContent).toBe("");
  });

  it("explains capture privacy and offers install and individual link in the empty state", () => {
    const host = render();
    expect(host.querySelector("h2")?.textContent).toBe("Slack");
    expect(host.textContent).toContain(
      "Uredan reads a message only when you choose Add to Uredan."
    );
    expect(host.textContent).toContain("No Slack workspaces connected");
    expect(host.textContent).toContain("nobody can see or change your tasks");
    expect(button(host, "Connect Slack")).toBeDefined();
    expect(button(host, "Link my Slack account")).toBeDefined();
  });

  it("shows health, link state, granted capabilities, and last successful action per workspace", () => {
    const host = render({
      workspaces: [{ ...acme, retainedUnusedScopes: ["chat:write"] }, uninstalled]
    });
    const sections = host.querySelectorAll("li > section");
    expect(sections).toHaveLength(2);
    const [first, second] = [...sections];
    expect(first!.textContent).toContain("Healthy");
    expect(first!.textContent).toContain("Linked to this Uredan account");
    expect(first!.textContent).toContain("Add to Uredan message shortcut");
    expect(first!.textContent).toContain("Slack still lists chat:write");
    expect(first!.querySelector("time")?.getAttribute("dateTime")).toBe(
      acme.lastSuccessfulActionAt
    );
    expect(button(first!, "Reconnect")).toBeUndefined();
    expect(second!.textContent).toContain("Organization-wide installation");
    expect(second!.textContent).toContain("Revoked");
    expect(second!.textContent).toContain("Uredan was removed from this Slack workspace");
    expect(second!.textContent).toContain("Granted capabilitiesNone");
    expect(button(second!, "Reconnect")).toBeDefined();
    expect(button(second!, "Remove")).toBeDefined();
    expect(button(host, "Add another workspace")).toBeDefined();
  });

  it("describes degraded and reauthorization states without relying on color", () => {
    const degraded = render({
      workspaces: [{ ...acme, health: "degraded", state: "permission_required" }]
    });
    expect(degraded.textContent).toContain("Degraded");
    expect(degraded.textContent).toContain("has not granted a permission");
    const reauthorize = render({ workspaces: [{ ...acme, health: "reauthorization_required" }] });
    expect(reauthorize.textContent).toContain("Reauthorization required");
  });

  it("pauses connecting while read-only but keeps disconnect available", () => {
    const host = render({ readOnly: true, workspaces: [{ ...acme, health: "degraded" }] });
    expect(host.textContent).toContain("Disconnect remains available");
    expect(button(host, "Add another workspace")?.hasAttribute("disabled")).toBe(true);
    expect(button(host, "Link my Slack account")?.hasAttribute("disabled")).toBe(true);
    expect(button(host, "Reconnect")?.hasAttribute("disabled")).toBe(true);
    expect(button(host, "Disconnect")?.hasAttribute("disabled")).toBe(false);
  });

  it("announces loading and offers retry after an error", () => {
    expect(
      render({ connectionsStatus: "loading" }).querySelector('[role="status"]')
    ).not.toBeNull();
    const failed = render({ connectionsStatus: "error", onRetryConnections: vi.fn() });
    expect(failed.textContent).toContain("Existing Slack access was not changed.");
    expect(button(failed, "Try again")).toBeDefined();
  });

  it("starts install and link from distinct actions", async () => {
    const onInstall = vi.fn();
    const onLink = vi.fn();
    await act(async () =>
      root.render(<SlackIntegrationsSection {...baseProps} onInstall={onInstall} onLink={onLink} />)
    );
    await act(async () => button(container, "Connect Slack")!.click());
    await act(async () => button(container, "Link my Slack account")!.click());
    expect(onInstall).toHaveBeenCalledTimes(1);
    expect(onLink).toHaveBeenCalledTimes(1);
  });

  it("confirms disconnect, explains the shared installation, and returns focus on cancel", async () => {
    const onDisconnect = vi.fn();
    await act(async () =>
      root.render(
        <SlackIntegrationsSection {...baseProps} workspaces={[acme]} onDisconnect={onDisconnect} />
      )
    );
    const trigger = button(container, "Disconnect")!;
    trigger.focus();
    await act(async () => trigger.click());
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("Disconnect Acme?");
    expect(dialog?.textContent).toContain("Coworkers who linked their own Uredan accounts keep");
    await act(async () => button(dialog!, "Keep connected")!.click());
    await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    expect(onDisconnect).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);

    await act(async () => trigger.click());
    const confirm = button(document.querySelector('[role="dialog"]')!, "Disconnect workspace")!;
    await act(async () => confirm.click());
    expect(onDisconnect).toHaveBeenCalledWith(acme);
  });

  it("focuses the matching workspace heading after a successful callback", async () => {
    await act(async () =>
      root.render(
        <SlackIntegrationsSection
          {...baseProps}
          workspaces={[acme, uninstalled]}
          focusRequest={{ id: "oauth-1", target: "workspace", workspaceId: uninstalled.id }}
        />
      )
    );
    await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    expect(document.activeElement?.textContent).toBe("Globex Grid");
  });

  it("maps every callback outcome to one static, non-identifying message", () => {
    expect(slackCallbackNotification("connected").level).toBe("success");
    expect(slackCallbackNotification("cancelled").level).toBe("info");
    const elsewhere = slackCallbackNotification("bound_elsewhere");
    expect(elsewhere.level).toBe("error");
    expect(elsewhere.message).toContain("another Uredan account");
    expect(slackCallbackNotification("wrong_workspace").message).toContain("same Slack workspace");
    expect(slackCallbackNotification("anything-else").message).toBe(
      "Slack could not be connected."
    );
  });
});
