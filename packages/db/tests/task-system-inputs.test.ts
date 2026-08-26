import { describe, expect, it } from "vitest";

import {
  assignTasksToListInputSchema,
  createTaskListInputSchema,
  mutationReceiptResultSchema,
  recordMutationReceiptInputSchema,
  reorderTaskOrganizationInputSchema,
  setTaskDueInputSchema,
  taskMutationOptionsSchema
} from "../src/task-system-inputs";

const firstId = "11111111-1111-4111-8111-111111111111";
const secondId = "22222222-2222-4222-8222-222222222222";

describe("personal task system inputs", () => {
  it("normalizes List names and rejects owner-controlled fields", () => {
    expect(createTaskListInputSchema.parse({ name: "  Launch  " })).toEqual({
      name: "Launch",
      icon: null,
      colorToken: null,
      parentListId: null
    });
    expect(
      createTaskListInputSchema.parse({
        name: "Launch",
        icon: "calendar-days",
        colorToken: "violet"
      })
    ).toEqual({
      name: "Launch",
      icon: "calendar-days",
      colorToken: "violet",
      parentListId: null
    });
    expect(
      createTaskListInputSchema.safeParse({
        name: "Launch",
        ownerId: firstId
      }).success
    ).toBe(false);
    expect(
      createTaskListInputSchema.safeParse({ name: "Launch", icon: "arbitrary-upload" }).success
    ).toBe(false);
    expect(
      createTaskListInputSchema.safeParse({ name: "Launch", colorToken: "brand-gradient" }).success
    ).toBe(false);
  });

  it("validates independent due dates and local wall-clock times", () => {
    expect(
      setTaskDueInputSchema.parse({
        dueDate: "2026-08-10",
        dueTime: "09:30"
      })
    ).toEqual({
      dueDate: "2026-08-10",
      dueTime: "09:30"
    });
    expect(
      setTaskDueInputSchema.safeParse({
        dueDate: "2026-02-29",
        dueTime: "09:30"
      }).success
    ).toBe(false);
    expect(
      setTaskDueInputSchema.safeParse({
        dueDate: "2026-08-10",
        dueTime: "24:00"
      }).success
    ).toBe(false);
  });

  it("requires unique task IDs for assignment and organization reorder", () => {
    expect(
      assignTasksToListInputSchema.safeParse({
        taskIds: [firstId, firstId],
        listId: null
      }).success
    ).toBe(false);
    expect(
      reorderTaskOrganizationInputSchema.safeParse({
        taskIds: [firstId, secondId],
        listId: null
      }).success
    ).toBe(true);
  });

  it("accepts legacy version zero while rejecting invalid conditional versions", () => {
    expect(taskMutationOptionsSchema.parse({ expectedVersion: 0 })).toEqual({
      expectedVersion: 0
    });
    expect(taskMutationOptionsSchema.safeParse({ expectedVersion: -1 }).success).toBe(false);
  });

  it("keeps mutation receipts content-free and bound to a canonical hash", () => {
    const receipt = {
      mutationId: firstId,
      requestHash: "a".repeat(64),
      operation: "tasks.update",
      result: {
        resources: [{ id: secondId, version: 2 }]
      }
    };

    expect(recordMutationReceiptInputSchema.parse(receipt)).toEqual(receipt);
    expect(
      recordMutationReceiptInputSchema.safeParse({
        ...receipt,
        requestHash: "not-a-hash"
      }).success
    ).toBe(false);
    expect(
      mutationReceiptResultSchema.safeParse({
        resources: [
          { id: secondId, version: 2 },
          { id: secondId, version: 3 }
        ]
      }).success
    ).toBe(false);
    expect(
      recordMutationReceiptInputSchema.safeParse({
        ...receipt,
        result: {
          resources: [{ id: secondId, version: 2, title: "private notes" }]
        }
      }).success
    ).toBe(false);
  });
});
