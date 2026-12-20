import { ApplicationError, normalizeApplicationError } from "@uredan/application";
import {
  AdvancedEntityConflictError,
  AdvancedEntityNotFoundError,
  AdvancedEntityVersionConflictError,
  TaskConflictError,
  TaskListNotFoundError,
  TaskNotFoundError,
  TaskReorderConflictError
} from "@uredan/db";
import { describe, expect, it } from "vitest";

import {
  expectedRepositoryApplicationError,
  withExpectedRepositoryErrors
} from "./mcp-repository-errors";

const listId = "30000000-0000-4000-8000-000000000003";

describe("expected repository errors over MCP", () => {
  it.each([
    ["a missing List", new TaskListNotFoundError(listId), "NOT_FOUND"],
    ["a missing task", new TaskNotFoundError(listId), "NOT_FOUND"],
    ["a missing advanced item", new AdvancedEntityNotFoundError("work session"), "NOT_FOUND"],
    ["a task conflict", new TaskConflictError(), "CONFLICT"],
    ["a reorder conflict", new TaskReorderConflictError(), "CONFLICT"],
    ["an advanced conflict", new AdvancedEntityConflictError("The label changed."), "CONFLICT"],
    [
      "an advanced version conflict",
      new AdvancedEntityVersionConflictError("work session", 1, 2),
      "CONFLICT"
    ]
  ])("maps %s, keeping it as the cause and none of its text", (_name, error, code) => {
    const mapped = expectedRepositoryApplicationError(error);
    expect(mapped).toBeInstanceOf(ApplicationError);
    expect(mapped?.code).toBe(code);
    expect(mapped?.cause).toBe(error);
    expect(mapped?.message).not.toContain(listId);
  });

  it("leaves any other error alone, so MCP still reports it as INTERNAL", () => {
    const unexpected = new Error('relation "tasks" violates private constraint');
    expect(expectedRepositoryApplicationError(unexpected)).toBeNull();
    expect(expectedRepositoryApplicationError(new ApplicationError("CONFLICT", "x"))).toBeNull();
    expect(normalizeApplicationError(unexpected).code).toBe("INTERNAL");
  });

  it("wraps each method of an application, whether it throws or rejects", async () => {
    const missing = new TaskListNotFoundError(listId);
    const unexpected = new Error("private outage");
    const typed = new ApplicationError("INVALID_INPUT", "The task request was not valid.");
    const application = withExpectedRepositoryErrors({
      label: "kept",
      async rejects() {
        throw missing;
      },
      throws(): never {
        throw new TaskConflictError();
      },
      async fails() {
        throw unexpected;
      },
      async typed() {
        throw typed;
      },
      async answers(value: number) {
        return value + 1;
      },
      plain(this: { label: string }) {
        return this.label;
      }
    });

    await expect(application.rejects()).rejects.toMatchObject({
      code: "NOT_FOUND",
      cause: missing
    });
    expect(() => application.throws()).toThrow(
      expect.objectContaining({ code: "CONFLICT", cause: expect.any(TaskConflictError) })
    );
    await expect(application.fails()).rejects.toBe(unexpected);
    await expect(application.typed()).rejects.toBe(typed);
    await expect(application.answers(1)).resolves.toBe(2);
    expect(application.plain()).toBe("kept");
    expect(application.label).toBe("kept");
  });
});
