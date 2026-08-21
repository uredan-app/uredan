import type {
  TaskExternalSourceUnlinkInput,
  TaskExternalSourceUnlinkOutput,
  WorkItemCreateTaskInput,
  WorkItemCreateTaskOutput,
  WorkSourceAvailableListInput,
  WorkSourceAvailableListOutput
} from "./schemas";

export interface WorkSourceProjectionPort {
  listAvailable(
    ownerId: string,
    input: WorkSourceAvailableListInput
  ): Promise<WorkSourceAvailableListOutput>;
}

export interface WorkSourceMutationPort {
  createTask(ownerId: string, input: WorkItemCreateTaskInput): Promise<WorkItemCreateTaskOutput>;
  unlink(
    ownerId: string,
    input: TaskExternalSourceUnlinkInput
  ): Promise<TaskExternalSourceUnlinkOutput>;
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
