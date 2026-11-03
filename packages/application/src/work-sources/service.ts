import { assertApplicationPrincipal, type ApplicationPrincipal } from "../principal";
import { readOnlyError, unavailableError } from "../errors";
import type { WorkSourceApplicationPorts } from "./ports";
import {
  taskExternalSourceUnlinkInputSchema,
  taskExternalSourceUnlinkOutputSchema,
  taskIntegrationSourceDetachInputSchema,
  taskIntegrationSourceDetachV2InputSchema,
  taskIntegrationSourceDetachOutputSchema,
  taskIntegrationSourcesListInputSchema,
  taskIntegrationSourcesListOutputSchema,
  taskIntegrationSourcesListV2OutputSchema,
  workItemCreateTaskInputSchema,
  workItemCreateTaskV2InputSchema,
  workItemCreateTaskV2OutputSchema,
  type WorkItemCreateTaskV2Input,
  type WorkItemCreateTaskV2Output,
  workItemCreateTaskOutputSchema,
  workSourceAvailableListInputSchema,
  workSourceAvailableListOutputSchema,
  workSourceAvailableListV2InputSchema,
  workSourceAvailableListV2OutputSchema,
  workSourceAvailableListV3InputSchema,
  workSourceAvailableListV3OutputSchema,
  taskIntegrationSourcesListV3OutputSchema,
  workItemCreateTaskV3InputSchema,
  workItemCreateTaskV3OutputSchema,
  type TaskIntegrationSourcesListV3Output,
  type WorkItemCreateTaskV3Input,
  type WorkItemCreateTaskV3Output,
  workSourceAvailableListV4InputSchema,
  workSourceAvailableListV4OutputSchema,
  type WorkSourceAvailableListV4Input,
  type WorkSourceAvailableListV4Output,
  type WorkSourceAvailableListV3Input,
  type WorkSourceAvailableListV3Output,
  type TaskExternalSourceUnlinkInput,
  type TaskExternalSourceUnlinkOutput,
  type TaskIntegrationSourceDetachInput,
  type TaskIntegrationSourceDetachOutput,
  type TaskIntegrationSourcesListInput,
  type TaskIntegrationSourcesListOutput,
  type TaskIntegrationSourcesListV2Output,
  type WorkItemCreateTaskInput,
  type WorkItemCreateTaskOutput,
  type WorkSourceAvailableListInput,
  type WorkSourceAvailableListOutput,
  type WorkSourceAvailableListV2Input,
  type WorkSourceAvailableListV2Output
} from "./schemas";

async function assertWritable(
  principal: ApplicationPrincipal,
  ports: WorkSourceApplicationPorts
): Promise<void> {
  if (!ports.mutations || !ports.entitlements) {
    throw unavailableError("Work sources are temporarily unavailable.");
  }
  if (
    !(await ports.entitlements.canWrite(principal.subject, (ports.clock ?? (() => new Date()))()))
  ) {
    throw readOnlyError();
  }
}

export function createWorkSourceApplication(ports: WorkSourceApplicationPorts) {
  return {
    async listAvailableV4(
      principal: ApplicationPrincipal,
      input: WorkSourceAvailableListV4Input
    ): Promise<WorkSourceAvailableListV4Output> {
      assertApplicationPrincipal(principal);
      principal.requireScope("work-sources:read");
      const parsed = workSourceAvailableListV4InputSchema.parse(input);
      if (!ports.projections.listAvailableV4)
        throw unavailableError("Work sources are temporarily unavailable.");
      const output = workSourceAvailableListV4OutputSchema.parse(
        await ports.projections.listAvailableV4(principal.subject, parsed)
      );
      if (output.provider !== parsed.provider)
        throw unavailableError("Work sources are temporarily unavailable.");
      return output;
    },
    async listAvailableV3(
      principal: ApplicationPrincipal,
      input: WorkSourceAvailableListV3Input
    ): Promise<WorkSourceAvailableListV3Output> {
      assertApplicationPrincipal(principal);
      principal.requireScope("work-sources:read");
      const parsed = workSourceAvailableListV3InputSchema.parse(input);
      if (!ports.projections.listAvailableV3)
        throw unavailableError("Work sources are temporarily unavailable.");
      const output = workSourceAvailableListV3OutputSchema.parse(
        await ports.projections.listAvailableV3(principal.subject, parsed)
      );
      if (output.provider !== parsed.provider)
        throw unavailableError("Work sources are temporarily unavailable.");
      return output;
    },
    async listAvailable(
      principal: ApplicationPrincipal,
      input: WorkSourceAvailableListInput
    ): Promise<WorkSourceAvailableListOutput> {
      assertApplicationPrincipal(principal);
      principal.requireScope("work-sources:read");
      const parsed = workSourceAvailableListInputSchema.parse(input);
      const output = await ports.projections.listAvailable(principal.subject, {
        ...parsed,
        allowedItemKinds: parsed.itemKind ? [parsed.itemKind] : ["issue", "pull_request"]
      });
      return workSourceAvailableListOutputSchema.parse({
        items: output.items,
        nextCursor: output.nextCursor,
        sourcesConfigured: output.sourcesConfigured
      });
    },

    async listAvailableV2(
      principal: ApplicationPrincipal,
      input: WorkSourceAvailableListV2Input
    ): Promise<WorkSourceAvailableListV2Output> {
      assertApplicationPrincipal(principal);
      principal.requireScope("work-sources:read");
      const parsed = workSourceAvailableListV2InputSchema.parse(input);
      return workSourceAvailableListV2OutputSchema.parse(
        await ports.projections.listAvailable(principal.subject, parsed)
      );
    },

    async createTaskV3(
      principal: ApplicationPrincipal,
      input: WorkItemCreateTaskV3Input
    ): Promise<WorkItemCreateTaskV3Output> {
      assertApplicationPrincipal(principal);
      principal.requireScope("work-sources:read");
      principal.requireScope("tasks:write");
      const parsed = workItemCreateTaskV3InputSchema.parse(input);
      await assertWritable(principal, ports);
      if (!ports.mutations!.createTaskV3)
        throw unavailableError("Work sources are temporarily unavailable.");
      const output = workItemCreateTaskV3OutputSchema.parse(
        await ports.mutations!.createTaskV3(principal.subject, parsed)
      );
      if (
        output.provider !== parsed.provider ||
        (parsed.provider !== "linear" && output.itemId !== parsed.itemId) ||
        JSON.stringify(output.requestedDestination) !== JSON.stringify(parsed.destination)
      )
        throw unavailableError("Work sources are temporarily unavailable.");
      return output;
    },

    async createTaskV2(
      principal: ApplicationPrincipal,
      input: WorkItemCreateTaskV2Input
    ): Promise<WorkItemCreateTaskV2Output> {
      assertApplicationPrincipal(principal);
      principal.requireScope("work-sources:read");
      principal.requireScope("tasks:write");
      const parsed = workItemCreateTaskV2InputSchema.parse(input);
      await assertWritable(principal, ports);
      if (!ports.mutations!.createTaskV2)
        throw unavailableError("Work sources are temporarily unavailable.");
      const output = workItemCreateTaskV2OutputSchema.parse(
        await ports.mutations!.createTaskV2(principal.subject, parsed)
      );
      if (
        output.provider !== parsed.provider ||
        (parsed.provider === "github" && output.itemId !== parsed.itemId) ||
        JSON.stringify(output.requestedDestination) !== JSON.stringify(parsed.destination)
      )
        throw unavailableError("Work sources are temporarily unavailable.");
      return output;
    },

    async createTask(
      principal: ApplicationPrincipal,
      input: WorkItemCreateTaskInput
    ): Promise<WorkItemCreateTaskOutput> {
      assertApplicationPrincipal(principal);
      principal.requireScope("work-sources:read");
      principal.requireScope("tasks:write");
      await assertWritable(principal, ports);
      return workItemCreateTaskOutputSchema.parse(
        await ports.mutations!.createTask(
          principal.subject,
          workItemCreateTaskInputSchema.parse(input)
        )
      );
    },

    async listTaskSources(
      principal: ApplicationPrincipal,
      input: TaskIntegrationSourcesListInput
    ): Promise<TaskIntegrationSourcesListOutput> {
      assertApplicationPrincipal(principal);
      principal.requireScope("tasks:read");
      const parsed = taskIntegrationSourcesListInputSchema.parse(input);
      if (!ports.projections.listTaskSources) {
        throw unavailableError("Task integration sources are temporarily unavailable.");
      }
      return taskIntegrationSourcesListOutputSchema.parse(
        await ports.projections.listTaskSources(principal.subject, parsed.taskId)
      );
    },

    async listTaskSourcesV2(
      principal: ApplicationPrincipal,
      input: TaskIntegrationSourcesListInput
    ): Promise<TaskIntegrationSourcesListV2Output> {
      assertApplicationPrincipal(principal);
      principal.requireScope("tasks:read");
      const parsed = taskIntegrationSourcesListInputSchema.parse(input);
      if (!ports.projections.listTaskSourcesV2)
        throw unavailableError("Task integration sources are temporarily unavailable.");
      return taskIntegrationSourcesListV2OutputSchema.parse(
        await ports.projections.listTaskSourcesV2(principal.subject, parsed.taskId)
      );
    },

    async listTaskSourcesV3(
      principal: ApplicationPrincipal,
      input: TaskIntegrationSourcesListInput
    ): Promise<TaskIntegrationSourcesListV3Output> {
      assertApplicationPrincipal(principal);
      principal.requireScope("tasks:read");
      const parsed = taskIntegrationSourcesListInputSchema.parse(input);
      if (!ports.projections.listTaskSourcesV3)
        throw unavailableError("Task integration sources are temporarily unavailable.");
      return taskIntegrationSourcesListV3OutputSchema.parse(
        await ports.projections.listTaskSourcesV3(principal.subject, parsed.taskId)
      );
    },

    async detachTaskSourceV3(
      principal: ApplicationPrincipal,
      input: TaskIntegrationSourceDetachInput
    ): Promise<TaskIntegrationSourceDetachOutput> {
      assertApplicationPrincipal(principal);
      principal.requireScope("tasks:write");
      const parsed = taskIntegrationSourceDetachV2InputSchema.parse(input);
      await assertWritable(principal, ports);
      if (!ports.mutations!.detachTaskSourceV3)
        throw unavailableError("Task integration sources are temporarily unavailable.");
      return taskIntegrationSourceDetachOutputSchema.parse(
        await ports.mutations!.detachTaskSourceV3(principal.subject, parsed)
      );
    },

    async detachTaskSourceV2(
      principal: ApplicationPrincipal,
      input: TaskIntegrationSourceDetachInput
    ): Promise<TaskIntegrationSourceDetachOutput> {
      assertApplicationPrincipal(principal);
      principal.requireScope("tasks:write");
      const parsed = taskIntegrationSourceDetachV2InputSchema.parse(input);
      await assertWritable(principal, ports);
      if (!ports.mutations!.detachTaskSourceV2)
        throw unavailableError("Task integration sources are temporarily unavailable.");
      return taskIntegrationSourceDetachOutputSchema.parse(
        await ports.mutations!.detachTaskSourceV2(principal.subject, parsed)
      );
    },

    async detachTaskSource(
      principal: ApplicationPrincipal,
      input: TaskIntegrationSourceDetachInput
    ): Promise<TaskIntegrationSourceDetachOutput> {
      assertApplicationPrincipal(principal);
      principal.requireScope("tasks:write");
      await assertWritable(principal, ports);
      if (!ports.mutations!.detachTaskSource) {
        throw unavailableError("Task integration sources are temporarily unavailable.");
      }
      return taskIntegrationSourceDetachOutputSchema.parse(
        await ports.mutations!.detachTaskSource(
          principal.subject,
          taskIntegrationSourceDetachInputSchema.parse(input)
        )
      );
    },

    async unlink(
      principal: ApplicationPrincipal,
      input: TaskExternalSourceUnlinkInput
    ): Promise<TaskExternalSourceUnlinkOutput> {
      assertApplicationPrincipal(principal);
      principal.requireScope("tasks:write");
      await assertWritable(principal, ports);
      return taskExternalSourceUnlinkOutputSchema.parse(
        await ports.mutations!.unlink(
          principal.subject,
          taskExternalSourceUnlinkInputSchema.parse(input)
        )
      );
    }
  };
}

export type WorkSourceApplication = ReturnType<typeof createWorkSourceApplication>;
