import type { EntitlementView, PlannerTask, TaskPriority } from "@/lib/planner";
import type { BillingMode } from "@/lib/billing-mode";
import type { WeeklyReviewPrompt } from "@/lib/weekly-review";
import type { PlannerQuickLinksAccountState } from "@/lib/planner-quick-links";
import type { AppearancePreferences } from "@uredan/brand";
import type { PricingPlanKey } from "@uredan/ui";

export type PlannerUser = {
  id?: string;
  name?: string | null;
  email: string;
  avatarUrl?: string | null;
  timeZone: string;
};

export type CreateTaskInput = {
  title: string;
  notes?: string;
  plannedMinutes?: number;
  plannedStartMinutes?: number | null;
  priority: TaskPriority;
  plannedDate: string | null;
  backlogWeekStart: string | null;
  dueDate?: string | null;
  dueTime?: string | null;
};

export type UpdateTaskInput = Partial<
  Omit<CreateTaskInput, "notes" | "plannedMinutes" | "dueDate" | "dueTime">
> & {
  notes?: string | null;
  plannedMinutes?: number | null;
  completed?: boolean;
};

export type ReorderList = {
  plannedDate: string | null;
  backlogWeekStart: string | null;
  taskIds: string[];
};

/** @deprecated Use ReorderList. */
export type ReorderedTask = Pick<
  PlannerTask,
  "id" | "plannedDate" | "backlogWeekStart" | "sortKey"
>;

type MaybePromise<T> = T | Promise<T>;

export type PlannerMutationCallbacks = {
  onCreateTask?: (input: CreateTaskInput) => MaybePromise<PlannerTask | void>;
  onUpdateTask?: (taskId: string, input: UpdateTaskInput) => MaybePromise<PlannerTask | void>;
  onToggleTask?: (taskId: string, completed: boolean) => MaybePromise<PlannerTask | void>;
  onSetTaskDue?: (
    taskId: string,
    dueDate: string | null,
    dueTime: string | null
  ) => MaybePromise<PlannerTask | void>;
  onReorderTasks?: (lists: ReorderList[]) => MaybePromise<PlannerTask[] | void>;
  onReorderOrganization?: (taskIds: string[]) => MaybePromise<PlannerTask[] | void>;
  onDeleteTask?: (taskId: string) => MaybePromise<void>;
  onCheckout?: (plan: PricingPlanKey) => MaybePromise<string | void>;
  onOpenSettings?: () => void;
  onSignOut?: () => MaybePromise<void>;
};

export type PlannerClientProps = {
  initialTasks: PlannerTask[];
  /** Enables bounded, user-reviewed AI suggestions when the server rollout is configured. */
  aiTaskSuggestionsEnabled?: boolean;
  /**
   * Owner preference for automatic new-task duration. It only decides whether a
   * new card shows duration progress; the server remains authoritative.
   */
  automaticDurationEnabled?: boolean;
  /** Enables read-only external event reads only while Plan or Timeline is open. */
  calendarEventsEnabled?: boolean;
  /** Enables the provider-neutral Available work projection. */
  workSourcesEnabled?: boolean;
  /** Enables Linear reads only for the exact registered manifest and protected owner. */
  linearWorkSourcesEnabled?: boolean;
  azureDevOpsWorkSourcesEnabled?: boolean;
  /** Reads retained Azure DevOps provenance in task details for eligible owners only. */
  azureDevOpsTaskSourcesEnabled?: boolean;
  /** Opaque cursor for explicitly loading the next bounded server page. */
  initialNextCursor?: string | null;
  initialStartDate: string;
  initialToday: string;
  /** Selects a specific day on first render while preserving the real local-day marker. */
  initialSelectedDate?: string;
  /** Optional first-Monday review state prepared by the authenticated server route. */
  initialWeeklyReview?: WeeklyReviewPrompt | null;
  /** Owner-scoped quick-link configuration prepared by the authenticated server route. */
  initialPlannerQuickLinks?: PlannerQuickLinksAccountState | null;
  /**
   * Server-authoritative appearance for online renders. The offline restore
   * shell omits it and uses ThemeRuntime's validated cookie-backed value.
   */
  appearance?: AppearancePreferences;
  offlineAccessEndsAt: string;
  /**
   * Opaque server-issued binding between this page and its authenticated
   * planner owner. It is deliberately omitted from the cached offline shell.
   */
  syncScopeToken?: string | null;
  entitlement: EntitlementView;
  user: PlannerUser;
  /**
   * Mock mode persists only in this browser. Live mode uses the authenticated,
   * owner-scoped task API when an explicit callback is not supplied.
   */
  mode?: "mock" | "live";
  /**
   * Keeps mock preview reads and controls deterministic while sending writes
   * through the live HTTP transport so browser tests can exercise rollback.
   */
  previewMutationFailures?: boolean;
  /** Opens the requested primary mobile surface without changing planner placement. */
  initialMobileView?: "planner" | "braindump";
  /**
   * Enables the durable authenticated replica. The explicit flag keeps
   * mock-only failure fixtures on the legacy callback path even when they
   * exercise live-route error handling.
   */
  offlineEnabled?: boolean;
  /**
   * Hydrates a cached data-free shell. Sync stays disabled until a hard online
   * navigation validates the current server session and owner again.
   */
  offlineRestore?: boolean;
  /**
   * Controls whether pricing actions use demo checkout, live Stripe, or remain
   * visibly unavailable while the billing integration is deferred.
   */
  billingMode?: BillingMode;
  mutations?: PlannerMutationCallbacks;
  /**
   * A caller-stable namespace for preview persistence. Defaults to the user ID
   * or email. It is ignored when server mutation callbacks are supplied.
   */
  persistenceKey?: string;
};
