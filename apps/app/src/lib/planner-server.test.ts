import type * as DbModule from "@uredan/db";
import type { Profile, Subscription, TaskView } from "@uredan/db";
import { TRIAL_DURATION_MS } from "@uredan/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as RuntimeModule from "./runtime";

const repositoryMocks = vi.hoisted(() => ({
  ensureWithTrial: vi.fn(),
  getPlannerRangePage: vi.fn(),
  getChecklistParents: vi.fn(),
  getChecklistProgress: vi.fn(),
  getChecklistItems: vi.fn(),
  getLabelsForTasks: vi.fn(),
  getRecurrenceStatuses: vi.fn(),
  getRecurrencePreviewSources: vi.fn(),
  getRemindersForTasks: vi.fn(),
  getAttachmentPreviews: vi.fn(),
  getStatusesForTasks: vi.fn(),
  getWorkSessionsForTasks: vi.fn(),
  getSubscription: vi.fn(),
  reconcileReadOnlyReminders: vi.fn(),
  rolloverIncompleteTasks: vi.fn()
}));

const runtimeMocks = vi.hoisted(() => ({
  getBillingMode: vi.fn(),
  getViewerSession: vi.fn(),
  isMockAuthMode: vi.fn()
}));

vi.mock("@uredan/db", async (importOriginal) => {
  const original = await importOriginal<typeof DbModule>();
  return {
    ...original,
    createProfileRepository: () => ({
      ensureWithTrial: repositoryMocks.ensureWithTrial,
      rolloverIncompleteTasks: repositoryMocks.rolloverIncompleteTasks
    }),
    createSubscriptionRepository: () => ({
      getForOwner: repositoryMocks.getSubscription
    }),
    createTaskRepository: () => ({
      getPlannerRangePage: repositoryMocks.getPlannerRangePage
    }),
    createTaskChecklistRepository: () => ({
      getParentsForLinkedTasks: repositoryMocks.getChecklistParents,
      listForTasks: repositoryMocks.getChecklistItems,
      listProgressForTasks: repositoryMocks.getChecklistProgress
    }),
    createTaskLabelRepository: () => ({
      listForTasks: repositoryMocks.getLabelsForTasks
    }),
    createTaskRecurrenceRepository: () => ({
      getStatusesByTasks: repositoryMocks.getRecurrenceStatuses,
      getPreviewSourcesByTasks: repositoryMocks.getRecurrencePreviewSources
    }),
    createTaskReminderRepository: () => ({
      listForTasks: repositoryMocks.getRemindersForTasks,
      reconcileReadOnly: repositoryMocks.reconcileReadOnlyReminders
    }),
    createTaskAttachmentRepository: () => ({
      listPreviewsForTasks: repositoryMocks.getAttachmentPreviews
    }),
    createTaskStatusRepository: () => ({
      getForTasks: repositoryMocks.getStatusesForTasks
    }),
    createTaskWorkSessionRepository: () => ({
      listForTasks: repositoryMocks.getWorkSessionsForTasks
    })
  };
});

vi.mock("./runtime", async (importOriginal) => {
  const original = await importOriginal<typeof RuntimeModule>();
  return {
    ...original,
    getBillingMode: runtimeMocks.getBillingMode,
    getViewerSession: runtimeMocks.getViewerSession,
    isMockAuthMode: runtimeMocks.isMockAuthMode
  };
});

import { TEST_NOW_HEADER } from "./clock";
import {
  getReadablePlannerContext,
  getWritablePlannerContext,
  loadActivePlannerRangePage,
  loadPlanner,
  loadPlannerShell,
  localDate,
  PlannerReadOnlyError,
  serializeSyncTasksWithMetadata
} from "./planner-server";
import { syncTaskSchema } from "./planner-sync-protocol";

const ownerId = "01980000-0000-7000-8000-000000000001";
const taskId = "01980000-0000-7000-8000-000000000101";
const trialStartedAt = new Date("2026-07-27T12:00:00.000Z");
const trialEndsAt = new Date(trialStartedAt.getTime() + TRIAL_DURATION_MS);

let profile: Profile;
let subscription: Subscription | null;

function requestHeaders(now: Date, extra: HeadersInit = {}): Headers {
  return new Headers({
    [TEST_NOW_HEADER]: now.toISOString(),
    ...Object.fromEntries(new Headers(extra))
  });
}

function subscriptionRecord(
  providerStatus: string,
  overrides: Partial<Subscription> = {}
): Subscription {
  return {
    ownerId,
    stripeCustomerId: "cus_test",
    stripeSubscriptionId: "sub_test",
    plan: "weekly_eur",
    providerStatus,
    currentPeriodEnd: new Date("2026-08-27T12:00:00.000Z"),
    cancelAtPeriodEnd: false,
    pastDueSince: null,
    createdAt: trialStartedAt,
    updatedAt: trialStartedAt,
    ...overrides
  };
}

function setTrial(startedAt: Date | null, endsAt: Date | null): void {
  profile = {
    ...profile,
    trialStartedAt: startedAt,
    trialEndsAt: endsAt
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  profile = {
    userId: ownerId,
    timezone: "UTC",
    locale: "en",
    colorMode: null,
    visualTheme: null,
    workingHoursStartMinutes: null,
    workingHoursEndMinutes: null,
    planningIncrementMinutes: null,
    dailyCapacityMinutes: null,
    automaticDurationEnabled: true,
    plannerQuickLinks: null,
    weeklyReviewCompletedWeekStart: null,
    trialStartedAt: null,
    trialEndsAt: null,
    rolloverCheckpoint: null,
    createdAt: trialStartedAt,
    updatedAt: trialStartedAt
  };
  subscription = null;
  repositoryMocks.getStatusesForTasks.mockResolvedValue([]);
  repositoryMocks.getWorkSessionsForTasks.mockResolvedValue([]);
  repositoryMocks.getChecklistItems.mockResolvedValue([]);

  runtimeMocks.getBillingMode.mockReturnValue("live");
  runtimeMocks.isMockAuthMode.mockReturnValue(false);
  runtimeMocks.getViewerSession.mockResolvedValue({
    user: {
      id: ownerId,
      email: "planner@example.test",
      name: "Test Planner",
      image: null,
      emailVerified: true
    },
    session: {
      id: "session-1",
      expiresAt: null
    }
  });
  repositoryMocks.ensureWithTrial.mockImplementation(
    async ({ now, timezone }: { now: Date; timezone?: string }) => {
      if (!profile.trialStartedAt || !profile.trialEndsAt) {
        profile = {
          ...profile,
          timezone: timezone ?? profile.timezone,
          trialStartedAt: now,
          trialEndsAt: new Date(now.getTime() + TRIAL_DURATION_MS),
          updatedAt: now
        };
      }
      return profile;
    }
  );
  repositoryMocks.rolloverIncompleteTasks.mockResolvedValue(0);
  repositoryMocks.getSubscription.mockImplementation(async () => subscription);
  repositoryMocks.getChecklistProgress.mockResolvedValue([]);
  repositoryMocks.getChecklistParents.mockResolvedValue([]);
  repositoryMocks.getLabelsForTasks.mockResolvedValue([]);
  repositoryMocks.getRecurrenceStatuses.mockResolvedValue([{ taskId, status: "active" }]);
  repositoryMocks.getRecurrencePreviewSources.mockResolvedValue([]);
  repositoryMocks.getRemindersForTasks.mockResolvedValue([]);
  repositoryMocks.getAttachmentPreviews.mockResolvedValue([]);
  repositoryMocks.reconcileReadOnlyReminders.mockResolvedValue({
    resumed: 0,
    expired: 0,
    remaining: false
  });
  repositoryMocks.getPlannerRangePage.mockResolvedValue({
    tasks: [
      {
        id: taskId,
        ownerId,
        title: "Test task",
        notes: null,
        originKind: null,
        originUrl: null,
        originEventId: null,
        plannedMinutes: null,
        plannedStartMinutes: null,
        priority: "none",
        plannedDate: null,
        backlogWeekStart: null,
        sortKey: 1024,
        positionKey: "0000000000000000000000001024000000000000",
        revision: 0n,
        completedAt: null,
        rolloverCount: 0,
        version: 0,
        listId: null,
        organizationSortKey: 1024,
        dueDate: null,
        dueTime: null,
        createdAt: trialStartedAt,
        updatedAt: trialStartedAt
      } satisfies TaskView
    ],
    nextCursor: null
  });
});

describe("planner entitlement clock", () => {
  it("loads authenticated shell context without blocking on the task range", async () => {
    const payload = await loadPlannerShell(requestHeaders(trialStartedAt), "2026-07-27");

    expect(payload).toMatchObject({
      mode: "live",
      startDate: "2026-07-27",
      today: "2026-07-27",
      tasks: [],
      nextCursor: null
    });
    expect(repositoryMocks.getPlannerRangePage).not.toHaveBeenCalled();
    expect(repositoryMocks.getChecklistProgress).not.toHaveBeenCalled();
    expect(repositoryMocks.getLabelsForTasks).not.toHaveBeenCalled();
  });

  it("reports the owner automatic-duration preference and defaults it to enabled", async () => {
    await expect(loadPlannerShell(requestHeaders(trialStartedAt))).resolves.toMatchObject({
      automaticDurationEnabled: true
    });

    profile = { ...profile, automaticDurationEnabled: false };
    await expect(loadPlannerShell(requestHeaders(trialStartedAt))).resolves.toMatchObject({
      automaticDurationEnabled: false
    });

    profile = { ...profile, automaticDurationEnabled: null };
    await expect(loadPlannerShell(requestHeaders(trialStartedAt))).resolves.toMatchObject({
      automaticDurationEnabled: true
    });
  });

  it("keeps deferred completed Braindump pagination on the same filtered query", async () => {
    const page = await loadActivePlannerRangePage(requestHeaders(trialStartedAt), {
      startDate: "2026-07-27",
      days: 28,
      limit: 25
    });

    expect(page.tasks).toEqual([expect.objectContaining({ id: taskId })]);
    expect(repositoryMocks.getPlannerRangePage).toHaveBeenCalledWith(ownerId, {
      startDate: "2026-07-27",
      days: 28,
      limit: 25,
      excludeCompletedBraindump: true
    });
  });

  it("retains checklist parent context for a planned child projection", async () => {
    const parentTaskId = "01980000-0000-7000-8000-000000000102";
    repositoryMocks.getPlannerRangePage.mockImplementationOnce(async () => {
      const base = (await repositoryMocks.getPlannerRangePage()).tasks[0]!;
      return {
        tasks: [{ ...base, plannedDate: "2026-07-28" }],
        nextCursor: null
      };
    });
    repositoryMocks.getChecklistParents.mockResolvedValueOnce([
      { linkedTaskId: taskId, parentTaskId, itemId: taskId }
    ]);

    const page = await loadActivePlannerRangePage(requestHeaders(trialStartedAt), {
      startDate: "2026-07-27",
      days: 28,
      limit: 25
    });

    expect(page.tasks[0]).toMatchObject({ id: taskId, parentTaskId, plannedDate: "2026-07-28" });
    expect(repositoryMocks.getChecklistParents).toHaveBeenCalledWith(ownerId, [taskId]);
  });

  it("serializes checklist relationships for local offline projection", async () => {
    const checklistItemId = "01980000-0000-7000-8000-000000000202";
    const linkedTaskId = "01980000-0000-7000-8000-000000000203";
    repositoryMocks.getChecklistItems.mockResolvedValueOnce([
      {
        id: checklistItemId,
        ownerId,
        taskId,
        linkedTaskId,
        title: "Confirm venue",
        completed: false,
        sortKey: 1,
        version: 3,
        updatedAt: trialStartedAt
      }
    ]);

    const page = await loadActivePlannerRangePage(requestHeaders(trialStartedAt), {
      startDate: "2026-07-27",
      days: 28,
      limit: 25
    });

    expect(page.tasks[0]?.checklistItems).toEqual([
      {
        id: checklistItemId,
        taskId: linkedTaskId,
        title: "Confirm venue",
        completed: false,
        version: 3
      }
    ]);
    expect(repositoryMocks.getChecklistItems).toHaveBeenCalledWith(ownerId, [taskId]);
  });

  it("does not expose attachment repository routing fields in planner task previews", async () => {
    repositoryMocks.getAttachmentPreviews.mockResolvedValue([
      {
        taskId,
        id: "01980000-0000-7000-8000-000000000201",
        filename: "garden.png",
        contentType: "image/png"
      }
    ]);

    const page = await loadActivePlannerRangePage(requestHeaders(trialStartedAt), {
      startDate: "2026-07-27",
      days: 28,
      limit: 25
    });

    expect(page.tasks[0]?.attachmentPreview).toEqual({
      id: "01980000-0000-7000-8000-000000000201",
      filename: "garden.png",
      contentType: "image/png"
    });
  });

  it("serializes the durable Google Calendar origin for task cards", async () => {
    repositoryMocks.getPlannerRangePage.mockResolvedValueOnce({
      tasks: [
        {
          ...(await repositoryMocks.getPlannerRangePage()).tasks[0],
          originKind: "google_calendar",
          originUrl: "https://calendar.google.com/calendar/event?eid=test-task"
        }
      ],
      nextCursor: null
    });

    const page = await loadActivePlannerRangePage(requestHeaders(trialStartedAt), {
      startDate: "2026-07-27",
      days: 28,
      limit: 25
    });

    expect(page.tasks[0]?.origin).toEqual({
      kind: "google_calendar",
      externalHref: "https://calendar.google.com/calendar/event?eid=test-task"
    });
  });

  it.each(["working", "completed"] as const)(
    "projects %s work-session history for initial Planner reads and strict sync responses",
    async (status) => {
      const db = await import("@uredan/db");
      const session = {
        id: "01980000-0000-7000-8000-000000000701",
        ownerId,
        taskId,
        provider: "codex",
        clientName: "Codex",
        role: "worker" as const,
        status,
        referenceId: "test-conversation",
        referenceUrl: "codex://threads/test-conversation",
        version: 2,
        startedAt: trialStartedAt,
        updatedAt: trialStartedAt,
        finishedAt: status === "completed" ? trialStartedAt : null
      };
      repositoryMocks.getWorkSessionsForTasks.mockResolvedValue([session]);
      const tasks = (await repositoryMocks.getPlannerRangePage()).tasks;
      const [syncTask] = await serializeSyncTasksWithMetadata(ownerId, tasks, {
        checklist: db.createTaskChecklistRepository(),
        labels: db.createTaskLabelRepository(),
        recurrence: db.createTaskRecurrenceRepository(),
        reminders: db.createTaskReminderRepository(),
        attachments: db.createTaskAttachmentRepository(),
        statuses: db.createTaskStatusRepository(),
        workSessions: db.createTaskWorkSessionRepository()
      });

      expect(syncTaskSchema.safeParse(syncTask).success).toBe(true);
      const { ownerId: _ownerId, ...publicSession } = session;
      const expected = {
        ...publicSession,
        startedAt: trialStartedAt.toISOString(),
        updatedAt: trialStartedAt.toISOString(),
        finishedAt: session.finishedAt?.toISOString() ?? null
      };
      expect(syncTask?.workSessions).toEqual([expected]);
      const page = await loadActivePlannerRangePage(requestHeaders(trialStartedAt), {
        startDate: "2026-07-27",
        days: 28,
        limit: 25
      });
      expect(page.tasks[0]?.workSessions).toEqual([expected]);
      expect(repositoryMocks.getWorkSessionsForTasks).toHaveBeenCalledWith(ownerId, [taskId]);
    }
  );

  it("adds bounded authoritative planned-repeat dates to planner task metadata", async () => {
    repositoryMocks.getRecurrencePreviewSources.mockResolvedValue([
      {
        taskId,
        status: "active",
        timezone: "Europe/Zagreb",
        anchorKind: "planned_date",
        rule: {
          kind: "weekly",
          interval: 1,
          weekdays: [1, 3],
          endsOn: null,
          occurrenceCount: 4
        },
        template: {
          title: "Prepare launch",
          notes: "Confirm the checklist",
          plannedMinutes: 45,
          priority: "high",
          organization: { kind: "list", listId: "01980000-0000-7000-8000-000000000501" },
          labelIds: ["01980000-0000-7000-8000-000000000601"],
          checklistTitles: ["Review", "Ship"],
          reminder: { dayOffsetFromAnchor: -1, localTime: "09:30" }
        },
        currentOccurrence: {
          id: taskId,
          sequence: 1,
          anchorDate: "2026-07-27"
        }
      }
    ]);

    const page = await loadActivePlannerRangePage(requestHeaders(trialStartedAt), {
      startDate: "2026-07-27",
      days: 28,
      limit: 25
    });

    expect(page.tasks[0]?.recurrenceFutureDates).toEqual([
      "2026-07-29",
      "2026-08-03",
      "2026-08-05"
    ]);
    expect(page.tasks[0]?.recurrencePreviewTemplate).toEqual({
      title: "Prepare launch",
      notes: "Confirm the checklist",
      plannedMinutes: 45,
      priority: "high",
      listId: "01980000-0000-7000-8000-000000000501",
      labelIds: ["01980000-0000-7000-8000-000000000601"],
      checklistTotal: 2,
      reminder: {
        dayOffsetFromAnchor: -1,
        localTime: "09:30",
        timezone: "Europe/Zagreb"
      }
    });
    expect(repositoryMocks.getRecurrencePreviewSources).toHaveBeenCalledWith(ownerId, [taskId]);
  });

  it("creates one 72-hour trial and enforces the exact before/at/after boundary", async () => {
    const initial = await loadPlanner(requestHeaders(trialStartedAt), "2026-07-27");
    expect(initial.entitlement).toMatchObject({
      state: "trialing",
      canWrite: true,
      trialEndsAt: trialEndsAt.toISOString()
    });

    await loadPlanner(
      requestHeaders(new Date(trialStartedAt.getTime() + 24 * 60 * 60 * 1000)),
      "2026-07-28"
    );
    expect(profile.trialStartedAt).toEqual(trialStartedAt);
    expect(profile.trialEndsAt).toEqual(trialEndsAt);

    await expect(
      getWritablePlannerContext(requestHeaders(new Date(trialEndsAt.getTime() - 1)))
    ).resolves.toMatchObject({ entitlement: { canWrite: true } });
    await expect(getWritablePlannerContext(requestHeaders(trialEndsAt))).rejects.toBeInstanceOf(
      PlannerReadOnlyError
    );
    await expect(
      getWritablePlannerContext(requestHeaders(new Date(trialEndsAt.getTime() + 1)))
    ).rejects.toBeInstanceOf(PlannerReadOnlyError);
  });

  it("keeps task reads available at and after expiry", async () => {
    setTrial(trialStartedAt, trialEndsAt);
    repositoryMocks.rolloverIncompleteTasks.mockClear();
    repositoryMocks.getChecklistProgress.mockResolvedValue([{ taskId, completed: 1, total: 2 }]);
    repositoryMocks.getLabelsForTasks.mockResolvedValue([
      {
        taskId,
        label: {
          id: "01980000-0000-7000-8000-000000000401",
          name: "Focus"
        }
      }
    ]);

    await expect(getReadablePlannerContext(requestHeaders(trialEndsAt))).resolves.toMatchObject({
      entitlement: { canRead: true, canWrite: false }
    });
    const payload = await loadPlanner(
      requestHeaders(new Date(trialEndsAt.getTime() + 1)),
      "2026-07-30"
    );
    expect(payload.tasks).toHaveLength(1);
    expect(payload.tasks[0]).toMatchObject({
      id: taskId,
      checklistProgress: { completed: 1, total: 2 },
      labels: ["Focus"],
      recurrenceStatus: "active"
    });
    expect(repositoryMocks.getChecklistProgress).toHaveBeenCalledWith(ownerId, [taskId]);
    expect(repositoryMocks.getLabelsForTasks).toHaveBeenCalledWith(ownerId, [taskId]);
    expect(repositoryMocks.getRecurrenceStatuses).toHaveBeenCalledWith(ownerId, [taskId]);
    expect(payload.entitlement).toMatchObject({ state: "expired", canWrite: false });
    expect(repositoryMocks.rolloverIncompleteTasks).not.toHaveBeenCalled();
  });

  it("reconciles read-only reminder state only after entitlement becomes writable", async () => {
    setTrial(trialStartedAt, trialEndsAt);
    const writableNow = new Date(trialEndsAt.getTime() - 1);

    await getReadablePlannerContext(requestHeaders(writableNow));

    expect(repositoryMocks.reconcileReadOnlyReminders).toHaveBeenCalledWith(
      ownerId,
      writableNow,
      expect.any(Function)
    );
    repositoryMocks.reconcileReadOnlyReminders.mockClear();

    await getReadablePlannerContext(requestHeaders(trialEndsAt));

    expect(repositoryMocks.reconcileReadOnlyReminders).not.toHaveBeenCalled();
  });

  it("bounds offline access by the current session and a 30-day maximum", async () => {
    const maximum = await loadPlanner(requestHeaders(trialStartedAt), "2026-07-27");
    expect(maximum.offlineAccessEndsAt).toBe(
      new Date(trialStartedAt.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString()
    );

    const sessionExpiry = new Date(trialStartedAt.getTime() + 2 * 24 * 60 * 60 * 1000);
    runtimeMocks.getViewerSession.mockResolvedValue({
      user: {
        id: ownerId,
        email: "planner@example.test",
        name: "Test Planner",
        image: null,
        emailVerified: true
      },
      session: {
        id: "session-2",
        expiresAt: sessionExpiry
      }
    });

    const sessionBound = await loadPlanner(requestHeaders(trialStartedAt), "2026-07-27");
    expect(sessionBound.offlineAccessEndsAt).toBe(sessionExpiry.toISOString());
  });

  it("does not roll tasks over as a side effect of a rejected mutation", async () => {
    setTrial(trialStartedAt, trialEndsAt);
    repositoryMocks.rolloverIncompleteTasks.mockClear();

    await expect(getWritablePlannerContext(requestHeaders(trialEndsAt))).rejects.toBeInstanceOf(
      PlannerReadOnlyError
    );
    expect(repositoryMocks.rolloverIncompleteTasks).not.toHaveBeenCalled();
  });

  it.each([
    ["active", subscriptionRecord("active"), true],
    ["provider trialing", subscriptionRecord("trialing"), true],
    [
      "past-due grace before its boundary",
      subscriptionRecord("past_due", {
        pastDueSince: new Date(trialEndsAt.getTime() - TRIAL_DURATION_MS + 1)
      }),
      true
    ],
    [
      "past-due grace at its boundary",
      subscriptionRecord("past_due", {
        pastDueSince: new Date(trialEndsAt.getTime() - TRIAL_DURATION_MS)
      }),
      false
    ],
    ["canceled", subscriptionRecord("canceled"), false],
    ["unpaid", subscriptionRecord("unpaid"), false]
  ])("applies authoritative %s subscription state", async (_label, record, canWrite) => {
    setTrial(trialStartedAt, trialEndsAt);
    subscription = record;
    const result = getWritablePlannerContext(requestHeaders(trialEndsAt));

    if (canWrite) {
      await expect(result).resolves.toMatchObject({ entitlement: { canWrite: true } });
    } else {
      await expect(result).rejects.toBeInstanceOf(PlannerReadOnlyError);
    }
  });

  it.each(["canceled", "unpaid"])(
    "does not fall back to remaining app trial time after a %s subscription",
    async (providerStatus) => {
      setTrial(trialStartedAt, new Date(trialEndsAt.getTime() + 1));
      subscription = subscriptionRecord(providerStatus);

      await expect(getWritablePlannerContext(requestHeaders(trialEndsAt))).rejects.toBeInstanceOf(
        PlannerReadOnlyError
      );
    }
  );

  it("grants unlimited alpha access and ignores stale paid rows while billing is disabled", async () => {
    runtimeMocks.getBillingMode.mockReturnValue("disabled");
    subscription = subscriptionRecord("active");
    setTrial(trialStartedAt, trialEndsAt);

    await expect(getWritablePlannerContext(requestHeaders(trialEndsAt))).resolves.toMatchObject({
      entitlement: {
        canWrite: true,
        reason: "trial",
        plan: null,
        expiresAt: null
      }
    });
    await expect(loadPlanner(requestHeaders(trialEndsAt), "2026-07-30")).resolves.toMatchObject({
      entitlement: {
        state: "trialing",
        canWrite: true,
        trialEndsAt: undefined
      }
    });
  });

  it("does not treat checkout query or cookie state as subscription authority", async () => {
    setTrial(trialStartedAt, trialEndsAt);
    subscription = null;
    const headers = requestHeaders(trialEndsAt, {
      cookie: "checkout=success",
      referer: "https://app.uredan.example/planner?checkout=success"
    });

    await expect(getWritablePlannerContext(headers)).rejects.toBeInstanceOf(PlannerReadOnlyError);
  });
});

describe("planner appearance preferences", () => {
  it("returns the owner-scoped live appearance with the local time phase", async () => {
    profile = {
      ...profile,
      timezone: "Europe/Zagreb",
      colorMode: "dark",
      visualTheme: "aurora"
    };

    const payload = await loadPlanner(requestHeaders(new Date("2026-07-27T12:00:00.000Z")));

    expect(payload).toMatchObject({
      appearance: {
        colorMode: "dark",
        visualTheme: "aurora"
      },
      timezone: "Europe/Zagreb"
    });
  });

  it("uses validated mirror cookies in mock mode and defaults invalid values", async () => {
    runtimeMocks.isMockAuthMode.mockReturnValue(true);

    const selected = await loadPlanner(
      requestHeaders(new Date("2026-07-27T20:00:00.000Z"), {
        cookie: "uredan_timezone=Europe%2FZagreb; uredan_color_mode=light; uredan_visual_theme=time"
      })
    );
    expect(selected).toMatchObject({
      appearance: { colorMode: "light", visualTheme: "time" },
      timezone: "Europe/Zagreb"
    });

    const defaults = await loadPlanner(
      requestHeaders(new Date("2026-07-27T12:00:00.000Z"), {
        cookie: "uredan_color_mode=sepia; uredan_visual_theme=rainbow"
      })
    );
    expect(defaults.appearance).toEqual({
      colorMode: "system",
      visualTheme: "neutral"
    });
  });

  it("reads pre-rebrand mirror cookies during the compatibility window", async () => {
    runtimeMocks.isMockAuthMode.mockReturnValue(true);

    const payload = await loadPlanner(
      requestHeaders(new Date("2026-07-27T20:00:00.000Z"), {
        cookie: "nunc_timezone=Europe%2FZagreb; nunc_color_mode=light; nunc_visual_theme=time"
      })
    );

    expect(payload).toMatchObject({
      appearance: { colorMode: "light", visualTheme: "time" },
      timezone: "Europe/Zagreb"
    });
  });
});

describe("planner local calendar dates", () => {
  it.each([
    ["Europe/Zagreb before the DST jump", "2026-03-29T00:30:00.000Z", "2026-03-29"],
    ["Europe/Zagreb after the DST jump", "2026-03-29T01:30:00.000Z", "2026-03-29"],
    ["Pacific travel into the next day", "2026-07-27T12:30:00.000Z", "2026-07-28"],
    ["American travel into the prior day", "2026-07-27T02:30:00.000Z", "2026-07-26"]
  ])("%s remains date-only", (_label, instant, expected) => {
    const timezone =
      expected === "2026-07-28"
        ? "Pacific/Kiritimati"
        : expected === "2026-07-26"
          ? "America/Los_Angeles"
          : "Europe/Zagreb";

    expect(localDate(new Date(instant), timezone)).toBe(expected);
  });

  it("keeps live Today authoritative when a different range is requested", async () => {
    profile = { ...profile, timezone: "America/Los_Angeles" };
    const payload = await loadPlanner(
      requestHeaders(new Date("2026-07-27T02:30:00.000Z")),
      "2026-08-20"
    );

    expect(payload).toMatchObject({
      startDate: "2026-08-17",
      today: "2026-07-26",
      timezone: "America/Los_Angeles"
    });
    expect(repositoryMocks.getPlannerRangePage).toHaveBeenLastCalledWith(ownerId, {
      startDate: "2026-08-17",
      days: 28,
      limit: 100,
      excludeCompletedBraindump: true
    });
  });

  it("keeps mock Today pinned while a selected day moves the visible range", async () => {
    runtimeMocks.isMockAuthMode.mockReturnValue(true);

    const payload = await loadPlanner(
      requestHeaders(new Date("2030-01-15T12:00:00.000Z")),
      "2026-08-06",
      "2026-07-27"
    );

    expect(payload).toMatchObject({ startDate: "2026-08-03", today: "2026-07-27" });
  });

  it("pins mock Today to an explicit fixture date", async () => {
    runtimeMocks.isMockAuthMode.mockReturnValue(true);

    const fixed = await loadPlanner(
      requestHeaders(new Date("2030-01-15T12:00:00.000Z")),
      "2026-07-27"
    );
    const current = await loadPlanner(requestHeaders(new Date("2030-01-15T12:00:00.000Z")));

    expect(fixed).toMatchObject({ startDate: "2026-07-27", today: "2026-07-27" });
    expect(current).toMatchObject({ startDate: "2030-01-14", today: "2030-01-15" });
  });
});
