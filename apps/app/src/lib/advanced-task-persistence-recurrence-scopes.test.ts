import type { TaskRecurrenceSeriesView, TaskRepositoryDatabase } from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import {
  createAdvancedTaskPersistencePort,
  type AdvancedRepositories
} from "./advanced-task-persistence";

const ownerId = "10000000-0000-4000-8000-000000000001";
const seriesId = "20000000-0000-4000-8000-000000000001";
const taskId = "30000000-0000-4000-8000-000000000001";
const labelId = "40000000-0000-4000-8000-000000000001";
const now = new Date("2026-08-10T08:00:00.000Z");

const originalTemplate = {
  title: "Original title",
  notes: null,
  plannedMinutes: 30,
  plannedStartMinutes: 540,
  priority: "medium" as const,
  organization: { kind: "braindump" as const },
  labelIds: [],
  checklistTitles: [],
  reminder: null
};

const editedTemplate = {
  title: "Edited title",
  notes: "Edited notes",
  plannedMinutes: 45,
  plannedStartMinutes: 615,
  priority: "high" as const,
  organization: { kind: "braindump" as const },
  labelIds: [labelId],
  checklistTitles: ["Keep current state"],
  reminder: null
};

function series(template = originalTemplate): TaskRecurrenceSeriesView {
  return {
    id: seriesId,
    ownerId,
    status: "active",
    timezone: "Europe/Zagreb",
    anchorKind: "planned_date",
    rule: {
      kind: "daily",
      interval: 1,
      endsOn: null,
      occurrenceCount: null
    },
    template,
    version: template === originalTemplate ? 2 : 3,
    exceptionDates: [],
    currentOccurrence: {
      taskId,
      ownerId,
      seriesId,
      sequence: 1,
      anchorDate: "2026-08-10",
      status: "active",
      version: 1,
      closedAt: null,
      createdAt: now,
      updatedAt: now
    },
    createdAt: now,
    updatedAt: now
  };
}

function harness() {
  let taskVersion = 2;
  const currentTask = () => ({
    id: taskId,
    version: taskVersion,
    listId: null
  });
  const update = vi.fn(async () => {
    taskVersion += 1;
    return currentTask();
  });
  const getById = vi.fn(async () => currentTask());
  const setTaskLabels = vi.fn(async () => {
    taskVersion += 1;
    return { taskVersion, labels: [] };
  });
  const replace = vi.fn(async () => {
    taskVersion += 1;
    return { taskVersion, items: [] };
  });
  const scoped = {
    tasks: { getById, update },
    lists: { assignTasks: vi.fn() },
    labels: { setTaskLabels },
    checklists: {
      listForTask: vi.fn().mockResolvedValue([]),
      replace
    },
    reminders: { getForTask: vi.fn().mockResolvedValue(null) }
  } as unknown as AdvancedRepositories;
  const persistTransition = vi.fn(
    async (
      _ownerId: string,
      _seriesId: string,
      input: { template: typeof originalTemplate },
      applyEffects?: (database: TaskRepositoryDatabase) => Promise<void>
    ) => {
      await applyEffects?.({} as TaskRepositoryDatabase);
      return series(input.template);
    }
  );
  const root = {
    recurrence: {
      getById: vi.fn().mockResolvedValue(series()),
      persistTransition
    }
  } as unknown as AdvancedRepositories;

  return {
    getById,
    persistTransition,
    port: createAdvancedTaskPersistencePort({
      repositories: root,
      repositoriesFor: () => scoped
    }),
    replace,
    setTaskLabels,
    update
  };
}

describe("advanced recurrence template edit scopes", () => {
  it.each([
    {
      scope: "this" as const,
      expectedPersistedTemplate: originalTemplate,
      appliesCurrent: true
    },
    {
      scope: "future" as const,
      expectedPersistedTemplate: editedTemplate,
      appliesCurrent: false
    },
    {
      scope: "all" as const,
      expectedPersistedTemplate: editedTemplate,
      appliesCurrent: true
    }
  ])(
    "keeps $scope edits within the current occurrence/template boundary",
    async ({ appliesCurrent, expectedPersistedTemplate, scope }) => {
      const { getById, persistTransition, port, replace, setTaskLabels, update } = harness();

      await port.applyRecurrence(ownerId, {
        seriesId,
        command: {
          kind: "update_template",
          expectedVersion: 2,
          expectedOccurrenceVersion: appliesCurrent ? 2 : null,
          idempotencyKey: `recurrence-scope-${scope}-0001`,
          scope,
          template: editedTemplate
        }
      });

      expect(persistTransition).toHaveBeenCalledWith(
        ownerId,
        seriesId,
        expect.objectContaining({
          expectedVersion: 2,
          template: expectedPersistedTemplate,
          occurrence: { kind: "preserve" }
        }),
        expect.any(Function)
      );
      if (appliesCurrent) {
        expect(update).toHaveBeenCalledWith(
          ownerId,
          taskId,
          expect.objectContaining({
            title: editedTemplate.title,
            notes: editedTemplate.notes,
            plannedMinutes: editedTemplate.plannedMinutes,
            plannedStartMinutes: editedTemplate.plannedStartMinutes,
            priority: editedTemplate.priority
          }),
          { expectedVersion: 2 }
        );
        expect(setTaskLabels).toHaveBeenCalledWith(
          ownerId,
          taskId,
          expect.objectContaining({ labelIds: [labelId] })
        );
        expect(replace).toHaveBeenCalledWith(
          ownerId,
          taskId,
          expect.objectContaining({
            items: [
              expect.objectContaining({
                title: "Keep current state",
                completed: false
              })
            ]
          })
        );
      } else {
        expect(getById).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
        expect(setTaskLabels).not.toHaveBeenCalled();
        expect(replace).not.toHaveBeenCalled();
      }
    }
  );
});
