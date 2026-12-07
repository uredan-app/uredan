import { taskAdvancedReminders } from "@uredan/application";
import {
  AdvancedEntityConflictError,
  createProfileRepository,
  createPushSubscriptionRepository,
  createReminderPushDeliveryRepository,
  createTaskReminderRepository,
  createTaskRepository,
  type TaskReminder
} from "@uredan/db";

import { canonicalReminder, persistedReminder } from "./advanced-task-persistence";
import { annotateRouteTelemetry } from "./route-telemetry";
import { sendWebPush, type WebPushConfiguration } from "./web-push";

const DELIVERY_EXPIRY_MS = 60 * 60_000;
const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000] as const;

type DeliverySummary = {
  claimed: number;
  delivered: number;
  retried: number;
  expired: number;
  suspended: number;
  removedSubscriptions: number;
  systemErrors: number;
};

function requireResult<T>(
  result: Readonly<{ ok: true; value: T }> | Readonly<{ ok: false; error: { message: string } }>
): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

async function saveTransition(
  repository: ReturnType<typeof createTaskReminderRepository>,
  reminder: TaskReminder,
  transition: taskAdvancedReminders.ReminderTransition,
  claimToken: string
) {
  return repository.save(
    reminder.ownerId,
    persistedReminder(transition.reminder),
    reminder.version,
    { claimToken }
  );
}

async function expire(
  repository: ReturnType<typeof createTaskReminderRepository>,
  reminder: TaskReminder,
  claimToken: string
) {
  const transition = requireResult(
    taskAdvancedReminders.expireReminder(canonicalReminder(reminder), {
      expectedVersion: reminder.version,
      idempotencyKey: crypto.randomUUID()
    })
  );
  await saveTransition(repository, reminder, transition, claimToken);
}

export async function deliverDueReminders(
  configuration: WebPushConfiguration,
  options: {
    now?: Date;
    limit?: number;
    send?: typeof sendWebPush;
  } = {}
): Promise<DeliverySummary> {
  const now = options.now ?? new Date();
  const reminderRepository = createTaskReminderRepository();
  const pushRepository = createPushSubscriptionRepository();
  const pushDeliveryRepository = createReminderPushDeliveryRepository();
  const taskRepository = createTaskRepository();
  const profileRepository = createProfileRepository();
  const reminders = await reminderRepository.claimDue(now, {
    claimedAt: now,
    limit: options.limit ?? 10
  });
  const firstClaims = reminders.filter((reminder) => reminder.deliveryAttempts === 1);
  annotateRouteTelemetry({
    idleBatch: reminders.length === 0,
    attempted: reminders.length,
    reminderClaimLatenessSeconds:
      firstClaims.length === 0
        ? undefined
        : Math.max(
            0,
            ...firstClaims.map(({ resolvedAt }) =>
              Math.floor((now.getTime() - resolvedAt.getTime()) / 1_000)
            )
          )
  });
  let maximumHandoffLateness: number | undefined;
  const summary: DeliverySummary = {
    claimed: reminders.length,
    delivered: 0,
    retried: 0,
    expired: 0,
    suspended: 0,
    removedSubscriptions: 0,
    systemErrors: 0
  };

  await Promise.all(
    reminders.map(async (reminder) => {
      if (!reminder.deliveryClaimToken) return;
      const claimToken = reminder.deliveryClaimToken;
      try {
        const age = now.getTime() - reminder.resolvedAt.getTime();
        const priorStates = await pushDeliveryRepository.listSubscriptionStates(
          reminder.ownerId,
          reminder.id,
          reminder.deliveryKey
        );
        const acceptedSubscriptionIds = new Set(
          priorStates.filter(({ accepted }) => accepted).map(({ subscriptionId }) => subscriptionId)
        );
        const terminalSubscriptionIds = new Set(
          priorStates.filter(({ terminal }) => terminal).map(({ subscriptionId }) => subscriptionId)
        );
        let earliestAcceptedAt = priorStates.reduce<Date | null>(
          (earliest, { acceptedAt }) =>
            acceptedAt && (!earliest || acceptedAt < earliest) ? acceptedAt : earliest,
          null
        );
        const task = await taskRepository.getById(reminder.ownerId, reminder.taskId);
        if (!task || task.completedAt || age >= DELIVERY_EXPIRY_MS) {
          if (acceptedSubscriptionIds.size > 0) {
            await reminderRepository.recordDelivery(reminder.ownerId, reminder.id, {
              scheduleVersion: reminder.scheduleVersion,
              claimToken,
              deliveryKey: reminder.deliveryKey,
              deliveredAt: earliestAcceptedAt ?? now
            });
            summary.delivered += 1;
          } else {
            await expire(reminderRepository, reminder, claimToken);
            summary.expired += 1;
          }
          return;
        }

        const profile = await profileRepository.get(reminder.ownerId);
        if (!profile) {
          const transition = requireResult(
            taskAdvancedReminders.suspendReminder(canonicalReminder(reminder), {
              expectedVersion: reminder.version,
              idempotencyKey: crypto.randomUUID()
            })
          );
          await saveTransition(reminderRepository, reminder, transition, claimToken);
          summary.suspended += 1;
          return;
        }

        const current = await reminderRepository.getById(reminder.ownerId, reminder.id);
        if (
          !current ||
          current.status !== "scheduled" ||
          current.scheduleVersion !== reminder.scheduleVersion ||
          current.deliveryClaimToken !== claimToken
        ) {
          return;
        }
        const preparation = taskAdvancedReminders.prepareReminderDelivery(
          canonicalReminder(current),
          { scheduleVersion: current.scheduleVersion, now: now.toISOString() }
        );
        if (preparation.kind !== "deliver") {
          await reminderRepository.releaseDeliveryClaim(reminder.ownerId, reminder.id, {
            scheduleVersion: reminder.scheduleVersion,
            claimToken,
            nextAttemptAt: null
          });
          return;
        }

        const subscriptions = await pushRepository.listForOwner(reminder.ownerId);
        const activeSubscriptions = [];
        for (const candidate of subscriptions) {
          if (
            candidate.vapidPublicKey !== configuration.publicKey ||
            (candidate.expirationTime && candidate.expirationTime <= now)
          ) {
            if (
              await pushRepository.deleteIfUnchanged(candidate.ownerId, {
                id: candidate.id,
                p256dh: candidate.p256dh,
                auth: candidate.auth,
                vapidPublicKey: candidate.vapidPublicKey,
                updatedAt: candidate.updatedAt
              })
            ) {
              summary.removedSubscriptions += 1;
            }
          } else {
            activeSubscriptions.push(candidate);
          }
        }
        const pendingSubscriptions = activeSubscriptions.filter(
          ({ id }) => !acceptedSubscriptionIds.has(id) && !terminalSubscriptionIds.has(id)
        );
        if (activeSubscriptions.length === 0) {
          if (acceptedSubscriptionIds.size > 0) {
            await reminderRepository.recordDelivery(reminder.ownerId, reminder.id, {
              scheduleVersion: reminder.scheduleVersion,
              claimToken,
              deliveryKey: reminder.deliveryKey,
              deliveredAt: earliestAcceptedAt ?? now
            });
            summary.delivered += 1;
          } else {
            await expire(reminderRepository, reminder, claimToken);
            summary.expired += 1;
          }
          return;
        }

        const results = await Promise.all(
          pendingSubscriptions.map(async (candidate) => {
            try {
              const controller = new AbortController();
              const timeout = setTimeout(() => controller.abort(), 10_000);
              try {
                const result = await (options.send ?? sendWebPush)(
                  {
                    endpoint: candidate.endpoint,
                    p256dh: candidate.p256dh,
                    auth: candidate.auth
                  },
                  {
                    taskId: preparation.delivery.taskId,
                    deliveryKey: preparation.delivery.deliveryKey,
                    ...preparation.delivery.notification
                  },
                  configuration,
                  {
                    now,
                    signal: controller.signal,
                    ttlSeconds: Math.max(
                      0,
                      Math.ceil(
                        (reminder.resolvedAt.getTime() + DELIVERY_EXPIRY_MS - now.getTime()) / 1_000
                      )
                    )
                  }
                );
                if (result.ok) {
                  const acceptedAt = options.now?.getTime() ?? Date.now();
                  maximumHandoffLateness = Math.max(
                    maximumHandoffLateness ?? 0,
                    Math.floor((acceptedAt - reminder.resolvedAt.getTime()) / 1_000)
                  );
                }
                return { subscription: candidate, result };
              } finally {
                clearTimeout(timeout);
              }
            } catch {
              return {
                subscription: candidate,
                result: {
                  ok: false,
                  expired: false,
                  retryable: true,
                  systemError: false,
                  status: 0
                }
              };
            }
          })
        );

        const expiredSubscriptionIds = new Set<string>();
        for (const { subscription: candidate, result } of results) {
          await pushDeliveryRepository.recordAttempt(reminder.ownerId, {
            reminderId: reminder.id,
            deliveryKey: reminder.deliveryKey,
            subscriptionId: candidate.id,
            attemptedAt: now,
            accepted: result.ok,
            terminal: result.expired
          });
          if (result.ok) {
            acceptedSubscriptionIds.add(candidate.id);
            if (!earliestAcceptedAt || now < earliestAcceptedAt) earliestAcceptedAt = now;
          }
          if (result.expired) terminalSubscriptionIds.add(candidate.id);
          if (result.systemError) summary.systemErrors += 1;
          if (
            result.expired &&
            (await pushRepository.deleteIfUnchanged(candidate.ownerId, {
              id: candidate.id,
              p256dh: candidate.p256dh,
              auth: candidate.auth,
              vapidPublicKey: candidate.vapidPublicKey,
              updatedAt: candidate.updatedAt
            }))
          ) {
            expiredSubscriptionIds.add(candidate.id);
            summary.removedSubscriptions += 1;
          }
        }
        if (
          acceptedSubscriptionIds.size > 0 &&
          activeSubscriptions.every(
            ({ id }) =>
              expiredSubscriptionIds.has(id) ||
              acceptedSubscriptionIds.has(id) ||
              terminalSubscriptionIds.has(id)
          )
        ) {
          await reminderRepository.recordDelivery(reminder.ownerId, reminder.id, {
            scheduleVersion: reminder.scheduleVersion,
            claimToken,
            deliveryKey: reminder.deliveryKey,
            deliveredAt: earliestAcceptedAt ?? now
          });
          summary.delivered += 1;
          return;
        }
        if (
          acceptedSubscriptionIds.size === 0 &&
          activeSubscriptions.every(
            ({ id }) => expiredSubscriptionIds.has(id) || terminalSubscriptionIds.has(id)
          )
        ) {
          await expire(reminderRepository, reminder, claimToken);
          summary.expired += 1;
          return;
        }

        if (age >= DELIVERY_EXPIRY_MS) {
          if (acceptedSubscriptionIds.size > 0) {
            await reminderRepository.recordDelivery(reminder.ownerId, reminder.id, {
              scheduleVersion: reminder.scheduleVersion,
              claimToken,
              deliveryKey: reminder.deliveryKey,
              deliveredAt: earliestAcceptedAt ?? now
            });
            summary.delivered += 1;
          } else {
            await expire(reminderRepository, reminder, claimToken);
            summary.expired += 1;
          }
          return;
        }
        const retryDelay =
          RETRY_DELAYS_MS[
            Math.min((reminder.deliveryAttempts ?? 1) - 1, RETRY_DELAYS_MS.length - 1)
          ]!;
        await reminderRepository.releaseDeliveryClaim(reminder.ownerId, reminder.id, {
          scheduleVersion: reminder.scheduleVersion,
          claimToken,
          nextAttemptAt: new Date(now.getTime() + retryDelay)
        });
        summary.retried += 1;
      } catch (error) {
        if (!(error instanceof AdvancedEntityConflictError)) {
          summary.systemErrors += 1;
        }
        const retryDelay =
          RETRY_DELAYS_MS[
            Math.min((reminder.deliveryAttempts ?? 1) - 1, RETRY_DELAYS_MS.length - 1)
          ]!;
        if (
          await reminderRepository.releaseDeliveryClaim(reminder.ownerId, reminder.id, {
            scheduleVersion: reminder.scheduleVersion,
            claimToken,
            nextAttemptAt: new Date(now.getTime() + retryDelay)
          })
        ) {
          summary.retried += 1;
        }
      }
    })
  );

  annotateRouteTelemetry({ reminderHandoffLatenessSeconds: maximumHandoffLateness });
  return summary;
}
