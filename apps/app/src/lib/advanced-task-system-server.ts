import {
  ApplicationError,
  createAdvancedTaskApplication,
  createBrowserPrincipal,
  requireTaskScope,
  type AdvancedTaskApplication,
  type AdvancedTaskApplicationDependencies,
  type AdvancedTaskApplicationPort,
  type ApplicationPrincipal,
  type TaskApplicationPorts,
  type TaskWorkSessionActor,
  type TaskScope
} from "@uredan/application";
import {
  AdvancedEntityConflictError,
  AdvancedEntityNotFoundError,
  AdvancedEntityVersionConflictError,
  AdvancedMutationReplayConflictError,
  advancedReceiptOperation,
  createAdvancedMutationReceiptRepository,
  createProfileRepository
} from "@uredan/db";
import { z } from "zod";

import {
  advancedMutationResources,
  createAdvancedRepositories,
  createAdvancedTaskPersistencePort,
  replayAdvancedTaskMutation,
  type AdvancedRepositories
} from "./advanced-task-persistence";
import {
  getReadableTaskSystemContext,
  prepareTaskSystemMutation,
  taskSystemRequestHash,
  taskSystemRouteError,
  type TaskSystemContext
} from "./task-system-server";

export type AdvancedBrowserTaskContext = Readonly<{
  ownerId: string;
  today: string;
  timezone: string;
  now: string;
}>;

export type AdvancedBrowserTaskApplication = Readonly<{
  application: AdvancedTaskApplication;
  principal: ApplicationPrincipal;
}>;

type ExecuteIdempotently = AdvancedTaskApplicationDependencies["executeIdempotently"];

function assertOwner(context: AdvancedBrowserTaskContext, ownerId: string): void {
  if (ownerId !== context.ownerId) {
    throw new ApplicationError("NOT_FOUND", "The requested item was not found.");
  }
}

function createDatabaseIdempotency(
  context: AdvancedBrowserTaskContext,
  options: {
    getRepositories(): AdvancedRepositories;
    setRepositories(repositories: AdvancedRepositories): void;
    port: AdvancedTaskApplicationPort;
    workSessionActor?: TaskWorkSessionActor;
  }
): ExecuteIdempotently {
  const receipts = createAdvancedMutationReceiptRepository();

  return async (input, mutation) => {
    assertOwner(context, input.ownerId);
    let executed = false;
    let value: unknown;
    const receipt = await receipts.executeOnce(
      context.ownerId,
      {
        idempotencyKey: input.idempotencyKey,
        operation: input.operation,
        fingerprint: taskSystemRequestHash(
          advancedReceiptOperation(input.operation),
          options.workSessionActor?.source === "mcp" &&
            (input.operation === "work_sessions.start" ||
              input.operation === "work_sessions.update")
            ? { payload: input.payload, actor: options.workSessionActor }
            : input.payload
        )
      },
      async (database) => {
        const previous = options.getRepositories();
        options.setRepositories(createAdvancedRepositories(database));
        try {
          value = await mutation();
          executed = true;
          return {
            resources: advancedMutationResources(input.operation, value)
          };
        } finally {
          options.setRepositories(previous);
        }
      }
    );

    if (receipt.replayed) {
      return replayAdvancedTaskMutation({
        operation: input.operation,
        ownerId: input.ownerId,
        payload: input.payload,
        localToday: context.today,
        workSessionActor: options.workSessionActor,
        repositories: options.getRepositories(),
        port: options.port
      }) as ReturnType<typeof mutation> extends Promise<infer TResult> ? TResult : never;
    }
    if (!executed) {
      throw new ApplicationError("UNAVAILABLE", "The task service is temporarily unavailable.");
    }
    return value as Awaited<ReturnType<typeof mutation>>;
  };
}

export function createAdvancedTaskApplicationPorts(
  context: AdvancedBrowserTaskContext,
  options: {
    port?: AdvancedTaskApplicationPort;
    executeIdempotently?: ExecuteIdempotently;
    workSessionActor?: TaskWorkSessionActor;
  } = {}
): Required<Pick<TaskApplicationPorts, "advanced" | "advancedIdempotency">> {
  let activeRepositories: AdvancedRepositories | undefined;
  const getActiveRepositories = () => (activeRepositories ??= createAdvancedRepositories());
  const port =
    options.port ??
    createAdvancedTaskPersistencePort({
      getRepositories: getActiveRepositories,
      repositoriesFor: createAdvancedRepositories
    });
  const executeIdempotently =
    options.executeIdempotently ??
    createDatabaseIdempotency(context, {
      getRepositories: getActiveRepositories,
      setRepositories(repositories) {
        activeRepositories = repositories;
      },
      port,
      workSessionActor: options.workSessionActor
    });
  return { advanced: port, advancedIdempotency: { execute: executeIdempotently } };
}

export function createAdvancedBrowserTaskApplication(
  context: AdvancedBrowserTaskContext,
  options: {
    port?: AdvancedTaskApplicationPort;
    executeIdempotently?: ExecuteIdempotently;
  } = {}
): AdvancedBrowserTaskApplication {
  const ports = createAdvancedTaskApplicationPorts(context, options);
  const principal = createBrowserPrincipal(context.ownerId);
  const application = createAdvancedTaskApplication({
    port: ports.advanced,
    prepare(candidate, scope) {
      assertOwner(context, candidate.ownerId);
      requireTaskScope(candidate, scope);
      return Promise.resolve({
        localToday: context.today,
        timezone: context.timezone,
        now: context.now
      });
    },
    executeIdempotently: ports.advancedIdempotency.execute
  });
  return { application, principal };
}

async function advancedContext(context: TaskSystemContext): Promise<AdvancedBrowserTaskContext> {
  const profile = await createProfileRepository().get(context.ownerId);
  if (!profile) {
    throw new ApplicationError("UNAVAILABLE", "The task service is temporarily unavailable.");
  }
  return {
    ownerId: context.ownerId,
    today: context.today,
    timezone: profile.timezone,
    now: context.now.toISOString()
  };
}

export async function getReadableAdvancedBrowserTaskApplication(
  requestHeaders: Headers
): Promise<AdvancedBrowserTaskApplication> {
  const context = await getReadableTaskSystemContext(requestHeaders);
  return createAdvancedBrowserTaskApplication(await advancedContext(context));
}

export async function prepareAdvancedBrowserTaskApplicationMutation(
  request: Request
): Promise<AdvancedBrowserTaskApplication> {
  const context = await prepareTaskSystemMutation(request);
  return createAdvancedBrowserTaskApplication(await advancedContext(context));
}

export async function readAdvancedTaskJsonObject(
  request: Request
): Promise<Record<string, unknown>> {
  return z.record(z.string(), z.unknown()).parse(await request.json());
}

export function parseAdvancedTaskRouteId(value: string): string {
  return z.uuid().parse(value);
}

export function parseAdvancedArchivedQuery(value: string | null): boolean | "all" {
  return z
    .enum(["false", "true", "all"])
    .default("false")
    .transform((candidate) => (candidate === "all" ? "all" : candidate === "true"))
    .parse(value ?? undefined);
}

function advancedErrorBody(
  status: number,
  code: string,
  message: string,
  details: Record<string, unknown> = {}
): Response {
  return Response.json(
    { error: message, code, ...details },
    {
      status,
      headers: {
        "Cache-Control": "no-store"
      }
    }
  );
}

export function advancedTaskSystemRouteError(error: unknown): Response {
  if (error instanceof AdvancedEntityVersionConflictError) {
    return advancedErrorBody(
      409,
      "version_conflict",
      "The requested item changed. Refresh and try again.",
      {
        expectedVersion: error.expectedVersion,
        currentVersion: error.actualVersion
      }
    );
  }
  if (error instanceof AdvancedMutationReplayConflictError) {
    return advancedErrorBody(
      409,
      "idempotency_key_reused",
      "The idempotency key was already used for a different request."
    );
  }
  if (error instanceof AdvancedEntityNotFoundError) {
    return advancedErrorBody(404, "not_found", "The requested item was not found.");
  }
  if (error instanceof AdvancedEntityConflictError) {
    return advancedErrorBody(
      409,
      "task_conflict",
      "The requested item changed. Refresh and try again."
    );
  }
  return taskSystemRouteError(error);
}

export type { TaskScope };
