import { describe, expect, it, vi } from "vitest";

import type { ApplicationError } from "../src/errors";
import { createGmailCurrentMessageCaptureApplication } from "../src/gmail-capture/service";
import { createTrustedBrowserPrincipal, createTrustedProviderPrincipal } from "../src/principal";

const ownerId = "7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6";
const connectionId = "33f73370-bff2-4c74-b99d-e2dad44fac0f";
const taskId = "fe6961ec-4476-4e37-8a80-43057680d72d";
const linkId = "c3fcd830-05a9-4e95-87ff-a44843101e2e";
const interactionId = "9cf89f4e-0c2e-45e6-b983-d7d58700b632";
const audience = "gmail-addon.apps.googleusercontent.com";
const now = new Date("2026-09-02T09:00:00.000Z");

const request = {
  version: 1 as const,
  interactionId,
  platform: "WEB" as const,
  message: {
    messageId: "message_1",
    threadId: "thread_1",
    subject: "Launch proposal",
    title: "Follow up",
    replyTo: "reply@example.test",
    rfcMessageId: "<message@example.test>",
    references: ["<previous@example.test>"],
    externalUrl: "https://mail.google.com/mail/u/0/?view=pt&th=thread_1&search=all&source=sync&tf=1"
  },
  destination: { kind: "braindump" as const }
};

function providerPrincipal() {
  return createTrustedProviderPrincipal(ownerId, audience, ["tasks:write"]);
}

describe("Gmail current-message capture application", () => {
  it("commits one owner-scoped validated capture with server-owned time and connection", async () => {
    const commit = vi.fn(async () => ({
      taskId,
      linkId,
      result: "created" as const,
      destination: request.destination
    }));
    const application = createGmailCurrentMessageCaptureApplication({
      connectionId,
      clock: () => now,
      entitlements: { canWrite: vi.fn(async () => true) },
      mutations: { commit }
    });

    await expect(application.capture(providerPrincipal(), request)).resolves.toEqual({
      taskId,
      linkId,
      result: "created",
      destination: request.destination
    });
    expect(commit).toHaveBeenCalledWith(ownerId, {
      connectionId,
      request,
      capturedAt: now
    });
  });

  it("rejects browser presentation even for the same owner", async () => {
    const application = createGmailCurrentMessageCaptureApplication({
      connectionId,
      entitlements: { canWrite: vi.fn(async () => true) },
      mutations: { commit: vi.fn() }
    });

    await expect(
      application.capture(createTrustedBrowserPrincipal(ownerId), request)
    ).rejects.toMatchObject({ code: "PERMISSION_DENIED" } satisfies Partial<ApplicationError>);
  });

  it("fails closed before mutation when the owner is read-only or the port is unavailable", async () => {
    const commit = vi.fn();
    const readOnly = createGmailCurrentMessageCaptureApplication({
      connectionId,
      clock: () => now,
      entitlements: { canWrite: vi.fn(async () => false) },
      mutations: { commit }
    });
    await expect(readOnly.capture(providerPrincipal(), request)).rejects.toMatchObject({
      code: "READ_ONLY"
    } satisfies Partial<ApplicationError>);
    expect(commit).not.toHaveBeenCalled();

    const unavailable = createGmailCurrentMessageCaptureApplication({ connectionId });
    await expect(unavailable.capture(providerPrincipal(), request)).rejects.toMatchObject({
      code: "UNAVAILABLE"
    } satisfies Partial<ApplicationError>);
  });
});
