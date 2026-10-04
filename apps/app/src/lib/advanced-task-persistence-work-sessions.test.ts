import { describe, expect, it, vi } from "vitest";

import type { TaskWorkSessionView } from "@uredan/db";

import {
  createAdvancedTaskPersistencePort,
  type AdvancedRepositories
} from "./advanced-task-persistence";

const ownerId = "11111111-1111-4111-8111-111111111111";
const taskId = "22222222-2222-4222-8222-222222222222";
const sessionId = "33333333-3333-4333-8333-333333333333";
const actor = { source: "browser" as const, clientId: null };
const session = {
  id: sessionId,
  ownerId,
  taskId,
  provider: "codex",
  clientName: "Codex",
  role: "worker",
  status: "working",
  referenceId: null,
  referenceUrl: null,
  version: 1,
  startedAt: new Date("2026-10-04T13:00:00.000Z"),
  updatedAt: new Date("2026-10-04T13:00:00.000Z"),
  finishedAt: null
} satisfies TaskWorkSessionView;

const publicSession = {
  id: sessionId,
  taskId,
  provider: "codex",
  clientName: "Codex",
  role: "worker",
  status: "working",
  referenceId: null,
  referenceUrl: null,
  version: 1,
  startedAt: "2026-10-04T13:00:00.000Z",
  updatedAt: "2026-10-04T13:00:00.000Z",
  finishedAt: null
};

function harness() {
  const workSessions = {
    listForTask: vi.fn().mockResolvedValue([session]),
    getById: vi.fn().mockResolvedValue({ session, taskVersion: 15 }),
    start: vi.fn().mockResolvedValue({ session, taskVersion: 15 }),
    update: vi.fn().mockResolvedValue({
      session: {
        ...session,
        status: "completed",
        version: 2,
        updatedAt: new Date("2026-10-04T13:30:00.000Z"),
        finishedAt: new Date("2026-10-04T13:30:00.000Z")
      },
      taskVersion: 16
    })
  };
  const repositories = { workSessions } as unknown as AdvancedRepositories;
  return { port: createAdvancedTaskPersistencePort({ repositories }), workSessions };
}

describe("work-session persistence public projection", () => {
  it("reads nonempty history and replay records without internal owner fields", async () => {
    const { port, workSessions } = harness();
    await expect(port.listWorkSessions(ownerId, taskId)).resolves.toEqual([publicSession]);
    await expect(port.getWorkSession(ownerId, sessionId, actor)).resolves.toEqual({
      session: publicSession,
      taskVersion: 15
    });
    expect(workSessions.listForTask).toHaveBeenCalledExactlyOnceWith(ownerId, taskId);
    expect(workSessions.getById).toHaveBeenCalledExactlyOnceWith(ownerId, sessionId, actor);
  });

  it("projects browser starts and completion without widening the public schema", async () => {
    const { port, workSessions } = harness();
    const start = {
      sessionId,
      taskId,
      provider: "codex",
      clientName: "Codex",
      role: "worker" as const,
      referenceId: null,
      referenceUrl: null,
      ...actor
    };
    await expect(
      port.startWorkSession(ownerId, { ...start, idempotencyKey: "start-session-command-0001" })
    ).resolves.toEqual({ session: publicSession, taskVersion: 15 });
    expect(workSessions.start).toHaveBeenCalledExactlyOnceWith(ownerId, start);

    const update = {
      sessionId,
      taskId,
      status: "completed" as const,
      expectedVersion: 1,
      ...actor
    };
    await expect(
      port.updateWorkSession(ownerId, { ...update, idempotencyKey: "finish-session-command-0001" })
    ).resolves.toEqual({
      session: {
        ...publicSession,
        status: "completed",
        version: 2,
        updatedAt: "2026-10-04T13:30:00.000Z",
        finishedAt: "2026-10-04T13:30:00.000Z"
      },
      taskVersion: 16
    });
    expect(workSessions.update).toHaveBeenCalledExactlyOnceWith(ownerId, update);
  });
});
