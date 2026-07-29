import { describe, expect, it } from "vitest";

import {
  readTaskSystemJson,
  taskSystemConflictMessage,
  taskSystemConflictTask,
  TaskSystemRequestError
} from "./task-system-request";

describe("task-system JSON responses", () => {
  it("preserves structured conflict details and the authoritative task", async () => {
    const task = {
      id: "11111111-1111-4111-8111-111111111111",
      title: "Authoritative title",
      version: 7
    };
    const response = Response.json(
      {
        error: "The task version changed.",
        code: "version_conflict",
        expectedVersion: 6,
        currentVersion: 7,
        task
      },
      { status: 409 }
    );

    const error = await readTaskSystemJson(response).catch((failure: unknown) => failure);

    expect(error).toBeInstanceOf(TaskSystemRequestError);
    expect(error).toMatchObject({
      status: 409,
      code: "version_conflict",
      expectedVersion: 6,
      currentVersion: 7,
      serverMessage: "The task version changed."
    });
    expect(taskSystemConflictTask<typeof task>(error)).toEqual(task);
    expect(taskSystemConflictMessage(error, { draftPreserved: true })).toContain(
      "your draft is still here"
    );
  });

  it("keeps non-conflict server errors distinct", async () => {
    const error = await readTaskSystemJson(
      Response.json({ error: "Sign in again.", code: "authentication_required" }, { status: 401 })
    ).catch((failure: unknown) => failure);

    expect(error).toMatchObject({
      status: 401,
      code: "authentication_required",
      message: "Sign in again."
    });
    expect(taskSystemConflictMessage(error)).toBeNull();
    expect(taskSystemConflictTask(error)).toBeNull();
  });

  it("explains that a changed generated occurrence was preserved", async () => {
    const error = await readTaskSystemJson(
      Response.json(
        {
          error: "Undo is no longer available because the generated occurrence changed.",
          code: "recurrence_undo_conflict"
        },
        { status: 409 }
      )
    ).catch((failure: unknown) => failure);

    expect(taskSystemConflictMessage(error)).toBe(
      "Undo is no longer available because the generated occurrence changed. The current occurrence was preserved."
    );
  });

  it("uses the caller fallback for an empty or non-JSON failure", async () => {
    const error = await readTaskSystemJson(
      new Response("not json", { status: 503 }),
      "Tasks are temporarily unavailable."
    ).catch((failure: unknown) => failure);

    expect(error).toMatchObject({
      status: 503,
      code: null,
      message: "Tasks are temporarily unavailable.",
      payload: {}
    });
  });
});
