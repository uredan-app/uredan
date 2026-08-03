import type {
  NormalizedPreferencesUpdateInput,
  NormalizedTaskAtomicUpdateInput,
  NormalizedTaskCreateInput,
  NormalizedTasksListInput,
  TaskPlacement,
  TaskPriority
} from "./schemas";

export interface ApplicationAccessRecord {
  timezone: string;
  canRead: boolean;
  canWrite: boolean;
  entitlementState: "trialing" | "active" | "canceling" | "past_due_grace" | "read_only";
  entitlementReason:
    "trial" | "paid" | "canceling" | "payment_grace" | "trial_expired" | "subscription_inactive";
  expiresAt: Date | null;
}

export interface ApplicationPreferenceRecord {
  timezone: string;
  colorMode: string | null;
  visualTheme: string | null;
}

export interface ApplicationAccountPort {
  /**
   * Loads persisted timezone and entitlement at the supplied instant. Adapters
   * should initialize the 72-hour trial idempotently before returning.
   */
  getAccess(subject: string, now: Date): Promise<ApplicationAccessRecord>;

  /**
   * Claims the persisted local date and transactionally rolls incomplete tasks.
   * Calling this more than once for the same owner/day must be harmless.
   */
  rollover(subject: string, today: string, now: Date): Promise<number>;

  getPreferences(subject: string): Promise<ApplicationPreferenceRecord>;

  updatePreferences(
    subject: string,
    input: NormalizedPreferencesUpdateInput
  ): Promise<ApplicationPreferenceRecord>;

  getWeeklyReviewCompletion(subject: string): Promise<string | null>;

  completeWeeklyReview(subject: string, weekStart: string): Promise<string>;
}

export interface ApplicationTaskRecord {
  id: string;
  title: string;
  notes: string | null;
  plannedMinutes: number | null;
  priority: TaskPriority;
  placement: TaskPlacement;
  completedAt: Date | null;
  rolloverCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export type ResolvedTaskListFilter = Exclude<
  NormalizedTasksListInput["filter"],
  { kind: "today" } | { kind: "default" }
>;

export interface ApplicationTaskListQuery {
  filter: ResolvedTaskListFilter;
  completed: boolean | undefined;
  query: string | undefined;
  limit: number;
  cursor: string | null;
}

export interface ApplicationTaskPage {
  tasks: ApplicationTaskRecord[];
  /**
   * An adapter-generated opaque continuation. It must not expose a raw numeric
   * offset, sort key, position key, owner ID, or database cursor.
   */
  nextCursor: string | null;
}

export interface ExactTaskList {
  placement: TaskPlacement;
  /** Complete ordered task ID union for this owner-scoped placement. */
  taskIds: string[];
}

export interface ApplicationTaskPort {
  list(subject: string, input: ApplicationTaskListQuery): Promise<ApplicationTaskPage>;

  get(subject: string, taskId: string): Promise<ApplicationTaskRecord | null>;

  /**
   * Returns every task in canonical order for one exact placement. This is used
   * to translate semantic anchors into an exact transactional reorder.
   */
  listPlacement(subject: string, placement: TaskPlacement): Promise<ApplicationTaskRecord[]>;

  create(subject: string, input: NormalizedTaskCreateInput): Promise<ApplicationTaskRecord>;

  update(
    subject: string,
    taskId: string,
    input: Omit<NormalizedTaskAtomicUpdateInput, "taskId">
  ): Promise<ApplicationTaskRecord>;

  setCompleted(
    subject: string,
    taskId: string,
    completed: boolean,
    now: Date
  ): Promise<ApplicationTaskRecord>;

  /**
   * Applies every affected list under the canonical owner lock and one
   * transaction, allocating a revision and task-change records for offline
   * replicas. The lists are exact unions, never partial patches.
   */
  reorderExact(subject: string, lists: ExactTaskList[]): Promise<ApplicationTaskRecord[]>;

  /**
   * Permanently deletes under the canonical owner lock and records a versioned
   * tombstone so browser replicas observe the deletion.
   */
  delete(subject: string, taskId: string): Promise<void>;
}

export interface ApplicationPorts {
  accounts: ApplicationAccountPort;
  tasks: ApplicationTaskPort;
}

export interface ApplicationServiceOptions {
  now?: () => Date;
}
