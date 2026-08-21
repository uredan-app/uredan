import { assertApplicationPrincipal, type ApplicationPrincipal } from "../principal";
import { readOnlyError, unavailableError } from "../errors";
import type { WorkSourceApplicationPorts } from "./ports";
import {
  taskExternalSourceUnlinkInputSchema,
  taskExternalSourceUnlinkOutputSchema,
  workItemCreateTaskInputSchema,
  workItemCreateTaskOutputSchema,
  workSourceAvailableListInputSchema,
  workSourceAvailableListOutputSchema,
  type TaskExternalSourceUnlinkInput,
  type TaskExternalSourceUnlinkOutput,
  type WorkItemCreateTaskInput,
  type WorkItemCreateTaskOutput,
  type WorkSourceAvailableListInput,
  type WorkSourceAvailableListOutput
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
    async listAvailable(
      principal: ApplicationPrincipal,
      input: WorkSourceAvailableListInput
    ): Promise<WorkSourceAvailableListOutput> {
      assertApplicationPrincipal(principal);
      principal.requireScope("work-sources:read");
      const parsed = workSourceAvailableListInputSchema.parse(input);
      return workSourceAvailableListOutputSchema.parse(
        await ports.projections.listAvailable(principal.subject, parsed)
      );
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
