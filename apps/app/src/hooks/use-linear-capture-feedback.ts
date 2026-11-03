"use client";

import { notifications } from "@uredan/ui";
import { useCallback, useLayoutEffect, useRef } from "react";

import type { AzureDevOpsCaptureResult } from "@/lib/azure-devops-available-work-client";
import type { LinearCaptureResult } from "@/lib/linear-available-work-client";
import type { PlannerTask } from "@/lib/planner";
import { loadTaskSystemTask } from "@/lib/task-system-client";

type Input = {
  host: "planner" | "tasks";
  ownerId: string | null;
  enabled: boolean;
  onTaskLoaded: (task: PlannerTask) => void;
  onOpenTask: (task: PlannerTask, restoreFocus: () => boolean) => void;
  onViewTrash: () => void;
  announce: (message: string) => void;
};
type CaptureResult = Pick<
  LinearCaptureResult | AzureDevOpsCaptureResult,
  "provider" | "taskId" | "linkId" | "result"
>;
type Scope = { active: boolean; latest: number; id: string; owner: string };
const providerLabels = { linear: "Linear", azure_devops: "Azure DevOps" } as const;
type Operation = {
  result: CaptureResult;
  label: string;
  sequence: number;
  read: Promise<PlannerTask> | null;
  merged: PlannerTask | null;
  opening: boolean;
};

/** Confirmed capture feedback never dispatches or repeats a capture mutation. */
export function useLinearCaptureFeedback(input: Input) {
  const current = useRef(input);
  const scopeRef = useRef<Scope | null>(null);
  useLayoutEffect(() => {
    current.current = input;
  }, [input]);
  useLayoutEffect(() => {
    if (!input.enabled || !input.ownerId) return;
    const scope: Scope = {
      active: true,
      latest: 0,
      id: `${input.host}-linear-capture`,
      owner: input.ownerId
    };
    scopeRef.current = scope;
    return () => {
      scope.active = false;
      scopeRef.current = null;
      notifications.dismiss(scope.id);
    };
  }, [input.enabled, input.host, input.ownerId]);

  return useCallback(
    async (result: CaptureResult, destinationLabel: string) => {
      const scope = scopeRef.current;
      if (
        !scope?.active ||
        scope.owner !== input.ownerId ||
        scope.id !== `${input.host}-linear-capture` ||
        !input.enabled
      )
        return;
      const operation: Operation = {
        result,
        label: destinationLabel,
        sequence: ++scope.latest,
        read: null,
        merged: null,
        opening: false
      };
      const active = () => scope.active && scopeRef.current === scope;
      const latest = () => active() && scope.latest === operation.sequence;
      const provider = providerLabels[result.provider];
      const message =
        result.result === "created"
          ? `Added a task from ${provider} to ${operation.label}.`
          : `This ${provider} item is already linked to a Uredan task. Its placement is unchanged.`;
      const read = () => {
        operation.read ??= loadTaskSystemTask(result.taskId)
          .then((task) => {
            if (task.id !== result.taskId) throw new Error("Task identity did not match.");
            return task;
          })
          .finally(() => {
            operation.read = null;
          });
        return operation.read;
      };
      const mergeCreated = (task: PlannerTask) => {
        if (!active() || task.trashed || result.result !== "created" || operation.merged === task)
          return;
        operation.merged = task;
        current.current.onTaskLoaded(task);
      };
      const showTrash = () => {
        if (!latest()) return;
        const title = "The linked task is in Trash.";
        current.current.announce(title);
        notifications.action(title, {
          id: scope.id,
          description: "Its placement is unchanged.",
          action: {
            label: "View Trash",
            onClick: () => {
              if (active()) current.current.onViewTrash();
            }
          }
        });
      };
      const show = (description?: string) => {
        if (!latest()) return;
        notifications.action(message, {
          id: scope.id,
          description,
          action: {
            label: "View task",
            onClick: (event) => {
              // Keep read recovery available when this activation cannot load details.
              event.preventDefault();
              if (!active() || operation.opening) return;
              const trigger = event.currentTarget;
              operation.opening = true;
              show("Loading task details…");
              void read()
                .then((task) => {
                  if (!active()) return;
                  if (task.trashed) {
                    showTrash();
                    return;
                  }
                  mergeCreated(task);
                  show();
                  const dismissOpeningNotification = latest();
                  const restoreFocus = () => {
                    if (!active()) return false;
                    const host = current.current.host;
                    const rail =
                      document.getElementById(`${host}-linear-available-work`) ??
                      document.getElementById(`${host}-available-work`) ??
                      document.getElementById(`${host}-desktop-braindump`);
                    const target =
                      !dismissOpeningNotification &&
                      trigger.isConnected &&
                      trigger.getClientRects().length
                        ? trigger
                        : (rail?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ??
                          document.querySelector<HTMLElement>(
                            `[data-slot="braindump-toggle"][aria-controls="${host}-desktop-braindump"]`
                          ));
                    if (!target || !target.isConnected || !target.getClientRects().length)
                      return false;
                    requestAnimationFrame(() => {
                      if (active() && target.isConnected) target.focus();
                    });
                    return true;
                  };
                  // Sonner restores its previous focus on blur. Complete that
                  // handoff before the dialog applies its initial Close focus.
                  // WebKit does not always focus a pointer-activated button.
                  if (trigger.isConnected) trigger.focus({ preventScroll: true });
                  if (document.activeElement === trigger) trigger.blur();
                  if (dismissOpeningNotification) notifications.dismiss(scope.id);
                  current.current.onOpenTask(task, restoreFocus);
                })
                .catch(() => {
                  show(
                    "Capture confirmed. Task details could not be loaded. Use View task to retry."
                  );
                })
                .finally(() => {
                  operation.opening = false;
                });
            }
          }
        });
      };
      current.current.announce(message);
      show();
      if (result.result === "already_linked") return;
      try {
        const task = await read();
        if (!active()) return;
        if (task.trashed) {
          showTrash();
          return;
        }
        mergeCreated(task);
        if (latest())
          current.current.announce(`Added ${task.title} from ${provider} to ${operation.label}.`);
      } catch {
        show("Capture confirmed. Task details could not be loaded. Use View task to retry.");
      }
    },
    [input.enabled, input.host, input.ownerId]
  );
}
