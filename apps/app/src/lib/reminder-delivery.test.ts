import type * as DbModule from "@uredan/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const deliveryMocks = vi.hoisted(() => ({
  annotateRouteTelemetry: vi.fn(),
  claimDue: vi.fn(),
  getReminderById: vi.fn(),
  releaseDeliveryClaim: vi.fn(),
  recordDelivery: vi.fn(),
  saveReminder: vi.fn(),
  listSubscriptions: vi.fn(),
  deleteSubscription: vi.fn(),
  listSubscriptionStates: vi.fn(),
  recordAttempt: vi.fn(),
  getTaskById: vi.fn(),
  getProfile: vi.fn(),
  getSubscription: vi.fn()
}));

vi.mock("@uredan/db", async (importOriginal) => {
  const original = await importOriginal<typeof DbModule>();
  return {
    ...original,
    createTaskReminderRepository: () => ({
      claimDue: deliveryMocks.claimDue,
      getById: deliveryMocks.getReminderById,
      releaseDeliveryClaim: deliveryMocks.releaseDeliveryClaim,
      recordDelivery: deliveryMocks.recordDelivery,
      save: deliveryMocks.saveReminder
    }),
    createPushSubscriptionRepository: () => ({
      listForOwner: deliveryMocks.listSubscriptions,
      deleteIfUnchanged: deliveryMocks.deleteSubscription
    }),
    createReminderPushDeliveryRepository: () => ({
      listSubscriptionStates: deliveryMocks.listSubscriptionStates,
      recordAttempt: deliveryMocks.recordAttempt
    }),
    createTaskRepository: () => ({
      getById: deliveryMocks.getTaskById
    }),
    createProfileRepository: () => ({
      get: deliveryMocks.getProfile
    }),
    createSubscriptionRepository: () => ({
      getForOwner: deliveryMocks.getSubscription
    })
  };
});

vi.mock("./route-telemetry", () => ({
  annotateRouteTelemetry: deliveryMocks.annotateRouteTelemetry
}));

import { deliverDueReminders } from "./reminder-delivery";
import type { WebPushConfiguration } from "./web-push";

const ownerId = "11111111-1111-4111-8111-111111111111";
const taskId = "22222222-2222-4222-8222-222222222222";
const reminderId = "33333333-3333-4333-8333-333333333333";
const subscriptionId = "44444444-4444-4444-8444-444444444444";
const secondSubscriptionId = "44444444-4444-4444-8444-444444444445";
const claimToken = "55555555-5555-4555-8555-555555555555";
const deliveryKey = `${reminderId}:v1`;
const configuration: WebPushConfiguration = {
  publicKey: "unused-in-this-reconciliation-path",
  privateKey: "unused-in-this-reconciliation-path",
  subject: "mailto:notifications@uredan.example"
};

function dueReminder() {
  return {
    id: reminderId,
    taskId,
    ownerId,
    version: 1,
    scheduleVersion: 1,
    localDate: "2026-07-29",
    localTime: "08:00",
    timezone: "UTC",
    resolvedAt: new Date("2026-07-29T08:00:00.000Z"),
    resolution: "exact" as const,
    status: "scheduled" as const,
    deliveryKey,
    deliveredAt: null,
    suspensionReason: null,
    cancellationReason: null,
    deliveryClaimedAt: new Date("2026-07-29T09:01:00.000Z"),
    deliveryClaimToken: claimToken,
    deliveryAttempts: 2,
    nextDeliveryAttemptAt: null,
    createdAt: new Date("2026-07-29T07:00:00.000Z"),
    updatedAt: new Date("2026-07-29T09:01:00.000Z")
  };
}

function activeSubscription(
  id = subscriptionId,
  endpoint = "https://updates.push.services.mozilla.com/wpush/test"
) {
  return {
    id,
    ownerId,
    endpoint,
    p256dh: "not-used-by-the-injected-sender",
    auth: "not-used-by-the-injected-sender",
    vapidPublicKey: configuration.publicKey,
    expirationTime: null,
    updatedAt: new Date("2026-07-29T07:00:00.000Z")
  };
}

function prepareWritableDelivery(current = dueReminder()) {
  deliveryMocks.claimDue.mockResolvedValue([current]);
  deliveryMocks.getTaskById.mockResolvedValue({ completedAt: null });
  deliveryMocks.getProfile.mockResolvedValue({
    trialEndsAt: new Date("2026-08-01T00:00:00.000Z")
  });
  deliveryMocks.getSubscription.mockResolvedValue(null);
  deliveryMocks.getReminderById.mockResolvedValue(current);
  deliveryMocks.recordAttempt.mockResolvedValue(undefined);
  deliveryMocks.releaseDeliveryClaim.mockResolvedValue(true);
  deliveryMocks.saveReminder.mockResolvedValue({ replayed: false });
}

describe("reminder delivery reconciliation", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    deliveryMocks.claimDue.mockResolvedValue([dueReminder()]);
    deliveryMocks.listSubscriptionStates.mockResolvedValue([]);
    deliveryMocks.recordDelivery.mockResolvedValue({
      replayed: false,
      reminder: { status: "delivered" }
    });
  });

  it("reconciles an accepted push receipt after the retry cutoff instead of expiring it", async () => {
    const acceptedAt = new Date("2026-07-29T08:59:00.000Z");
    deliveryMocks.listSubscriptionStates.mockResolvedValue([
      {
        subscriptionId,
        accepted: true,
        terminal: false,
        acceptedAt,
        terminalAt: null
      }
    ]);
    deliveryMocks.getTaskById.mockResolvedValue(null);

    await expect(
      deliverDueReminders(configuration, {
        now: new Date("2026-07-29T09:01:00.000Z")
      })
    ).resolves.toEqual({
      claimed: 1,
      delivered: 1,
      retried: 0,
      expired: 0,
      suspended: 0,
      removedSubscriptions: 0,
      systemErrors: 0
    });

    expect(deliveryMocks.recordDelivery).toHaveBeenCalledWith(ownerId, reminderId, {
      scheduleVersion: 1,
      claimToken,
      deliveryKey,
      deliveredAt: acceptedAt
    });
    expect(deliveryMocks.saveReminder).not.toHaveBeenCalled();
    expect(deliveryMocks.releaseDeliveryClaim).not.toHaveBeenCalled();
  });

  it("retries and surfaces a systemic provider rejection without expiring the subscription", async () => {
    const current = dueReminder();
    prepareWritableDelivery(current);
    deliveryMocks.listSubscriptions.mockResolvedValue([activeSubscription()]);
    const send = vi.fn().mockResolvedValue({
      ok: false,
      expired: false,
      retryable: false,
      systemError: true,
      status: 401
    });

    await expect(
      deliverDueReminders(configuration, {
        now: new Date("2026-07-29T08:59:00.000Z"),
        send
      })
    ).resolves.toEqual({
      claimed: 1,
      delivered: 0,
      retried: 1,
      expired: 0,
      suspended: 0,
      removedSubscriptions: 0,
      systemErrors: 1
    });

    expect(deliveryMocks.recordAttempt).toHaveBeenCalledWith(ownerId, {
      reminderId,
      deliveryKey,
      subscriptionId,
      attemptedAt: new Date("2026-07-29T08:59:00.000Z"),
      accepted: false,
      terminal: false
    });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ endpoint: expect.any(String) }),
      expect.objectContaining({ deliveryKey }),
      configuration,
      expect.objectContaining({
        now: new Date("2026-07-29T08:59:00.000Z"),
        ttlSeconds: 60
      })
    );
    expect(deliveryMocks.deleteSubscription).not.toHaveBeenCalled();
    expect(deliveryMocks.saveReminder).not.toHaveBeenCalled();
    expect(deliveryMocks.releaseDeliveryClaim).toHaveBeenCalledWith(ownerId, reminderId, {
      scheduleVersion: 1,
      claimToken,
      nextAttemptAt: new Date("2026-07-29T09:04:00.000Z")
    });
  });

  it("records a successful provider handoff with the provider acceptance time", async () => {
    const now = new Date("2026-07-29T08:01:00.000Z");
    prepareWritableDelivery({ ...dueReminder(), deliveryAttempts: 1 });
    deliveryMocks.listSubscriptions.mockResolvedValue([activeSubscription()]);
    const send = vi.fn().mockResolvedValue({
      ok: true,
      expired: false,
      retryable: false,
      systemError: false,
      status: 201
    });

    await expect(deliverDueReminders(configuration, { now, send })).resolves.toEqual({
      claimed: 1,
      delivered: 1,
      retried: 0,
      expired: 0,
      suspended: 0,
      removedSubscriptions: 0,
      systemErrors: 0
    });

    expect(deliveryMocks.annotateRouteTelemetry).toHaveBeenCalledWith({
      idleBatch: false,
      attempted: 1,
      reminderClaimLatenessSeconds: 60
    });
    expect(deliveryMocks.annotateRouteTelemetry).toHaveBeenCalledWith({
      reminderHandoffLatenessSeconds: 60
    });
    expect(deliveryMocks.recordAttempt).toHaveBeenCalledWith(ownerId, {
      reminderId,
      deliveryKey,
      subscriptionId,
      attemptedAt: now,
      accepted: true,
      terminal: false
    });
    expect(deliveryMocks.recordDelivery).toHaveBeenCalledWith(ownerId, reminderId, {
      scheduleVersion: 1,
      claimToken,
      deliveryKey,
      deliveredAt: now
    });
  });

  it("keeps reminders eligible after the stored trial end during alpha", async () => {
    const now = new Date("2026-07-29T08:01:00.000Z");
    prepareWritableDelivery();
    deliveryMocks.getProfile.mockResolvedValue({ trialEndsAt: now });
    deliveryMocks.listSubscriptions.mockResolvedValue([activeSubscription()]);
    const send = vi.fn().mockResolvedValue({
      ok: true,
      expired: false,
      retryable: false,
      systemError: false,
      status: 201
    });

    await expect(deliverDueReminders(configuration, { now, send })).resolves.toMatchObject({
      delivered: 1,
      suspended: 0
    });
    expect(send).toHaveBeenCalledOnce();
  });

  it("retries only the unsettled part of a partially accepted multi-browser delivery", async () => {
    const now = new Date("2026-07-29T08:01:00.000Z");
    prepareWritableDelivery();
    deliveryMocks.listSubscriptions.mockResolvedValue([
      activeSubscription(),
      activeSubscription(
        secondSubscriptionId,
        "https://updates.push.services.mozilla.com/wpush/second"
      )
    ]);
    const send = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        expired: false,
        retryable: false,
        systemError: false,
        status: 201
      })
      .mockResolvedValueOnce({
        ok: false,
        expired: false,
        retryable: true,
        systemError: false,
        status: 503
      });

    await expect(deliverDueReminders(configuration, { now, send })).resolves.toEqual({
      claimed: 1,
      delivered: 0,
      retried: 1,
      expired: 0,
      suspended: 0,
      removedSubscriptions: 0,
      systemErrors: 0
    });

    expect(deliveryMocks.recordAttempt).toHaveBeenCalledTimes(2);
    expect(deliveryMocks.recordDelivery).not.toHaveBeenCalled();
    expect(deliveryMocks.releaseDeliveryClaim).toHaveBeenCalledWith(ownerId, reminderId, {
      scheduleVersion: 1,
      claimToken,
      nextAttemptAt: new Date("2026-07-29T08:06:00.000Z")
    });
  });

  it("removes a terminal provider subscription and expires an undeliverable reminder", async () => {
    const now = new Date("2026-07-29T08:01:00.000Z");
    prepareWritableDelivery();
    deliveryMocks.listSubscriptions.mockResolvedValue([activeSubscription()]);
    deliveryMocks.deleteSubscription.mockResolvedValue(true);
    const send = vi.fn().mockResolvedValue({
      ok: false,
      expired: true,
      retryable: false,
      systemError: false,
      status: 410
    });

    await expect(deliverDueReminders(configuration, { now, send })).resolves.toEqual({
      claimed: 1,
      delivered: 0,
      retried: 0,
      expired: 1,
      suspended: 0,
      removedSubscriptions: 1,
      systemErrors: 0
    });

    expect(deliveryMocks.deleteSubscription).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({ id: subscriptionId })
    );
    expect(deliveryMocks.saveReminder).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        id: reminderId,
        version: 2,
        status: "cancelled",
        cancellationReason: "expired"
      }),
      1,
      { claimToken }
    );
  });

  it("expires a due reminder when the account has no active browser subscriptions", async () => {
    const now = new Date("2026-07-29T08:01:00.000Z");
    prepareWritableDelivery();
    deliveryMocks.listSubscriptions.mockResolvedValue([]);

    await expect(deliverDueReminders(configuration, { now })).resolves.toEqual({
      claimed: 1,
      delivered: 0,
      retried: 0,
      expired: 1,
      suspended: 0,
      removedSubscriptions: 0,
      systemErrors: 0
    });

    expect(deliveryMocks.saveReminder).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({ status: "cancelled", cancellationReason: "expired" }),
      1,
      { claimToken }
    );
  });

  it("suspends a due reminder when its owner profile is missing", async () => {
    const now = new Date("2026-07-29T08:01:00.000Z");
    const current = dueReminder();
    deliveryMocks.claimDue.mockResolvedValue([current]);
    deliveryMocks.getTaskById.mockResolvedValue({ completedAt: null });
    deliveryMocks.getProfile.mockResolvedValue(null);
    deliveryMocks.getSubscription.mockResolvedValue(null);
    deliveryMocks.saveReminder.mockResolvedValue({ replayed: false });

    await expect(deliverDueReminders(configuration, { now })).resolves.toEqual({
      claimed: 1,
      delivered: 0,
      retried: 0,
      expired: 0,
      suspended: 1,
      removedSubscriptions: 0,
      systemErrors: 0
    });

    expect(deliveryMocks.saveReminder).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        version: 2,
        status: "suspended",
        suspensionReason: "read_only"
      }),
      1,
      { claimToken }
    );
    expect(deliveryMocks.listSubscriptions).not.toHaveBeenCalled();
  });

  it("reports an internal persistence failure so the scheduler invocation does not look healthy", async () => {
    deliveryMocks.listSubscriptionStates.mockRejectedValue(new Error("database unavailable"));
    deliveryMocks.releaseDeliveryClaim.mockResolvedValue(true);

    await expect(
      deliverDueReminders(configuration, {
        now: new Date("2026-07-29T09:01:00.000Z")
      })
    ).resolves.toEqual({
      claimed: 1,
      delivered: 0,
      retried: 1,
      expired: 0,
      suspended: 0,
      removedSubscriptions: 0,
      systemErrors: 1
    });

    expect(deliveryMocks.releaseDeliveryClaim).toHaveBeenCalledWith(ownerId, reminderId, {
      scheduleVersion: 1,
      claimToken,
      nextAttemptAt: new Date("2026-07-29T09:06:00.000Z")
    });
  });
});
