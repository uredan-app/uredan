import type {
  TaskExternalSourceUnlinkInput,
  TaskExternalSourceUnlinkOutput,
  TaskIntegrationSourceDetachInput,
  TaskIntegrationSourceDetachOutput,
  TaskIntegrationSourcesListOutput,
  TaskIntegrationSourcesListV2Output,
  WorkItemCreateTaskInput,
  WorkItemCreateTaskOutput,
  WorkSourceAvailableListV2Input,
  WorkSourceAvailableListV2Output
} from "./schemas";

export interface WorkSourceProjectionPort {
  listAvailable(
    ownerId: string,
    input: WorkSourceAvailableListV2Input & {
      allowedItemKinds?: ReadonlyArray<"issue" | "pull_request" | "discussion">;
    }
  ): Promise<WorkSourceAvailableListV2Output>;
  listTaskSources?(ownerId: string, taskId: string): Promise<TaskIntegrationSourcesListOutput>;
  listTaskSourcesV2?(ownerId: string, taskId: string): Promise<TaskIntegrationSourcesListV2Output>;
}

export interface WorkSourceMutationPort {
  createTask(ownerId: string, input: WorkItemCreateTaskInput): Promise<WorkItemCreateTaskOutput>;
  unlink(
    ownerId: string,
    input: TaskExternalSourceUnlinkInput
  ): Promise<TaskExternalSourceUnlinkOutput>;
  detachTaskSource?(
    ownerId: string,
    input: TaskIntegrationSourceDetachInput
  ): Promise<TaskIntegrationSourceDetachOutput>;
  detachTaskSourceV2?(
    ownerId: string,
    input: TaskIntegrationSourceDetachInput
  ): Promise<TaskIntegrationSourceDetachOutput>;
}

export interface WorkSourceEntitlementPort {
  canWrite(ownerId: string, now: Date): Promise<boolean>;
}

export interface WorkSourceApplicationPorts {
  projections: WorkSourceProjectionPort;
  mutations?: WorkSourceMutationPort;
  entitlements?: WorkSourceEntitlementPort;
  clock?: () => Date;
}
