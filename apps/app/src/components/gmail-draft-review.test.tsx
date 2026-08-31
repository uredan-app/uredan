// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  firstGmailDraftErrorField,
  GmailDraftReview,
  type GmailDraftReviewProps,
  type GmailDraftReviewValue
} from "./gmail-draft-review";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const accounts = [
  { id: "gmail-work", email: "work@example.com" },
  { id: "gmail-personal", email: "personal@example.com" }
] as const;

const value: GmailDraftReviewValue = {
  accountId: "gmail-work",
  to: "owner@example.net",
  cc: "reviewer@example.net",
  bcc: "",
  subject: "Re: Weekly review",
  body: "Thanks — I will follow up tomorrow."
};

const baseProps: GmailDraftReviewProps = {
  accounts,
  value,
  status: "editing",
  canCreate: true,
  autoFocus: false,
  onChange: vi.fn(),
  onCreate: vi.fn(),
  onCancel: vi.fn()
};

function renderReview(props: Partial<GmailDraftReviewProps> = {}) {
  return renderToStaticMarkup(<GmailDraftReview {...baseProps} {...props} />);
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

describe("GmailDraftReview", () => {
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

  it("renders the exact editable review fields in the accepted narrow-safe order", () => {
    const html = renderReview();
    const accountIndex = html.indexOf(">Account<");
    const toIndex = html.indexOf(">To<");
    const ccIndex = html.indexOf(">Cc<");
    const bccIndex = html.indexOf(">Bcc<");
    const subjectIndex = html.indexOf(">Subject<");
    const bodyIndex = html.indexOf(">Body<");
    const consequenceIndex = html.indexOf("saves these exact reviewed fields");
    const createIndex = html.lastIndexOf(">Create Gmail draft</button>");

    expect(accountIndex).toBeGreaterThan(-1);
    expect(accountIndex).toBeLessThan(toIndex);
    expect(toIndex).toBeLessThan(ccIndex);
    expect(ccIndex).toBeLessThan(bccIndex);
    expect(bccIndex).toBeLessThan(subjectIndex);
    expect(subjectIndex).toBeLessThan(bodyIndex);
    expect(bodyIndex).toBeLessThan(consequenceIndex);
    expect(consequenceIndex).toBeLessThan(createIndex);
    expect(html).toContain("work@example.com");
    expect(html).toContain('value="owner@example.net"');
    expect(html).toContain('value="Re: Weekly review"');
    expect(html).toContain("Thanks — I will follow up tomorrow.");
    expect(html).toContain("sm:grid-cols-2");
    expect(html).toContain("w-full sm:w-auto");
    expect(html).not.toContain("task notes");
    expect(html).not.toContain("attachments");
  });

  it("locks the bound fields and initiating action while Gmail creation is pending", () => {
    const html = renderReview({ status: "creating" });
    const host = document.createElement("div");
    host.innerHTML = html;

    expect(html).toContain("Creating Gmail draft…");
    expect(
      [...host.querySelectorAll("input, textarea, button")].every((element) =>
        element.hasAttribute("disabled")
      )
    ).toBe(true);
    expect(buttonDisabled(html, "Creating draft…")).toBe(true);
  });

  it("preserves the review and scopes revoked permission to the selected account", () => {
    const html = renderReview({ status: "revoked", onReconnect: vi.fn() });

    expect(html).toContain("Draft permission for work@example.com was revoked");
    expect(html).toContain("separate current-message capture gate is unchanged");
    expect(html).toContain("Restore draft permission");
    expect(html).toContain('value="owner@example.net"');
    expect(buttonDisabled(html, "Create Gmail draft")).toBe(true);
  });

  it("keeps fields after a retryable failure and associates exact validation errors", () => {
    const html = renderReview({
      status: "error",
      errorMessage: "Gmail rejected the reviewed draft.",
      fieldErrors: { to: "Enter at least one valid recipient." },
      focusRequest: { id: "invalid-to", target: "to" }
    });

    expect(html).toContain("Gmail rejected the reviewed draft.");
    expect(html).toContain("Enter at least one valid recipient.");
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('value="owner@example.net"');
    expect(buttonDisabled(html, "Create Gmail draft")).toBe(false);
    expect(firstGmailDraftErrorField({ subject: "Required", to: "Invalid" })).toBe("to");
  });

  it("explains a controller-disabled preview without discarding it", () => {
    const html = renderReview({
      canCreate: false,
      disabled: true,
      disabledReason: "Your planner is read-only.",
      creationBlockedReason: "A current server-backed preview is required."
    });

    expect(html).toContain("Your planner is read-only.");
    expect(html).toContain("A current server-backed preview is required.");
    expect(html).toContain('value="owner@example.net"');
    expect(buttonDisabled(html, "Create Gmail draft")).toBe(true);
  });

  it("uses terminal acknowledged and uncertain outcomes without a second composer", () => {
    const acknowledged = renderReview({ status: "acknowledged", onOpenDraft: vi.fn() });
    const uncertain = renderReview({ status: "uncertain", onCheckDrafts: vi.fn() });
    const acknowledgedFallback = renderReview({
      status: "acknowledged",
      onCheckDrafts: vi.fn()
    });

    expect(acknowledged).toContain("Draft created in Gmail");
    expect(acknowledged).toContain("Open draft");
    expect(acknowledged).toContain("work@example.com");
    expect(acknowledgedFallback).toContain("Open Gmail drafts");
    expect(acknowledged).toContain("The Uredan task was not changed");
    expect(acknowledged).not.toContain(">To<");
    expect(uncertain).toContain("Creation uncertain");
    expect(uncertain).toContain("will not retry this creation automatically");
    expect(uncertain).toContain("avoid a duplicate");
    expect(uncertain).toContain("Check Gmail drafts");
    expect(uncertain).not.toContain("Create Gmail draft");
  });

  it("emits controlled field and create actions without mutating its review", async () => {
    const onChange = vi.fn();
    const onCreate = vi.fn();
    await act(async () => {
      root.render(<GmailDraftReview {...baseProps} onChange={onChange} onCreate={onCreate} />);
    });

    const to = container.querySelector<HTMLInputElement>('input[value="owner@example.net"]');
    expect(to).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        to,
        "new@example.net"
      );
      to!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledWith({ ...value, to: "new@example.net" });

    const create = [...container.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Create Gmail draft"
    );
    await act(async () => create!.click());
    expect(onCreate).toHaveBeenCalledOnce();
  });

  it("honors explicit error focus and returns to Prepare Gmail draft on Cancel and Escape", async () => {
    const animationFrame = vi
      .spyOn(globalThis, "requestAnimationFrame")
      .mockImplementation((callback) => {
        callback(0);
        return 1;
      });
    const trigger = document.createElement("button");
    trigger.textContent = "Prepare Gmail draft";
    document.body.append(trigger);
    const returnFocusRef = { current: trigger };
    const onCancel = vi.fn();

    await act(async () => {
      root.render(
        <GmailDraftReview
          {...baseProps}
          status="error"
          focusRequest={{ id: "focus-to-1", target: "to" }}
          returnFocusRef={returnFocusRef}
          onCancel={onCancel}
        />
      );
    });
    const to = container.querySelector<HTMLInputElement>('input[value="owner@example.net"]');
    expect(document.activeElement).toBe(to);

    const cancel = [...container.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Cancel"
    );
    await act(async () => {
      cancel!.click();
    });
    expect(onCancel).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(trigger);

    const body = container.querySelector("textarea");
    body?.focus();
    await act(async () => {
      body?.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    });
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(trigger);

    trigger.remove();
    animationFrame.mockRestore();
  });

  it("exposes only provider-safe outcome callbacks", async () => {
    const onOpenDraft = vi.fn();
    const onCheckDrafts = vi.fn();

    await act(async () => {
      root.render(
        <GmailDraftReview {...baseProps} status="acknowledged" onOpenDraft={onOpenDraft} />
      );
    });
    const openDraft = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Open draft")
    );
    await act(async () => openDraft!.click());
    expect(onOpenDraft).toHaveBeenCalledOnce();

    await act(async () => {
      root.render(
        <GmailDraftReview {...baseProps} status="uncertain" onCheckDrafts={onCheckDrafts} />
      );
    });
    const checkDrafts = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Check Gmail drafts")
    );
    await act(async () => checkDrafts!.click());
    expect(onCheckDrafts).toHaveBeenCalledOnce();
  });
});
