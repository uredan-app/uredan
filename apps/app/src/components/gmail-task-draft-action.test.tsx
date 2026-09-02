// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GmailTaskDraftAction } from "./gmail-task-draft-action";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const task = {
  taskId: "11111111-1111-4111-8111-111111111111",
  taskVersion: 3,
  suggestedSubject: "Prepare weekly review"
} as const;
const connectionId = "22222222-2222-4222-8222-222222222222";
const previewDigest = "a".repeat(64);
const contentDigest = "b".repeat(64);

function jsonResponse(body: unknown, init?: ResponseInit): Response {
  return Response.json(body, init);
}

function accountState(
  overrides: Partial<{
    enabled: boolean;
    available: boolean;
    draftRolloutEnabled: boolean;
    health: "healthy" | "degraded" | "reauthorization_required" | "revoked";
    state:
      | "connecting"
      | "syncing"
      | "stale"
      | "paused"
      | "needs_attention"
      | "permission_required"
      | "disconnected"
      | null;
    draftGranted: boolean;
    label: string;
    captureEnabled: boolean;
  }> = {}
) {
  return {
    enabled: overrides.enabled ?? true,
    available: overrides.available ?? true,
    readOnly: false,
    captureEnabled: overrides.captureEnabled ?? false,
    draftRolloutEnabled: overrides.draftRolloutEnabled ?? true,
    accounts: [
      {
        id: connectionId,
        provider: "gmail",
        label: overrides.label ?? "owner@example.com",
        health: overrides.health ?? "healthy",
        state: overrides.state ?? null,
        statusReason: null,
        captureGranted: true,
        draftGranted: overrides.draftGranted ?? true,
        lastSuccessfulProviderActionAt: "2026-08-30T08:00:00.000Z"
      }
    ]
  };
}

function preview(
  fields: {
    to: string[];
    cc: string[];
    bcc: string[];
    subject: string;
    body: string;
  },
  accountLabel = "owner@example.com",
  association: { kind: "new_message" } | { kind: "retained_thread" } = {
    kind: "new_message"
  }
) {
  return {
    provider: "gmail",
    accountLabel,
    taskId: task.taskId,
    taskVersion: task.taskVersion,
    connectionId,
    connectionGrantRevision: 4,
    association,
    fields,
    previewRevision: 1,
    previewDigest,
    contentDigest
  };
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function button(container: HTMLElement, label: string): HTMLButtonElement {
  const target = [...container.querySelectorAll("button")].find(
    (candidate) => candidate.textContent?.trim() === label
  );
  if (!(target instanceof HTMLButtonElement)) throw new Error(`Missing button: ${label}`);
  return target;
}

function type(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("GmailTaskDraftAction", () => {
  let container: HTMLDivElement;
  let root: Root;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.querySelectorAll("[data-base-ui-portal]").forEach((portal) => portal.remove());
    document.body
      .querySelectorAll('form[action*="/api/integrations/gmail/accounts/"]')
      .forEach((form) => form.remove());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("does not query or render Gmail actions in the mock planner", async () => {
    await act(async () => {
      root.render(<GmailTaskDraftAction {...task} mode="mock" online={true} readOnly={false} />);
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(container.textContent).toBe("");
  });

  it("keeps the account request alive across its loading render and exposes connected recovery", async () => {
    let resolveAccounts!: (response: Response) => void;
    let requestSignal: AbortSignal | undefined;
    fetchMock.mockImplementationOnce((_url, init?: RequestInit) => {
      requestSignal = init?.signal ?? undefined;
      return new Promise<Response>((resolve) => {
        resolveAccounts = resolve;
      });
    });
    await act(async () => {
      root.render(<GmailTaskDraftAction {...task} mode="live" online={true} readOnly={false} />);
    });
    expect(container.textContent).toBe("");
    expect(requestSignal?.aborted).toBe(false);
    await act(async () => {
      resolveAccounts(jsonResponse(accountState({ health: "degraded" })));
    });

    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      "/api/integrations/gmail/accounts",
      expect.objectContaining({ cache: "no-store", credentials: "same-origin" })
    );
    expect(container.querySelector("[data-prepare-gmail-draft]")).not.toBeNull();
    await act(async () => button(container, "Prepare Gmail draft").click());
    expect(container.textContent).toContain("Connection health: Degraded");
    expect(container.textContent).toContain("Review account in Settings");
  });

  it("renders an accessible initial discovery error and retries explicitly", async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(jsonResponse(accountState()));
    await act(async () => {
      root.render(<GmailTaskDraftAction {...task} mode="live" online={true} readOnly={false} />);
    });
    await settle();

    expect(container.querySelector('[data-gmail-task-draft-state="error"]')).not.toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "Gmail draft availability could not be refreshed."
    );
    const retry = button(container, "Try again");
    expect(retry.disabled).toBe(false);
    await act(async () => {
      retry.click();
    });
    await settle();

    expect(container.textContent).toContain("Prepare Gmail draft");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps the initial discovery error visible offline and disables retry", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    await act(async () => {
      root.render(<GmailTaskDraftAction {...task} mode="live" online={true} readOnly={false} />);
    });
    await settle();

    await act(async () => {
      root.render(<GmailTaskDraftAction {...task} mode="live" online={false} readOnly={false} />);
    });

    const retry = button(container, "Try again");
    expect(retry.disabled).toBe(true);
    expect(retry.getAttribute("aria-describedby")).not.toBeNull();
    expect(container.textContent).toContain("Gmail draft availability could not be refreshed.");
    expect(container.textContent).toContain("Reconnect to retry Gmail draft availability.");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("explains and starts incremental draft permission only after explicit account-scoped action", async () => {
    const requestSubmit = vi
      .spyOn(HTMLFormElement.prototype, "requestSubmit")
      .mockImplementation(() => undefined);
    fetchMock.mockResolvedValueOnce(jsonResponse(accountState({ draftGranted: false })));

    await act(async () => {
      root.render(<GmailTaskDraftAction {...task} mode="live" online={true} readOnly={false} />);
    });
    await settle();
    expect(requestSubmit).not.toHaveBeenCalled();

    await act(async () => button(container, "Prepare Gmail draft").click());
    expect(container.textContent).toContain("Google classifies gmail.compose as restricted");
    expect(container.textContent).toContain("manage drafts and send email");
    expect(container.textContent).toContain("owner@example.com");
    expect(container.textContent).toContain("Gmail draft permission: Not granted");
    expect(requestSubmit).not.toHaveBeenCalled();

    await act(async () => button(container, "Enable draft creation").click());
    expect(requestSubmit).toHaveBeenCalledOnce();
    const submittedForm = requestSubmit.mock.instances[0];
    expect(submittedForm).toBeInstanceOf(HTMLFormElement);
    expect((submittedForm as HTMLFormElement).method.toLowerCase()).toBe("post");
    expect((submittedForm as HTMLFormElement).action).toMatch(
      new RegExp(`/api/integrations/gmail/accounts/${connectionId}/draft-permission$`)
    );
  });

  it("does not guess among several accounts before the incremental permission handoff", async () => {
    const secondConnectionId = "77777777-7777-4777-8777-777777777777";
    const state = accountState({ draftGranted: false });
    state.accounts.push({
      ...state.accounts[0]!,
      id: secondConnectionId,
      label: "second@example.com"
    });
    const requestSubmit = vi
      .spyOn(HTMLFormElement.prototype, "requestSubmit")
      .mockImplementation(() => undefined);
    fetchMock.mockResolvedValueOnce(jsonResponse(state));

    await act(async () => {
      root.render(<GmailTaskDraftAction {...task} mode="live" online={true} readOnly={false} />);
    });
    await settle();
    await act(async () => button(container, "Prepare Gmail draft").click());

    expect(container.textContent).toContain("Choose the exact Gmail account");
    expect(container.textContent).not.toContain("Gmail draft permission: Not granted");
    expect(requestSubmit).not.toHaveBeenCalled();

    const accountTrigger = button(container, "Choose a Gmail account");
    await act(async () => accountTrigger.click());
    const secondOption = [...document.body.querySelectorAll('[role="option"]')].find((option) =>
      option.textContent?.includes("second@example.com")
    );
    expect(secondOption).toBeDefined();
    await act(async () => {
      secondOption!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      secondOption!.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
      secondOption!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container.textContent).toContain("second@example.com");
    await act(async () => button(container, "Enable draft creation").click());
    const submittedForm = requestSubmit.mock.instances[0] as HTMLFormElement;
    expect(submittedForm.action).toMatch(
      new RegExp(`/api/integrations/gmail/accounts/${secondConnectionId}/draft-permission$`)
    );
  });

  it("lets a base-only account request draft permission when another account is already ready", async () => {
    const baseOnlyConnectionId = "77777777-7777-4777-8777-777777777777";
    const state = accountState();
    state.accounts.push({
      ...state.accounts[0]!,
      id: baseOnlyConnectionId,
      label: "base-only@example.com",
      draftGranted: false
    });
    const requestSubmit = vi
      .spyOn(HTMLFormElement.prototype, "requestSubmit")
      .mockImplementation(() => undefined);
    fetchMock.mockResolvedValueOnce(jsonResponse(state));

    await act(async () => {
      root.render(<GmailTaskDraftAction {...task} mode="live" online={true} readOnly={false} />);
    });
    await settle();
    await act(async () => button(container, "Prepare Gmail draft").click());

    expect(container.textContent).toContain("Choose Gmail account");
    expect(container.textContent).toContain("Choose the exact Gmail account");
    expect(container.textContent).not.toContain("Google classifies gmail.compose as restricted");

    const accountTrigger = button(container, "Choose a Gmail account");
    await act(async () => accountTrigger.click());
    expect(document.body.textContent).toContain("owner@example.com");
    expect(document.body.textContent).toContain("base-only@example.com");
    const readyOption = [...document.body.querySelectorAll('[role="option"]')].find((option) =>
      option.textContent?.includes("owner@example.com")
    );
    expect(readyOption).toBeDefined();
    await act(async () => {
      readyOption!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      readyOption!.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
      readyOption!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.textContent).toContain("Gmail draft permission: Granted");
    await act(async () => button(container, "Continue to review").click());
    expect(container.textContent).toContain("Review Gmail draft");
    expect(container.textContent).toContain("owner@example.com");

    await act(async () => button(container, "Cancel").click());
    await act(async () => button(container, "Prepare Gmail draft").click());
    await act(async () => button(container, "Choose a Gmail account").click());
    const baseOnlyOption = [...document.body.querySelectorAll('[role="option"]')].find((option) =>
      option.textContent?.includes("base-only@example.com")
    );
    expect(baseOnlyOption).toBeDefined();
    await act(async () => {
      baseOnlyOption!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      baseOnlyOption!.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
      baseOnlyOption!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container.textContent).toContain("Gmail draft permission: Not granted");
    expect(container.textContent).toContain("manage drafts and send email");
    await act(async () => button(container, "Enable draft creation").click());
    const submittedForm = requestSubmit.mock.instances[0] as HTMLFormElement;
    expect(submittedForm.action).toMatch(
      new RegExp(`/api/integrations/gmail/accounts/${baseOnlyConnectionId}/draft-permission$`)
    );
  });

  it("focuses the explicit permission action and returns to its task-detail invoker on cancel", async () => {
    const frames: FrameRequestCallback[] = [];
    const animationFrame = vi
      .spyOn(globalThis, "requestAnimationFrame")
      .mockImplementation((callback) => {
        frames.push(callback);
        return frames.length;
      });
    fetchMock.mockResolvedValueOnce(jsonResponse(accountState({ draftGranted: false })));

    await act(async () => {
      root.render(<GmailTaskDraftAction {...task} mode="live" online={true} readOnly={false} />);
    });
    await settle();
    const prepare = button(container, "Prepare Gmail draft");
    await act(async () => prepare.click());
    await act(async () => frames.splice(0).forEach((callback) => callback(0)));
    expect(document.activeElement).toBe(button(container, "Enable draft creation"));

    await act(async () => button(container, "Cancel").click());
    await act(async () => frames.splice(0).forEach((callback) => callback(0)));
    expect(document.activeElement).toBe(button(container, "Prepare Gmail draft"));
    animationFrame.mockRestore();
  });

  it("previews exact new-message fields and explicitly creates the unchanged reviewed draft", async () => {
    const fields = {
      to: ["recipient@example.net"],
      cc: [],
      bcc: [],
      subject: task.suggestedSubject,
      body: ""
    };
    fetchMock
      .mockResolvedValueOnce(jsonResponse(accountState({ captureEnabled: true })))
      .mockResolvedValueOnce(jsonResponse(preview(fields)))
      .mockResolvedValueOnce(
        jsonResponse({
          taskId: task.taskId,
          idempotencyKey: "33333333-3333-4333-8333-333333333333",
          status: "provider_acknowledged",
          receipt: { status: "provider_acknowledged", externalUrl: null }
        })
      );

    vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue(
      "33333333-3333-4333-8333-333333333333"
    );
    await act(async () => {
      root.render(<GmailTaskDraftAction {...task} mode="live" online={true} readOnly={false} />);
    });
    await settle();
    await act(async () => button(container, "Prepare Gmail draft").click());

    expect(container.textContent).toContain("Review Gmail draft");
    expect(container.textContent).toContain("owner@example.com");
    const to = [...container.querySelectorAll("input")].find((input) =>
      input.getAttribute("aria-describedby")?.includes("recipient-help")
    );
    expect(to).toBeInstanceOf(HTMLInputElement);
    await act(async () => type(to as HTMLInputElement, "recipient@example.net"));
    await act(async () => button(container, "Create Gmail draft").click());
    await settle();

    const previewCall = fetchMock.mock.calls[1] as [string, RequestInit];
    const createCall = fetchMock.mock.calls[2] as [string, RequestInit];
    expect(previewCall[0]).toBe(`/api/task-system/tasks/${task.taskId}/external-draft/preview`);
    expect(JSON.parse(String(previewCall[1].body))).toEqual({
      taskVersion: task.taskVersion,
      connectionId,
      association: { kind: "new_message" },
      fields
    });
    expect(createCall[0]).toBe(`/api/task-system/tasks/${task.taskId}/external-draft`);
    expect(JSON.parse(String(createCall[1].body))).toEqual({
      taskVersion: task.taskVersion,
      connectionId,
      connectionGrantRevision: 4,
      association: { kind: "new_message" },
      fields,
      previewRevision: 1,
      previewDigest,
      confirmed: true,
      idempotencyKey: "33333333-3333-4333-8333-333333333333"
    });
    expect(container.textContent).toContain("Draft created in Gmail");
    expect(container.textContent).toContain("The Uredan task was not changed");
  });

  it("defaults the exact captured account to a reviewed retained-thread draft", async () => {
    const fields = {
      to: ["recipient@example.net"],
      cc: [],
      bcc: [],
      subject: task.suggestedSubject,
      body: ""
    };
    fetchMock
      .mockResolvedValueOnce(jsonResponse(accountState()))
      .mockResolvedValueOnce(
        jsonResponse(preview(fields, "owner@example.com", { kind: "retained_thread" }))
      )
      .mockResolvedValueOnce(
        jsonResponse({
          taskId: task.taskId,
          idempotencyKey: "73333333-3333-4333-8333-333333333333",
          status: "provider_acknowledged",
          receipt: { status: "provider_acknowledged", externalUrl: null }
        })
      );
    vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue(
      "73333333-3333-4333-8333-333333333333"
    );

    await act(async () => {
      root.render(
        <GmailTaskDraftAction
          {...task}
          mode="live"
          online={true}
          readOnly={false}
          retainedThreadAccountLabel="owner@example.com"
        />
      );
    });
    await settle();
    await act(async () => button(container, "Prepare Gmail draft").click());
    expect(container.textContent).toContain("Reply in the captured Gmail thread");
    const associationToggle = container.querySelector('input[type="checkbox"]');
    expect(associationToggle).toBeInstanceOf(HTMLInputElement);
    expect((associationToggle as HTMLInputElement).checked).toBe(true);
    const to = [...container.querySelectorAll("input")].find((input) =>
      input.getAttribute("aria-describedby")?.includes("recipient-help")
    )!;
    await act(async () => type(to, "recipient@example.net"));
    await act(async () => button(container, "Create Gmail draft").click());
    await settle();

    const previewCall = fetchMock.mock.calls[1] as [string, RequestInit];
    const createCall = fetchMock.mock.calls[2] as [string, RequestInit];
    expect(JSON.parse(String(previewCall[1].body))).toMatchObject({
      connectionId,
      association: { kind: "retained_thread" }
    });
    expect(JSON.parse(String(createCall[1].body))).toMatchObject({
      connectionId,
      association: { kind: "retained_thread" }
    });
  });

  it("refuses a server preview that does not match the selected account", async () => {
    const fields = {
      to: ["recipient@example.net"],
      cc: [],
      bcc: [],
      subject: task.suggestedSubject,
      body: ""
    };
    fetchMock
      .mockResolvedValueOnce(jsonResponse(accountState()))
      .mockResolvedValueOnce(jsonResponse(preview(fields, "different@example.com")));
    vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue(
      "88888888-8888-4888-8888-888888888888"
    );

    await act(async () => {
      root.render(<GmailTaskDraftAction {...task} mode="live" online={true} readOnly={false} />);
    });
    await settle();
    await act(async () => button(container, "Prepare Gmail draft").click());
    const to = [...container.querySelectorAll("input")].find((input) =>
      input.getAttribute("aria-describedby")?.includes("recipient-help")
    )!;
    await act(async () => type(to, "recipient@example.net"));
    await act(async () => button(container, "Create Gmail draft").click());
    await settle();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain("Gmail could not create this draft");
    expect(
      [...container.querySelectorAll("input")].some(
        (input) => input.value === "recipient@example.net"
      )
    ).toBe(true);
  });

  it("does not render or open a provider draft URL outside the exact Gmail host", async () => {
    const fields = {
      to: ["recipient@example.net"],
      cc: [],
      bcc: [],
      subject: task.suggestedSubject,
      body: ""
    };
    const key = "99999999-9999-4999-8999-999999999999";
    fetchMock
      .mockResolvedValueOnce(jsonResponse(accountState()))
      .mockResolvedValueOnce(jsonResponse(preview(fields)))
      .mockResolvedValueOnce(
        jsonResponse({
          taskId: task.taskId,
          idempotencyKey: key,
          status: "provider_acknowledged",
          receipt: {
            status: "provider_acknowledged",
            externalUrl: "https://example.com/drafts/provider-owned"
          }
        })
      );
    vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue(key);
    const open = vi.spyOn(window, "open").mockImplementation(() => null);

    await act(async () => {
      root.render(<GmailTaskDraftAction {...task} mode="live" online={true} readOnly={false} />);
    });
    await settle();
    await act(async () => button(container, "Prepare Gmail draft").click());
    const to = [...container.querySelectorAll("input")].find((input) =>
      input.getAttribute("aria-describedby")?.includes("recipient-help")
    )!;
    await act(async () => type(to, "recipient@example.net"));
    await act(async () => button(container, "Create Gmail draft").click());
    await settle();

    expect(container.textContent).toContain("Creation uncertain");
    expect(container.textContent).not.toContain("Open draft");
    expect(open).not.toHaveBeenCalled();
  });

  it("reuses the browser idempotency key after a proven pre-dispatch rejection", async () => {
    const fields = {
      to: ["recipient@example.net"],
      cc: [],
      bcc: [],
      subject: task.suggestedSubject,
      body: ""
    };
    const key = "44444444-4444-4444-8444-444444444444";
    fetchMock
      .mockResolvedValueOnce(jsonResponse(accountState()))
      .mockResolvedValueOnce(jsonResponse(preview(fields)))
      .mockResolvedValueOnce(
        jsonResponse({
          taskId: task.taskId,
          idempotencyKey: key,
          status: "retryable_before_dispatch",
          receipt: null
        })
      )
      .mockResolvedValueOnce(jsonResponse(preview(fields)))
      .mockResolvedValueOnce(
        jsonResponse({
          taskId: task.taskId,
          idempotencyKey: key,
          status: "provider_acknowledged",
          receipt: { status: "provider_acknowledged", externalUrl: null }
        })
      );
    vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue(key);

    await act(async () => {
      root.render(<GmailTaskDraftAction {...task} mode="live" online={true} readOnly={false} />);
    });
    await settle();
    await act(async () => button(container, "Prepare Gmail draft").click());
    const to = [...container.querySelectorAll("input")].find((input) =>
      input.getAttribute("aria-describedby")?.includes("recipient-help")
    )!;
    await act(async () => type(to, "recipient@example.net"));
    await act(async () => button(container, "Create Gmail draft").click());
    await settle();
    expect(container.textContent).toContain("rejected this request before creating a draft");

    await act(async () => button(container, "Create Gmail draft").click());
    await settle();
    const firstCreate = JSON.parse(
      String((fetchMock.mock.calls[2] as [string, RequestInit])[1].body)
    );
    const secondCreate = JSON.parse(
      String((fetchMock.mock.calls[4] as [string, RequestInit])[1].body)
    );
    expect(firstCreate.idempotencyKey).toBe(key);
    expect(secondCreate.idempotencyKey).toBe(key);
    expect(container.textContent).toContain("Draft created in Gmail");
  });

  it("preserves reviewed fields when draft permission is revoked before preview", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(accountState()))
      .mockResolvedValueOnce(
        jsonResponse(
          { error: "The request does not have task permission.", code: "insufficient_scope" },
          { status: 403 }
        )
      );
    vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue(
      "66666666-6666-4666-8666-666666666666"
    );

    await act(async () => {
      root.render(<GmailTaskDraftAction {...task} mode="live" online={true} readOnly={false} />);
    });
    await settle();
    await act(async () => button(container, "Prepare Gmail draft").click());
    const to = [...container.querySelectorAll("input")].find((input) =>
      input.getAttribute("aria-describedby")?.includes("recipient-help")
    )!;
    await act(async () => type(to, "recipient@example.net"));
    await act(async () => button(container, "Create Gmail draft").click());
    await settle();

    expect(container.textContent).toContain("Draft permission for owner@example.com was revoked");
    expect(container.textContent).toContain("Restore draft permission");
    expect(to.value).toBe("recipient@example.net");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("treats a lost create response as uncertain and disables mutation when read only", async () => {
    const fields = {
      to: ["recipient@example.net"],
      cc: [],
      bcc: [],
      subject: task.suggestedSubject,
      body: ""
    };
    fetchMock
      .mockResolvedValueOnce(jsonResponse(accountState()))
      .mockResolvedValueOnce(jsonResponse(preview(fields)))
      .mockRejectedValueOnce(new TypeError("network response lost"));
    vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue(
      "55555555-5555-4555-8555-555555555555"
    );

    await act(async () => {
      root.render(<GmailTaskDraftAction {...task} mode="live" online={true} readOnly={false} />);
    });
    await settle();
    await act(async () => button(container, "Prepare Gmail draft").click());
    const to = [...container.querySelectorAll("input")].find((input) =>
      input.getAttribute("aria-describedby")?.includes("recipient-help")
    )!;
    await act(async () => type(to, "recipient@example.net"));
    await act(async () => button(container, "Create Gmail draft").click());
    await settle();

    expect(container.textContent).toContain("Creation uncertain");
    expect(container.textContent).toContain("will not retry this creation automatically");
    expect(container.textContent).toContain("owner@example.com");
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    expect(
      [...container.querySelectorAll("button")].some(
        (candidate) => candidate.textContent?.trim() === "Check Gmail drafts"
      )
    ).toBe(false);
    expect(open).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(jsonResponse(accountState()));
    await act(async () => {
      root.render(<GmailTaskDraftAction {...task} mode="live" online={true} readOnly={true} />);
    });
    const done = button(container, "Done");
    await act(async () => done.click());
    expect(button(container, "Prepare Gmail draft").disabled).toBe(true);
    expect(container.textContent).toContain("unavailable while your planner is read-only");
  });
});
