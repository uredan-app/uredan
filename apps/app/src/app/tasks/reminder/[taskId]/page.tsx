import { ApplicationError } from "@nunc/application";
import { buttonVariants, cn } from "@nunc/ui";
import { ArrowLeftIcon, CalendarDaysIcon, CheckCircle2Icon, Trash2Icon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";

import { RouteQuickAdd, type RouteQuickAddProps } from "@/components/route-quick-add";
import {
  getReadableBrowserTaskApplication,
  type BrowserTaskPayload
} from "@/lib/task-application-server";
import {
  getReadablePlannerContext,
  loadPlanner,
  PlannerAuthenticationError
} from "@/lib/planner-server";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { isMockAuthMode } from "@/lib/runtime";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Reminder",
  description: "Review the current state of a Nunc reminder."
};

async function findCurrentTask(
  requestHeaders: Headers,
  taskId: string
): Promise<BrowserTaskPayload | null> {
  const browser = await getReadableBrowserTaskApplication(requestHeaders);
  try {
    const result = await browser.application.get(browser.principal, { taskId });
    return browser.serializeTask(result.task);
  } catch (error) {
    if (!(error instanceof ApplicationError) || error.code !== "NOT_FOUND") throw error;
    return null;
  }
}

async function loadQuickAdd(requestHeaders: Headers): Promise<RouteQuickAddProps> {
  if (isMockAuthMode()) {
    const planner = await loadPlanner(requestHeaders);
    return {
      offlineReplicaOwnerId: null,
      offlineReplicaSessionBinding: null,
      canWrite: planner.entitlement.canWrite,
      mode: planner.mode,
      today: planner.today
    };
  }

  const context = await getReadablePlannerContext(requestHeaders);
  return {
    offlineReplicaOwnerId: context.session.user.id,
    offlineReplicaSessionBinding: createPlannerSyncScopeToken(
      context.session.user.id,
      context.session.session.id
    ),
    canWrite: context.entitlement.canWrite,
    mode: "live",
    today: context.today
  };
}

export default async function ReminderTaskPage({
  params
}: {
  params: Promise<{ taskId: string }>;
}) {
  const parsedTaskId = z.uuid().safeParse((await params).taskId);
  if (!parsedTaskId.success) redirect("/tasks/today");
  const requestHeaders = new Headers(await headers());
  const [task, quickAdd] = await Promise.all([
    isMockAuthMode() ? Promise.resolve(null) : findCurrentTask(requestHeaders, parsedTaskId.data),
    loadQuickAdd(requestHeaders)
  ]).catch((error) => {
    if (error instanceof PlannerAuthenticationError) {
      redirect(`/sign-in?returnTo=/tasks/reminder/${parsedTaskId.data}`);
    }
    throw error;
  });

  return (
    <main className="min-h-dvh bg-stone-50 pb-[max(7rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-[max(1.5rem,env(safe-area-inset-top))] sm:pb-[max(2.5rem,env(safe-area-inset-bottom))] sm:pl-[max(1.5rem,env(safe-area-inset-left))] sm:pr-[max(1.5rem,env(safe-area-inset-right))] sm:pt-[max(2.5rem,env(safe-area-inset-top))]">
      <div className="mx-auto max-w-2xl">
        <div className="flex items-center justify-between gap-3">
          <Link
            href="/tasks/today"
            className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "-ml-2")}
          >
            <ArrowLeftIcon />
            Back to Tasks
          </Link>
          <RouteQuickAdd {...quickAdd} />
        </div>
        <article className="mt-6 rounded-xl border bg-white p-5 sm:p-6">
          <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
            Reminder
          </p>
          {task ? (
            <>
              <h1 className="mt-2 text-2xl font-semibold tracking-tight">{task.title}</h1>
              <div className="mt-4 flex flex-wrap gap-2 text-sm text-muted-foreground">
                {task.deletedAt ? (
                  <span className="inline-flex items-center gap-1.5">
                    <Trash2Icon className="size-4" aria-hidden="true" />
                    In Trash
                  </span>
                ) : task.completedAt ? (
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2Icon className="size-4" aria-hidden="true" />
                    Completed
                  </span>
                ) : (
                  <span>Active</span>
                )}
                {task.dueDate ? (
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarDaysIcon className="size-4" aria-hidden="true" />
                    Due {task.dueDate}
                    {task.dueTime ? ` at ${task.dueTime}` : ""}
                  </span>
                ) : null}
              </div>
              {task.notes ? (
                <p className="mt-5 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
                  {task.notes}
                </p>
              ) : null}
              <div className="mt-6">
                <Link
                  href={task.deletedAt ? "/tasks/trash" : "/tasks/all"}
                  className={buttonVariants()}
                >
                  Open in Tasks
                </Link>
              </div>
            </>
          ) : (
            <>
              <h1 className="mt-2 text-2xl font-semibold tracking-tight">
                This task is no longer available
              </h1>
              <p className="mt-3 text-sm leading-6 text-muted-foreground">
                It may have been permanently deleted. The notification cannot restore or change task
                state.
              </p>
              <div className="mt-6">
                <Link href="/tasks/today" className={buttonVariants()}>
                  Open Tasks
                </Link>
              </div>
            </>
          )}
        </article>
      </div>
    </main>
  );
}
