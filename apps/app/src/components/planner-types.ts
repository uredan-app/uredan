import type { EntitlementView, PlannerTask, TaskPriority } from "@/lib/planner";
import type { BillingMode } from "@/lib/billing-mode";
import type { PricingPlanKey } from "@nunc/ui";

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
  priority: TaskPriority;
  plannedDate: string | null;
  backlogWeekStart: string | null;
};

export type UpdateTaskInput = Partial<Omit<CreateTaskInput, "notes" | "plannedMinutes">> & {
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
  onReorderTasks?: (lists: ReorderList[]) => MaybePromise<PlannerTask[] | void>;
  onDeleteTask?: (taskId: string) => MaybePromise<void>;
  onCheckout?: (plan: PricingPlanKey) => MaybePromise<string | void>;
  onOpenSettings?: () => void;
  onSignOut?: () => MaybePromise<void>;
};

export type PlannerClientProps = {
  initialTasks: PlannerTask[];
  initialStartDate: string;
  initialToday: string;
  entitlement: EntitlementView;
  user: PlannerUser;
  /**
   * Mock mode persists only in this browser. Live mode uses the authenticated,
   * owner-scoped task API when an explicit callback is not supplied.
   */
  mode?: "mock" | "live";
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
