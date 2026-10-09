"use client";

import { taskSourceUnlinks } from "@/lib/task-source-unlink-runtime";
import { useLayoutEffect, useRef } from "react";
import { z } from "zod";

type Input = {
  mode: "live" | "mock";
  ownerId: string | null;
  onConfirmed(taskId: string, linkId: string): void | Promise<void>;
};
const uuid = z.uuid();

/** Host lifetime refresh remains active when the task inspector closes. */
export function useTaskSourceUnlinkRevalidation(input: Input) {
  const current = useRef(input);
  useLayoutEffect(() => {
    current.current = input;
  }, [input]);
  useLayoutEffect(() => {
    const parsed = uuid.safeParse(input.ownerId);
    const owner = input.mode === "live" && parsed.success ? parsed.data.toLowerCase() : null;
    taskSourceUnlinks.activateOwner(owner);
    if (!owner) return;
    let active = true;
    const unsubscribe = taskSourceUnlinks.subscribeOwner(owner, ({ event, taskId, linkId }) => {
      if (!active || event !== "confirmed") return;
      try {
        void Promise.resolve(current.current.onConfirmed(taskId, linkId)).catch(() => undefined);
      } catch {
        // A failed host refresh never changes a confirmed local unlink or replays it.
      }
    });
    return () => {
      active = false;
      unsubscribe();
      // Do not cancel an authorized intent or dismiss Undo during in-app navigation.
    };
  }, [input.mode, input.ownerId]);
}
