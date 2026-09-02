import {
  GmailProviderSubjectConnectionResolutionError,
  type GmailIntegrationConnectionRepository
} from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import {
  createGmailCaptureApplicationPort,
  createGmailCaptureConnectionResolver
} from "./gmail-capture-application-server";
import type { GmailCaptureCommitInput } from "./gmail-capture-service";
import type { GmailIntegrationEnvironment } from "./gmail-integration-config";
import { gmailKeyVersion } from "./gmail-secret-envelope";

const ownerId = "11111111-1111-4111-8111-111111111111";
const connectionId = "22222222-2222-4222-8222-222222222222";
const providerSubjectId = "77777777-7777-4777-8777-777777777777";
const taskId = "33333333-3333-4333-8333-333333333333";
const linkId = "44444444-4444-4444-8444-444444444444";
const identity = Buffer.alloc(32, 47);
const credential = Buffer.alloc(32, 43);
const identityVersion = gmailKeyVersion(identity);
const credentialVersion = gmailKeyVersion(credential);

function environment(): GmailIntegrationEnvironment {
  return {
    NEXT_PUBLIC_APP_URL: "https://app.uredan.example",
    UREDAN_GMAIL_PLATFORM_ENABLED: "true",
    UREDAN_GMAIL_ENABLED: "true",
    UREDAN_GMAIL_CAPTURE_ENABLED: "true",
    UREDAN_GMAIL_MODE: "live",
    GOOGLE_GMAIL_OAUTH_CLIENT_ID: "gmail-client.apps.googleusercontent.com",
    GOOGLE_GMAIL_OAUTH_CLIENT_SECRET: "gmail-client-secret-value",
    GOOGLE_GMAIL_ADDON_OAUTH_CLIENT_ID: "gmail-addon.apps.googleusercontent.com",
    UREDAN_GMAIL_CREDENTIAL_ACTIVE_KEY: credentialVersion,
    UREDAN_GMAIL_CREDENTIAL_KEYS: JSON.stringify({
      [credentialVersion]: credential.toString("base64url")
    }),
    UREDAN_GMAIL_IDENTITY_ACTIVE_KEY: identityVersion,
    UREDAN_GMAIL_IDENTITY_KEYS: JSON.stringify({
      [identityVersion]: identity.toString("base64url")
    })
  };
}

function captureInput(): GmailCaptureCommitInput {
  return {
    ownerId,
    connectionId,
    providerSubjectId,
    interactionId: "55555555-5555-4555-8555-555555555555",
    platform: "WEB",
    messageId: "1abc2345def67891",
    threadId: "1abc2345def67890",
    subject: "Launch proposal",
    title: "Follow up",
    replyTo: "owner@example.test",
    rfcMessageId: "<launch@example.test>",
    references: ["<earlier@example.test>"],
    externalUrl: "https://mail.google.com/mail/u/0/?view=pt&th=1abc2345def67890",
    capturedAt: "2026-09-02T10:00:00.000Z",
    providerVersion: "gmail-apps-script-v1",
    destination: { kind: "today" }
  };
}

describe("Gmail capture server composition", () => {
  it("maps a canonical destination into one atomic task/source repository command", async () => {
    const createFromGmailCurrentMessage = vi.fn(async () => ({
      taskId,
      resourceId: "66666666-6666-4666-8666-666666666666",
      linkId,
      connectionId,
      result: "created" as const
    }));
    const application = createGmailCaptureApplicationPort(environment(), {
      billingMode: "disabled",
      profiles: {
        get: vi.fn(async () => ({
          timezone: "Europe/Zagreb",
          trialEndsAt: new Date("2020-01-01T00:00:00.000Z")
        }))
      } as never,
      subscriptions: { getForOwner: vi.fn(async () => null) },
      tasks: { createFromGmailCurrentMessage }
    });

    await expect(application.captureCurrentMessage(captureInput())).resolves.toEqual({
      taskId,
      linkId,
      result: "created",
      destination: { kind: "today" }
    });
    expect(createFromGmailCurrentMessage).toHaveBeenCalledWith(ownerId, {
      interactionId: "55555555-5555-4555-8555-555555555555",
      requestDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
      connectionId,
      providerSubjectId,
      messageId: "1abc2345def67891",
      threadId: "1abc2345def67890",
      subject: "Launch proposal",
      replyTo: "owner@example.test",
      rfcMessageId: "<launch@example.test>",
      references: ["<earlier@example.test>"],
      externalUrl: "https://mail.google.com/mail/u/0/?view=pt&th=1abc2345def67890",
      capturedAt: new Date("2026-09-02T10:00:00.000Z"),
      title: "Follow up",
      notes: null,
      plannedMinutes: null,
      plannedStartMinutes: null,
      plannedDate: "2026-09-02",
      backlogWeekStart: null,
      priority: "none",
      listId: null,
      dueDate: null,
      dueTime: null,
      labelIds: [],
      beforeTaskId: undefined,
      afterTaskId: undefined
    });
  });

  it("maps a repository duplicate to the public already-added result", async () => {
    const application = createGmailCaptureApplicationPort(environment(), {
      billingMode: "disabled",
      profiles: {
        get: vi.fn(async () => ({
          timezone: "Europe/Zagreb",
          trialEndsAt: new Date("2020-01-01T00:00:00.000Z")
        }))
      } as never,
      subscriptions: { getForOwner: vi.fn(async () => null) },
      tasks: {
        createFromGmailCurrentMessage: vi.fn(async () => ({
          taskId,
          resourceId: "66666666-6666-4666-8666-666666666666",
          linkId,
          connectionId,
          result: "already_linked" as const
        }))
      }
    });
    await expect(application.captureCurrentMessage(captureInput())).resolves.toMatchObject({
      result: "already_added"
    });
  });

  it("turns only an exact missing subject into an unconnected account", async () => {
    const missingRepository = {
      resolveConnectionByProviderSubjectHashes: vi.fn(async () => {
        throw new GmailProviderSubjectConnectionResolutionError("not_found");
      })
    } as unknown as GmailIntegrationConnectionRepository;
    await expect(
      createGmailCaptureConnectionResolver(missingRepository).resolveConnectedSubject({
        provider: "gmail",
        providerInstance: "gmail.google.com",
        providerSubjectCandidates: [{ hash: "a".repeat(64), keyVersion: "active-v1" }]
      })
    ).resolves.toBeNull();

    const ambiguousRepository = {
      resolveConnectionByProviderSubjectHashes: vi.fn(async () => {
        throw new GmailProviderSubjectConnectionResolutionError("ambiguous");
      })
    } as unknown as GmailIntegrationConnectionRepository;
    await expect(
      createGmailCaptureConnectionResolver(ambiguousRepository).resolveConnectedSubject({
        provider: "gmail",
        providerInstance: "gmail.google.com",
        providerSubjectCandidates: [{ hash: "a".repeat(64), keyVersion: "active-v1" }]
      })
    ).rejects.toMatchObject({ code: "ambiguous" });
  });
});
