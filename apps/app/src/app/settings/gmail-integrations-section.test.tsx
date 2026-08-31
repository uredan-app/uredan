// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  GmailIntegrationsSection,
  type GmailIntegrationAccount,
  type GmailIntegrationsSectionProps
} from "./gmail-integrations-section";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const workAccount: GmailIntegrationAccount = {
  id: "gmail-work",
  email: "work@example.com",
  health: "healthy",
  state: null,
  captureGranted: true,
  draftGranted: false,
  captureStatus: "enabled",
  draftPermissionStatus: "not_enabled",
  lastConfirmedAt: "2026-08-30T08:15:00.000Z"
};

const personalAccount: GmailIntegrationAccount = {
  id: "gmail-personal",
  email: "personal@example.com",
  health: "reauthorization_required",
  state: "permission_required",
  captureGranted: true,
  draftGranted: false,
  captureStatus: "reconnect_required",
  draftPermissionStatus: "revoked",
  lastConfirmedAt: "2026-08-29T18:30:00.000Z"
};

const baseProps: GmailIntegrationsSectionProps = {
  enabled: true,
  available: true,
  readOnly: false,
  timeZone: "Europe/Zagreb",
  accounts: [],
  connectionsStatus: "ready",
  onConnect: vi.fn(),
  onAddAccount: vi.fn(),
  onReconnect: vi.fn(),
  onEnableDrafts: vi.fn(),
  onDisconnect: vi.fn()
};

function renderSection(props: Partial<GmailIntegrationsSectionProps> = {}) {
  return renderToStaticMarkup(<GmailIntegrationsSection {...baseProps} {...props} />);
}

function buttonDisabled(html: string, label: string): boolean {
  const host = document.createElement("div");
  host.innerHTML = html;
  return Boolean(
    [...host.querySelectorAll("button")]
      .find((button) => button.textContent?.includes(label))
      ?.hasAttribute("disabled")
  );
}

describe("GmailIntegrationsSection", () => {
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
    document.body.querySelectorAll("[data-base-ui-portal]").forEach((portal) => portal.remove());
  });

  it("renders nothing while the Gmail platform gate is off", () => {
    expect(renderSection({ enabled: false })).toBe("");
  });

  it("keeps first connection explicit, bounded, and separate from draft permission", () => {
    const html = renderSection();

    expect(html).toContain(
      "Current-message capture and reviewed Gmail drafts are independently gated"
    );
    expect(html).toContain("never scans your mailbox or sends email");
    expect(html).toContain("No Gmail accounts connected");
    expect(html).toContain(
      "Current-message capture remains unavailable until its provider and source-link gates pass"
    );
    expect(html).toContain("Draft permission is requested separately");
    expect(html).toContain("Connect Gmail");
    expect(html.match(/viewBox="0 0 120 96"/g)).toHaveLength(1);
  });

  it("shows independent capture and draft states for one verified account", () => {
    const html = renderSection({ accounts: [workAccount] });

    expect(html).toContain("work@example.com");
    expect(html).toContain("Independent Gmail connection");
    expect(html).toContain("Connection health");
    expect(html).toContain("Healthy");
    expect(html).toContain("Granted Gmail capabilities");
    expect(html).toContain("Current-message metadata");
    expect(html).toContain("Create reviewed drafts");
    expect(html).toContain("Last successful provider action");
    expect(html).toContain("not live mailbox sync");
    expect(html).toContain("Current-message capture");
    expect(html).toContain("Gmail draft creation");
    expect(html).toContain("Connected");
    expect(html).toContain("Not enabled");
    expect(html).toContain("manage drafts and send email");
    expect(html).toContain("Uredan uses it only to create a draft after your review");
    expect(html).toContain("Enable draft creation");
    expect(html.match(/viewBox="0 0 120 96"/g)).toHaveLength(1);
  });

  it("names degraded, reauthorization-required, and revoked health without relying on color", () => {
    const degraded = renderSection({
      accounts: [
        {
          ...workAccount,
          health: "degraded",
          state: "needs_attention",
          draftGranted: true,
          draftPermissionStatus: "unavailable"
        }
      ]
    });
    const reauthorization = renderSection({ accounts: [personalAccount] });
    const revoked = renderSection({
      accounts: [{ ...personalAccount, health: "revoked", state: "disconnected" }]
    });

    expect(degraded).toContain("Degraded");
    expect(degraded).toContain("Connector state: needs attention");
    expect(degraded).toContain("Create reviewed drafts");
    expect(degraded).toContain("Granted");
    expect(reauthorization).toContain("Reauthorization required");
    expect(reauthorization).toContain("Connector state: permission required");
    expect(revoked).toContain("Revoked");
    expect(revoked).toContain("Connector state: disconnected");
  });

  it("renders one narrow-safe account selector and recovery actions for many accounts", () => {
    const longEmail =
      "gmail-planning-and-partnerships@a-very-long-example-domain-without-shortcuts.com";
    const html = renderSection({
      accounts: [workAccount, { ...personalAccount, email: longEmail }]
    });

    expect(html).toContain('aria-label="Gmail accounts"');
    expect(html).toContain("Gmail account");
    expect(html).toContain(longEmail);
    expect(html).toContain("min-w-0 truncate");
    expect(html).toContain("md:grid-cols-[15rem_minmax(0,1fr)]");
    expect(html).not.toContain("gmail-work");
    expect(html).not.toContain("gmail-personal");
  });

  it("retains confirmed accounts across loading, refresh errors, read-only, and provider outage states", () => {
    const loading = renderSection({
      accounts: [workAccount],
      connectionsStatus: "loading"
    });
    const error = renderSection({
      accounts: [workAccount],
      connectionsStatus: "error",
      onRetryConnections: vi.fn()
    });
    const readOnly = renderSection({ accounts: [workAccount], readOnly: true });
    const unavailable = renderSection({ accounts: [workAccount], available: false });

    expect(loading).toContain("work@example.com");
    expect(loading).toContain("Loading connected Gmail accounts");
    expect(error).toContain("work@example.com");
    expect(error).toContain("could not be refreshed");
    expect(error).toContain("Try again");
    expect(readOnly).toContain("Disconnect remains available");
    expect(buttonDisabled(readOnly, "Add another account")).toBe(true);
    expect(buttonDisabled(readOnly, "Enable draft creation")).toBe(true);
    expect(buttonDisabled(readOnly, "Disconnect")).toBe(false);
    expect(unavailable).toContain(
      "Existing account details and linked-task provenance stay visible"
    );
    expect(buttonDisabled(unavailable, "Disconnect")).toBe(false);
  });

  it("disables every action for an explicit controller-level disabled state", () => {
    const html = renderSection({
      accounts: [personalAccount],
      disabled: true,
      disabledReason: "Connect to the internet to manage Gmail."
    });

    expect(html).toContain("Connect to the internet to manage Gmail.");
    expect(buttonDisabled(html, "Add another account")).toBe(true);
    expect(buttonDisabled(html, "Reconnect")).toBe(true);
    expect(buttonDisabled(html, "Disconnect")).toBe(true);
  });

  it("switches accounts without guessing and sends account-scoped actions", async () => {
    const onEnableDrafts = vi.fn();
    const onReconnect = vi.fn();

    await act(async () => {
      root.render(
        <GmailIntegrationsSection
          {...baseProps}
          accounts={[workAccount, personalAccount]}
          onEnableDrafts={onEnableDrafts}
          onReconnect={onReconnect}
        />
      );
    });

    const personalChoice = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === personalAccount.email
    );
    expect(personalChoice).toBeDefined();
    await act(async () => personalChoice!.click());

    const reconnect = [...container.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Reconnect"
    );
    const enableDrafts = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Restore draft creation")
    );
    expect(reconnect).toBeDefined();
    expect(enableDrafts).toBeDefined();

    await act(async () => reconnect!.click());
    expect(onReconnect).toHaveBeenCalledWith(personalAccount);
    expect(enableDrafts!.hasAttribute("disabled")).toBe(true);

    const workChoice = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === workAccount.email
    );
    await act(async () => workChoice!.click());
    const enabledAccountDrafts = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Enable draft creation")
    );
    await act(async () => enabledAccountDrafts!.click());
    expect(onEnableDrafts).toHaveBeenCalledWith(workAccount);
  });

  it("honors explicit recovery focus and returns focus after cancelling disconnect", async () => {
    const animationFrame = vi
      .spyOn(globalThis, "requestAnimationFrame")
      .mockImplementation((callback) => {
        callback(0);
        return 1;
      });

    await act(async () => {
      root.render(
        <GmailIntegrationsSection
          {...baseProps}
          accounts={[workAccount]}
          focusRequest={{
            id: "draft-recovery-1",
            target: "enable-drafts",
            accountId: workAccount.id
          }}
        />
      );
    });

    const enableDrafts = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Enable draft creation")
    );
    expect(document.activeElement).toBe(enableDrafts);

    const disconnect = [...container.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Disconnect"
    );
    expect(disconnect).toBeDefined();
    await act(async () => disconnect!.click());

    const keepConnected = [...document.body.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Keep connected"
    );
    expect(keepConnected).toBeDefined();
    await act(async () => {
      keepConnected!.click();
    });
    expect(document.activeElement).toBe(disconnect);

    animationFrame.mockRestore();
  });

  it("keeps disconnect server-authoritative while exposing the selected account", async () => {
    const onDisconnect = vi.fn();
    await act(async () => {
      root.render(
        <GmailIntegrationsSection
          {...baseProps}
          accounts={[workAccount]}
          onDisconnect={onDisconnect}
        />
      );
    });

    const disconnect = [...container.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Disconnect"
    );
    await act(async () => disconnect!.click());
    const confirm = [...document.body.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Disconnect account"
    );
    await act(async () => confirm!.click());
    expect(onDisconnect).toHaveBeenCalledWith(workAccount);

    await act(async () => {
      root.render(
        <GmailIntegrationsSection
          {...baseProps}
          accounts={[workAccount]}
          pendingAction={{ kind: "disconnect", accountId: workAccount.id }}
          onDisconnect={onDisconnect}
        />
      );
    });
    const pending = [...document.body.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Disconnecting…"
    );
    expect(pending?.hasAttribute("disabled")).toBe(true);
    expect(document.body.textContent).toContain("Existing linked tasks and retained provenance");
  });
});
