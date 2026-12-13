import { describe, expect, it } from "vitest";

import type { PlannerReplicaWrite } from "../planner-replica";
import { task as syncTask } from "../planner-replica-test-support";
import type { SyncMutation, SyncTask } from "../planner-sync-protocol";
import { TaskCommandNeedsConnectionError, type TaskCommandContext } from "./context";
import {
  chooseTaskStatus,
  effectiveStatusCatalog,
  statusChoiceNeedsConnection,
  selectionStatusChanges,
  statusPickerTask,
  TaskStatusChoiceError,
  type StatusCatalogRecord,
  type SyncTaskStatus
} from "./status";
import { planStatusRetry, statusShownAfterReopen } from "../planner-sync-protocol/status";

const instant = "2026-12-12T10:00:00.000Z";
const GLOBAL = "00000000-0000-4000-8000-0000000000a1";
const LAUNCH_ROW = "00000000-0000-4000-8000-0000000000a2";
const ERRANDS_ROW = "00000000-0000-4000-8000-0000000000a3";
const LAUNCH = "00000000-0000-4000-8000-0000000000b1";
const ERRANDS = "00000000-0000-4000-8000-0000000000b2";
const UNSET = "00000000-0000-4000-8000-0000000000b3";
const OFF = "00000000-0000-4000-8000-0000000000b4";
const OFF_ROW = "00000000-0000-4000-8000-0000000000a4";

function status(
  id: string,
  name: string,
  category: SyncTaskStatus["category"],
  position: number,
  isDefault = false
): SyncTaskStatus {
  return { id, name, colorToken: "stone", category, isDefault, position };
}

const todo = status("00000000-0000-4000-8000-0000000000c1", "To do", "not_started", 0, true);
const doing = status("00000000-0000-4000-8000-0000000000c2", "Doing", "in_progress", 1);
const done = status("00000000-0000-4000-8000-0000000000c3", "Done", "complete", 2, true);
const draft = status("00000000-0000-4000-8000-0000000000d1", "Draft", "not_started", 0, true);
const shipped = status("00000000-0000-4000-8000-0000000000d2", "Shipped", "complete", 1, true);
/** A Complete status that is not the default, in the global workflow of the completion cases. */
const verified = status("00000000-0000-4000-8000-0000000000c4", "Verified", "complete", 3);
const withVerified = [todo, doing, done, verified];

function catalog(
  id: string,
  listId: string | null,
  overrides: Partial<StatusCatalogRecord["entity"]> = {}
): StatusCatalogRecord {
  return {
    id,
    entity: {
      id,
      listId,
      inherited: false,
      enabled: true,
      assignByDefault: true,
      version: 1,
      // Out of order on purpose: the picker shows them by position.
      statuses: [done, todo, doing],
      createdAt: instant,
      updatedAt: instant,
      ...overrides
    }
  };
}

const catalogs: StatusCatalogRecord[] = [
  catalog(GLOBAL, null),
  // Launch has its own workflow; Errands inherits the global one but turned it on.
  catalog(LAUNCH_ROW, LAUNCH, { statuses: [draft, shipped], assignByDefault: false }),
  catalog(ERRANDS_ROW, ERRANDS, { inherited: true, statuses: [], assignByDefault: false }),
  // Off keeps Statuses turned off.
  catalog(OFF_ROW, OFF, { inherited: true, statuses: [], enabled: false, assignByDefault: false })
];

describe("effectiveStatusCatalog", () => {
  it("resolves a task's workflow as the server does", () => {
    expect(effectiveStatusCatalog(catalogs, null)).toEqual({
      catalogId: GLOBAL,
      enabled: true,
      assignByDefault: true,
      statuses: [todo, doing, done]
    });
    expect(effectiveStatusCatalog(catalogs, LAUNCH)).toEqual({
      catalogId: LAUNCH_ROW,
      enabled: true,
      assignByDefault: false,
      statuses: [draft, shipped]
    });
    // An inheriting List names the global catalog, with its own settings.
    expect(effectiveStatusCatalog(catalogs, ERRANDS)).toEqual({
      catalogId: GLOBAL,
      enabled: true,
      assignByDefault: false,
      statuses: [todo, doing, done]
    });
    expect(effectiveStatusCatalog(catalogs, OFF)).toMatchObject({
      catalogId: GLOBAL,
      enabled: false
    });
    // A List without a cached row resolves nothing: the row may not have been pulled yet.
    expect(effectiveStatusCatalog(catalogs, UNSET)).toBeNull();
  });

  it("resolves nothing before the global catalog is cached", () => {
    expect(effectiveStatusCatalog([catalogs[1]!], LAUNCH)).toBeNull();
  });
});

const TASK = "00000000-0000-4000-8000-000000000001";

function harness(input: {
  advertised?: boolean;
  online?: boolean;
  catalogs?: StatusCatalogRecord[] | null;
  task?: Partial<SyncTask>;
  queuedTaskIds?: string[];
  /** Further queued changes, by kind, and the tasks whose create is still queued. */
  queued?: Array<{ kind: SyncMutation["kind"]; taskId: string }>;
  pendingCreateIds?: string[];
}) {
  let current: SyncTask = syncTask({ id: TASK, listId: null, ...input.task });
  const appended: SyncMutation[] = [];
  const write = {
    at: instant,
    get: async (taskId: string) => (taskId === current.id ? current : null),
    append: async (mutation: SyncMutation) => {
      appended.push(mutation);
      if (mutation.kind === "set-status") current = { ...current, status: mutation.status };
      return mutation;
    }
  } as unknown as PlannerReplicaWrite;
  const context = {
    online: input.online ?? true,
    replica: {
      getSnapshot: () => ({
        syncFeatures: {
          entityKinds: ["status-catalog"],
          mutationKinds: input.advertised === false ? [] : ["set-status"]
        },
        queuedChanges: [
          ...(input.queuedTaskIds ?? []).map((taskId) => ({ kind: "set-completion", taskId })),
          ...(input.queued ?? [])
        ].map((mutation) => ({ mutation })),
        pendingCreates: (input.pendingCreateIds ?? []).map((taskId) => ({ taskId }))
      }),
      readProjectedEntities: async () => (input.catalogs === undefined ? catalogs : input.catalogs),
      write: async <T>(scope: (write: PlannerReplicaWrite) => Promise<T>) => {
        const result = await scope(write);
        // The projection of every task the write changed.
        const tasks = new Map(
          appended.length > 0 ? [[current.id, { id: current.id, status: current.status }]] : []
        );
        return { result, tasks };
      }
    }
  } as unknown as TaskCommandContext;
  return { context, appended };
}

const assignList = { kind: "assign-list" as const, taskId: TASK };

describe("chooseTaskStatus", () => {
  it("keeps the online path while the kind is not advertised, and needs a connection offline", async () => {
    const online = harness({ advertised: false });
    expect(await chooseTaskStatus(online.context, { taskId: TASK, statusId: doing.id })).toEqual({
      route: "online"
    });
    const offline = harness({ advertised: false, online: false });
    await expect(
      chooseTaskStatus(offline.context, { taskId: TASK, statusId: doing.id })
    ).rejects.toBeInstanceOf(TaskCommandNeedsConnectionError);
    expect([...online.appended, ...offline.appended]).toEqual([]);
  });

  it("queues set-status against the resolved workflow, offline too", async () => {
    const { context, appended } = harness({
      online: false,
      task: { listId: ERRANDS, revision: "12", status: todo }
    });
    const result = await chooseTaskStatus(context, { taskId: TASK, statusId: doing.id });
    expect(appended).toEqual([
      {
        schemaVersion: 1,
        taskId: TASK,
        baseRevision: "12",
        kind: "set-status",
        // Errands inherits, so the choice names the global catalog.
        catalogId: GLOBAL,
        statusId: doing.id,
        previousStatusId: todo.id,
        expectedCategory: "in_progress",
        status: doing
      }
    ]);
    expect(result).toEqual({ route: "outbox", task: { id: TASK, status: doing } });
  });

  it("queues a first choice on a task captured offline, with no previous status", async () => {
    const { context, appended } = harness({ task: { listId: LAUNCH, status: undefined } });
    await chooseTaskStatus(context, { taskId: TASK, statusId: shipped.id });
    expect(appended).toEqual([
      expect.objectContaining({
        catalogId: LAUNCH_ROW,
        statusId: shipped.id,
        previousStatusId: null,
        expectedCategory: "complete"
      })
    ]);
  });

  it("queues nothing for the status the task already shows", async () => {
    const { context, appended } = harness({ task: { status: doing } });
    expect(await chooseTaskStatus(context, { taskId: TASK, statusId: doing.id })).toEqual({
      route: "outbox",
      task: null
    });
    expect(appended).toEqual([]);
  });

  it("refuses what the server would refuse, before queuing", async () => {
    const disabled = harness({ task: { listId: OFF } });
    await expect(
      chooseTaskStatus(disabled.context, { taskId: TASK, statusId: doing.id })
    ).rejects.toThrow(new TaskStatusChoiceError("Statuses are not enabled for this task's List."));
    const other = harness({ task: { listId: LAUNCH } });
    await expect(
      chooseTaskStatus(other.context, { taskId: TASK, statusId: doing.id })
    ).rejects.toThrow("The status was not found.");
    const recurring = harness({ task: { recurrenceStatus: "active", status: todo } });
    await expect(
      chooseTaskStatus(recurring.context, { taskId: TASK, statusId: done.id })
    ).rejects.toThrow("Complete this recurring task with its Complete action.");
    expect([...disabled.appended, ...other.appended, ...recurring.appended]).toEqual([]);
  });

  it("reopens a completed recurring occurrence online only, whatever is queued", async () => {
    const completed = { recurrenceStatus: "active" as const, completedAt: instant, status: done };
    // Online, the page's online command runs as it always has, queued changes or not.
    for (const online of [
      harness({ task: completed }),
      harness({ task: completed, queuedTaskIds: [TASK] })
    ]) {
      expect(await chooseTaskStatus(online.context, { taskId: TASK, statusId: doing.id })).toEqual({
        route: "online"
      });
      expect(online.appended).toEqual([]);
    }
    const offline = harness({ task: completed, online: false });
    await expect(
      chooseTaskStatus(offline.context, { taskId: TASK, statusId: doing.id })
    ).rejects.toBeInstanceOf(TaskCommandNeedsConnectionError);
    expect(offline.appended).toEqual([]);
  });

  it("keeps the online path for an unadvertised kind while the task has queued changes", async () => {
    const queued = harness({ advertised: false, queuedTaskIds: [TASK] });
    expect(await chooseTaskStatus(queued.context, { taskId: TASK, statusId: doing.id })).toEqual({
      route: "online"
    });
    expect(queued.appended).toEqual([]);
  });

  it("takes the online path for a List the cache holds no row for", async () => {
    const online = harness({ task: { listId: UNSET } });
    expect(await chooseTaskStatus(online.context, { taskId: TASK, statusId: doing.id })).toEqual({
      route: "online"
    });
    const offline = harness({ task: { listId: UNSET }, online: false });
    await expect(
      chooseTaskStatus(offline.context, { taskId: TASK, statusId: doing.id })
    ).rejects.toBeInstanceOf(TaskCommandNeedsConnectionError);
    expect([...online.appended, ...offline.appended]).toEqual([]);
  });

  it("takes the online path after a queued List move, which only the server's row resolves", async () => {
    // Braindump to Errands, which inherits the global workflow: the server keeps showing the
    // task's global selection, say Doing, but the queued move cleared the row's status. Neither
    // the default (To do) nor another status can be expected, so both go online, and neither is
    // lost as a no-op or sent with a wrong previous status.
    const moved = { task: { listId: ERRANDS, status: undefined }, queued: [assignList] };
    for (const statusId of [todo.id, doing.id]) {
      const online = harness(moved);
      expect(await chooseTaskStatus(online.context, { taskId: TASK, statusId })).toEqual({
        route: "online"
      });
      const offline = harness({ ...moved, online: false });
      await expect(
        chooseTaskStatus(offline.context, { taskId: TASK, statusId })
      ).rejects.toBeInstanceOf(TaskCommandNeedsConnectionError);
      expect([...online.appended, ...offline.appended]).toEqual([]);
    }
    // A capture that chose Doing before the same move: the replica's move cleared the status,
    // but the server keeps that choice in the shared workflow.
    const chosenThenMoved = harness({
      task: { listId: ERRANDS, status: undefined },
      queued: [{ kind: "create", taskId: TASK }, { kind: "set-status", taskId: TASK }, assignList],
      pendingCreateIds: [TASK]
    });
    expect(
      await chooseTaskStatus(chosenThenMoved.context, { taskId: TASK, statusId: todo.id })
    ).toEqual({ route: "online" });
    expect(chosenThenMoved.appended).toEqual([]);
  });

  it("expects the default for an unsynced capture, even one placed in a List", async () => {
    // A new task has no selection anywhere, so the server shows its workflow's default. Choosing
    // that default is still queued: the server stores a status it showed only as a default.
    const captured = harness({
      task: { listId: null, status: undefined },
      queued: [{ kind: "create", taskId: TASK }, assignList],
      pendingCreateIds: [TASK]
    });
    await chooseTaskStatus(captured.context, { taskId: TASK, statusId: todo.id });
    expect(captured.appended).toEqual([
      expect.objectContaining({ catalogId: GLOBAL, statusId: todo.id, previousStatusId: todo.id })
    ]);
  });

  it("takes the online path after a queued completion or reopen, whatever the assignment setting", async () => {
    // The server keeps each selection and the task's last non-Complete choice, and the replica
    // holds neither. After completing a task that shows Doing, the server shows Done, or Verified
    // when that was chosen before a reopen; after reopening one that shows Verified, the last
    // non-Complete choice. So no choice is expected against a guess: each goes online, and needs
    // a connection offline.
    const queuedCompletion = [{ kind: "set-completion" as const, taskId: TASK }];
    const cases = [
      { task: { completedAt: instant, status: doing }, choices: [done, verified, todo] },
      { task: { completedAt: null, status: verified }, choices: [verified, done, doing] }
    ];
    for (const assignByDefault of [true, false]) {
      const workflows = [catalog(GLOBAL, null, { statuses: withVerified, assignByDefault })];
      for (const { task, choices } of cases) {
        for (const choice of choices) {
          const online = harness({ catalogs: workflows, task, queued: queuedCompletion });
          expect(
            await chooseTaskStatus(online.context, { taskId: TASK, statusId: choice.id })
          ).toEqual({ route: "online" });
          const offline = harness({
            catalogs: workflows,
            task,
            queued: queuedCompletion,
            online: false
          });
          await expect(
            chooseTaskStatus(offline.context, { taskId: TASK, statusId: choice.id })
          ).rejects.toBeInstanceOf(TaskCommandNeedsConnectionError);
          expect([...online.appended, ...offline.appended]).toEqual([]);
        }
      }
    }
  });

  it("still derives a completed capture's status, whatever the assignment setting", async () => {
    // A capture's row starts with no status, and each status it shows came from a queued choice
    // the server will store, so its state is known.
    for (const assignByDefault of [true, false]) {
      const workflows = [catalog(GLOBAL, null, { statuses: withVerified, assignByDefault })];
      // Completed with no choice: the Complete default when the workflow assigns one, else none.
      const plain = harness({
        catalogs: workflows,
        task: { completedAt: instant, status: undefined },
        queued: [
          { kind: "create", taskId: TASK },
          { kind: "set-completion", taskId: TASK }
        ],
        pendingCreateIds: [TASK]
      });
      await chooseTaskStatus(plain.context, { taskId: TASK, statusId: verified.id });
      expect(plain.appended).toEqual([
        expect.objectContaining({
          statusId: verified.id,
          previousStatusId: assignByDefault ? done.id : null
        })
      ]);
      // Completed after choosing Doing: the server stored Doing, and shows the Complete default
      // for a selection whose category no longer matches.
      const chosen = harness({
        catalogs: workflows,
        task: { completedAt: instant, status: doing },
        queued: [
          { kind: "create", taskId: TASK },
          { kind: "set-status", taskId: TASK },
          { kind: "set-completion", taskId: TASK }
        ],
        pendingCreateIds: [TASK]
      });
      await chooseTaskStatus(chosen.context, { taskId: TASK, statusId: done.id });
      expect(chosen.appended).toEqual([
        expect.objectContaining({ statusId: done.id, previousStatusId: done.id })
      ]);
    }
  });

  it("takes the online path where the server's status depends on a selection it alone holds", async () => {
    // A capture that chose Done, then was reopened: the server shows its last non-Complete
    // choice, which depends on what it showed before.
    const reopened = {
      harness: harness({
        task: { completedAt: null, status: done },
        queued: [
          { kind: "create", taskId: TASK },
          { kind: "set-status", taskId: TASK },
          { kind: "set-completion", taskId: TASK }
        ],
        pendingCreateIds: [TASK]
      }),
      to: doing
    };
    // A row status the cached workflow does not have, as after Launch switched workflows.
    const stale = { harness: harness({ task: { listId: LAUNCH, status: todo } }), to: draft };
    for (const {
      harness: { context, appended },
      to
    } of [reopened, stale]) {
      expect(await chooseTaskStatus(context, { taskId: TASK, statusId: to.id })).toEqual({
        route: "online"
      });
      expect(appended).toEqual([]);
    }
  });

  it("falls back to the online path until the workflows are cached", async () => {
    const online = harness({ catalogs: null });
    expect(await chooseTaskStatus(online.context, { taskId: TASK, statusId: doing.id })).toEqual({
      route: "online"
    });
    const offline = harness({ catalogs: null, online: false });
    await expect(
      chooseTaskStatus(offline.context, { taskId: TASK, statusId: doing.id })
    ).rejects.toBeInstanceOf(TaskCommandNeedsConnectionError);
  });
});

describe("planStatusRetry", () => {
  const global = effectiveStatusCatalog(catalogs, null)!;
  const completed = syncTask({
    status: done,
    statusOptions: [todo, doing, done],
    recurrenceStatus: "active",
    completedAt: instant,
    revision: "4"
  });

  it("expects the status the server shows once a completed recurring occurrence reopens", () => {
    for (const [previousStatusId, assignByDefault, shown] of [
      // The owner's stored choice, which completing the occurrence left alone.
      [doing.id, false, doing.id],
      // No choice: the non-Complete default, or nothing without assign by default.
      [null, true, todo.id],
      [null, false, null],
      // A choice removed from the workflow since is no longer shown.
      [UNSET, true, todo.id],
      // The server never shows a Complete status on an open task.
      [done.id, true, todo.id]
    ] as const) {
      expect(
        statusShownAfterReopen(previousStatusId, { ...global, assignByDefault })?.id ?? null
      ).toBe(shown);
      const plan = planStatusRetry(
        completed,
        { statusId: doing.id, previousStatusId },
        { ...global, assignByDefault }
      );
      expect(plan).toEqual({
        kind: "queue",
        reopen: true,
        mutation: expect.objectContaining({
          baseRevision: "4",
          catalogId: GLOBAL,
          statusId: doing.id,
          previousStatusId: shown
        })
      });
    }
  });

  it("checks the workflow and the definition before it reopens anything", () => {
    expect(
      planStatusRetry(
        completed,
        { statusId: doing.id, previousStatusId: todo.id },
        { ...global, statuses: [todo, done] }
      )
    ).toMatchObject({ kind: "refused", reason: "missing" });
    expect(
      planStatusRetry(
        completed,
        { statusId: doing.id, previousStatusId: todo.id },
        { ...global, enabled: false }
      )
    ).toMatchObject({ kind: "refused", reason: "disabled" });
    expect(
      planStatusRetry(completed, { statusId: doing.id, previousStatusId: todo.id }, null)
    ).toEqual({ kind: "unresolved" });
  });

  it("queues an open task's change without a reopen, from the status it shows now", () => {
    const open = syncTask({ status: doing, statusOptions: [todo, doing, done], revision: "4" });
    expect(
      planStatusRetry(open, { statusId: todo.id, previousStatusId: doing.id }, global)
    ).toEqual({
      kind: "queue",
      reopen: false,
      mutation: expect.objectContaining({ statusId: todo.id, previousStatusId: doing.id })
    });
    expect(
      planStatusRetry(open, { statusId: doing.id, previousStatusId: todo.id }, global)
    ).toEqual({ kind: "unchanged" });
  });
});

describe("statusChoiceNeedsConnection", () => {
  type Case = {
    name: string;
    input: Parameters<typeof harness>[0];
    /** A status to choose that the task does not show. */
    choose: string;
    needsConnection: boolean;
  };
  const cases: Case[] = [
    {
      name: "offline before the kind is advertised",
      input: { advertised: false, online: false },
      choose: doing.id,
      needsConnection: true
    },
    {
      name: "online before the kind is advertised",
      input: { advertised: false },
      choose: doing.id,
      needsConnection: false
    },
    {
      name: "online before the workflows are cached",
      input: { catalogs: null },
      choose: doing.id,
      needsConnection: false
    },
    {
      name: "offline before the workflows are cached",
      input: { online: false, catalogs: null },
      choose: doing.id,
      needsConnection: true
    },
    {
      name: "offline in a List whose workflow is not cached",
      input: { online: false, task: { listId: UNSET } },
      choose: doing.id,
      needsConnection: true
    },
    {
      name: "offline, showing its own status",
      input: { online: false, task: { status: todo } },
      choose: doing.id,
      needsConnection: false
    },
    {
      name: "offline in a List with its own workflow that assigns nothing",
      input: { online: false, task: { listId: LAUNCH } },
      choose: shipped.id,
      needsConnection: false
    },
    {
      name: "offline with a completion change queued",
      input: { online: false, task: { status: todo }, queuedTaskIds: [TASK] },
      choose: doing.id,
      needsConnection: true
    },
    {
      name: "offline with a List move queued",
      input: { online: false, task: { status: todo }, queued: [assignList] },
      choose: doing.id,
      needsConnection: true
    },
    {
      name: "offline for a capture with a completion change queued",
      input: {
        online: false,
        task: { status: todo },
        queuedTaskIds: [TASK],
        pendingCreateIds: [TASK]
      },
      choose: doing.id,
      needsConnection: false
    },
    {
      name: "offline, open with a Complete status, which shows its last non-Complete choice",
      input: { online: false, task: { status: done } },
      choose: doing.id,
      needsConnection: true
    },
    {
      name: "offline, showing a status its workflow no longer has",
      input: { online: false, task: { status: draft } },
      choose: doing.id,
      needsConnection: true
    },
    {
      name: "offline in a List with Statuses off, which the server refuses either way",
      input: { online: false, task: { listId: OFF } },
      choose: doing.id,
      needsConnection: false
    }
  ];

  it.each(cases)("$name", async ({ input, choose, needsConnection }) => {
    const { context } = harness(input);
    const row = syncTask({ id: TASK, listId: null, ...input.task });
    const cached = input.catalogs === undefined ? catalogs : input.catalogs;
    expect(
      statusChoiceNeedsConnection(
        context,
        {
          id: row.id,
          listId: row.listId,
          completed: row.completedAt !== null,
          completedAt: row.completedAt,
          status: row.status ?? undefined
        },
        cached
      )
    ).toBe(needsConnection);
    // The picker says what the command does: a choice needs a connection exactly then.
    const chosen = await chooseTaskStatus(context, { taskId: TASK, statusId: choose }).then(
      () => "chosen",
      (error: unknown) => error
    );
    expect(chosen instanceof TaskCommandNeedsConnectionError).toBe(needsConnection);
  });
});

describe("statusPickerTask", () => {
  type Case = {
    name: string;
    input: Parameters<typeof harness>[0];
    /** The options and Status the picker shows, or null when the task comes back unchanged. */
    shows: { options: readonly SyncTaskStatus[]; status: SyncTaskStatus | undefined } | null;
  };
  const capture = { pendingCreateIds: [TASK] };
  const cases: Case[] = [
    {
      name: "a capture in Braindump gets the global workflow and its open default",
      input: { ...capture },
      shows: { options: [todo, doing, done], status: todo }
    },
    {
      name: "a capture gets its options offline too",
      input: { ...capture, online: false },
      shows: { options: [todo, doing, done], status: todo }
    },
    {
      name: "a completed capture shows the Complete default",
      input: { ...capture, task: { completedAt: instant } },
      shows: { options: [todo, doing, done], status: done }
    },
    {
      name: "a capture shows the Status it chose",
      input: { ...capture, task: { status: doing } },
      shows: { options: [todo, doing, done], status: doing }
    },
    {
      name: "a capture in an inheriting List gets the global workflow",
      input: { ...capture, task: { listId: ERRANDS } },
      shows: { options: [todo, doing, done], status: undefined }
    },
    {
      name: "a capture in a List with its own workflow that assigns nothing shows no Status yet",
      input: { ...capture, task: { listId: LAUNCH } },
      shows: { options: [draft, shipped], status: undefined }
    },
    {
      // Braindump assigns by default, so a derived Status would be the open default: the row's
      // (none, as the replica's move cleared it) is kept instead.
      name: "a capture moved after a choice keeps its row's Status until the server says",
      input: {
        ...capture,
        queued: [{ kind: "set-status", taskId: TASK }, assignList]
      },
      shows: { options: [todo, doing, done], status: undefined }
    },
    {
      // The server shows its last non-Complete choice, which the replica does not hold.
      name: "a reopened capture holding a Complete Status keeps it until the server says",
      input: { ...capture, task: { status: done } },
      shows: { options: [todo, doing, done], status: done }
    },
    {
      name: "a capture in a List with Statuses off",
      input: { ...capture, task: { listId: OFF } },
      shows: null
    },
    {
      name: "a capture in a List whose workflow is not cached",
      input: { ...capture, task: { listId: UNSET } },
      shows: null
    },
    {
      name: "a capture before the workflows are cached",
      input: { ...capture, catalogs: null },
      shows: null
    },
    {
      name: "a capture before set-status is advertised",
      input: { ...capture, advertised: false },
      shows: null
    },
    { name: "a task the server already has", input: {}, shows: null }
  ];

  it.each(cases)("$name", async ({ input, shows }) => {
    const { context, appended } = harness(input);
    const row = syncTask({ id: TASK, listId: null, ...input.task });
    const task = {
      id: row.id,
      listId: row.listId,
      completed: row.completedAt !== null,
      completedAt: row.completedAt,
      status: row.status ?? undefined,
      statusOptions: undefined
    };
    const cached = input.catalogs === undefined ? catalogs : input.catalogs;
    const shown = statusPickerTask(context as Parameters<typeof statusPickerTask>[0], task, cached);
    if (!shows) {
      expect(shown).toBe(task);
      return;
    }
    expect(shown.statusOptions).toEqual(shows.options);
    expect(shown.status).toEqual(shows.status);
    // Every option it shows is one the Status command takes for the capture.
    for (const option of shows.options) {
      await chooseTaskStatus(context, { taskId: TASK, statusId: option.id }).catch(
        (error: unknown) => {
          // A choice after a queued move takes the online path, which needs a connection offline.
          expect(error).toBeInstanceOf(TaskCommandNeedsConnectionError);
        }
      );
    }
    expect(appended.every(({ kind }) => kind === "set-status")).toBe(true);
  });

  it("keeps a task's own options, the server's", () => {
    const { context } = harness({ pendingCreateIds: [TASK] });
    const task = {
      id: TASK,
      listId: null,
      completed: false,
      completedAt: null,
      status: undefined,
      statusOptions: [draft]
    };
    expect(
      statusPickerTask(context as Parameters<typeof statusPickerTask>[0], task, catalogs)
    ).toBe(task);
  });
});

describe("selectionStatusChanges", () => {
  type Selected = {
    id: string;
    completed: boolean;
    recurrenceStatus?: "active" | "paused" | null;
    status?: SyncTaskStatus;
    statusOptions?: SyncTaskStatus[];
  };
  const synced: Selected = {
    id: "synced",
    completed: false,
    status: todo,
    statusOptions: [todo, doing, done]
  };
  const capture: Selected = { id: "capture", completed: false };
  /** A capture's controls show the global workflow, its open default included. */
  const shown = (task: Selected): Selected =>
    task.statusOptions ? task : { ...task, status: todo, statusOptions: [todo, doing, done] };
  /** Live mode, online: the command applies the recurring rules. */
  const controls = { shown, needsConnection: () => false, recurring: { online: true } };

  it("matches the choice in the workflow each task shows, captures included", () => {
    expect(selectionStatusChanges([synced, capture], doing, controls)).toEqual({
      kind: "changes",
      changes: [
        { task: synced, status: doing },
        { task: capture, status: doing }
      ]
    });
  });

  it("matches a List's own Status by name and category", () => {
    const ownDoing = { ...doing, id: "00000000-0000-4000-8000-0000000000e2" };
    const own: Selected = { id: "own", completed: false, statusOptions: [ownDoing] };
    expect(selectionStatusChanges([own], doing, controls)).toEqual({
      kind: "changes",
      changes: [{ task: own, status: ownDoing }]
    });
  });

  it("leaves out a task whose row holds the Status, but not a capture only showing it", () => {
    // The capture shows To do only as a default; choosing it stores it, as the command does.
    expect(selectionStatusChanges([synced, capture], todo, controls)).toEqual({
      kind: "changes",
      changes: [{ task: capture, status: todo }]
    });
  });

  it("changes nothing when any task has no such Status, wherever it is in the selection", () => {
    const off: Selected = { id: "off", completed: false };
    const result = selectionStatusChanges([synced, capture, off], doing, {
      ...controls,
      shown: (task) => (task === off ? task : shown(task))
    });
    expect(result).toMatchObject({ kind: "refused", reason: "unavailable" });
  });

  it("changes nothing when any task's choice needs a connection", () => {
    const result = selectionStatusChanges([synced, capture], doing, {
      ...controls,
      needsConnection: (task) => task === capture
    });
    expect(result).toMatchObject({ kind: "refused", reason: "needs-connection" });
  });

  describe("recurring tasks, where the command applies their rules", () => {
    const open = (recurrenceStatus: "active" | "paused"): Selected => ({
      ...synced,
      id: `open-${recurrenceStatus}`,
      recurrenceStatus
    });
    const completed: Selected = {
      ...synced,
      id: "completed",
      completed: true,
      recurrenceStatus: "active",
      status: done
    };

    it.each(["active", "paused"] as const)(
      "refuses a Complete status for an open %s recurring task, wherever it is",
      (recurrenceStatus) => {
        expect(
          selectionStatusChanges([synced, capture, open(recurrenceStatus)], done, controls)
        ).toMatchObject({ kind: "refused", reason: "recurring-complete" });
      }
    );

    it("takes a non-Complete status for an open recurring task", () => {
      expect(selectionStatusChanges([open("active")], doing, controls)).toEqual({
        kind: "changes",
        changes: [{ task: open("active"), status: doing }]
      });
    });

    it("reopens a completed recurring task online, through the command", () => {
      expect(selectionStatusChanges([synced, completed], doing, controls)).toEqual({
        kind: "changes",
        changes: [
          { task: synced, status: doing },
          { task: completed, status: doing }
        ]
      });
    });

    it("needs a connection to reopen a completed recurring task offline", () => {
      expect(
        selectionStatusChanges([synced, completed], doing, {
          ...controls,
          recurring: { online: false }
        })
      ).toMatchObject({ kind: "refused", reason: "needs-connection" });
    });

    it("takes a Complete status for a completed recurring task, which stays complete", () => {
      const doneAgain = { ...done, id: "00000000-0000-4000-8000-0000000000e3", name: "Shipped" };
      const withTwo: Selected = { ...completed, statusOptions: [todo, doing, done, doneAgain] };
      expect(
        selectionStatusChanges([withTwo], doneAgain, { ...controls, recurring: { online: false } })
      ).toEqual({ kind: "changes", changes: [{ task: withTwo, status: doneAgain }] });
    });

    it("prefers a refusal no connection changes over one that needs a connection", () => {
      const needsConnection = (task: Selected) => task === synced;
      for (const order of [
        [synced, open("active")],
        [open("active"), synced]
      ]) {
        expect(selectionStatusChanges(order, done, { ...controls, needsConnection })).toMatchObject(
          { reason: "recurring-complete" }
        );
      }
      expect(
        selectionStatusChanges([completed, capture, open("active")], done, {
          ...controls,
          recurring: { online: false }
        })
      ).toMatchObject({ reason: "recurring-complete" });
    });

    it("leaves recurring tasks to the command in mock mode", () => {
      const mock = { ...controls, recurring: null };
      expect(selectionStatusChanges([open("active")], done, mock)).toEqual({
        kind: "changes",
        changes: [{ task: open("active"), status: done }]
      });
      expect(selectionStatusChanges([completed], doing, mock)).toEqual({
        kind: "changes",
        changes: [{ task: completed, status: doing }]
      });
    });
  });
});
