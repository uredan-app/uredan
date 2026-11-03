import type {
  TaskExternalSourceUnlinkInput,
  TaskExternalSourceUnlinkOutput,
  TaskIntegrationSourceDetachInput,
  TaskIntegrationSourceDetachOutput,
  TaskIntegrationSourcesListOutput,
  TaskIntegrationSourcesListV2Output,
  WorkItemCreateTaskInput,
  WorkItemCreateTaskV2Input,
  WorkItemCreateTaskV2Output,
  WorkItemCreateTaskOutput,
  WorkSourceAvailableListV2Input,
  WorkSourceAvailableListV2Output,
  WorkSourceAvailableListV3Input,
  WorkSourceAvailableListV3Output,
  WorkSourceAvailableListV4Input,
  WorkSourceAvailableListV4Output
} from "./schemas";

export interface WorkSourceProjectionPort {
  listAvailableV4?(
    ownerId: string,
    input: WorkSourceAvailableListV4Input
  ): Promise<WorkSourceAvailableListV4Output>;
  listAvailableV3?(
    ownerId: string,
    input: WorkSourceAvailableListV3Input
  ): Promise<WorkSourceAvailableListV3Output>;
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
  createTaskV2?(
    ownerId: string,
    input: WorkItemCreateTaskV2Input
  ): Promise<WorkItemCreateTaskV2Output>;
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
