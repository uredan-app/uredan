"use client";

import { notifications } from "@uredan/ui";
import { createTaskSourceUnlinkCoordinator } from "./task-source-unlink-coordinator";

// A browser lifetime preserves Undo/original receipt intent across in-app routes.
// Notifications contain no task title or retained provider/account content.
export const taskSourceUnlinks = createTaskSourceUnlinkCoordinator({
  notify(notice) {
    const id = `linear-source-unlink:${notice.ownerId}:${notice.taskId}:${notice.linkId}`;
    if (notice.kind === "undo") {
      notifications.action(`Removed the ${notice.sourceLabel} link`, {
        id,
        duration: 5_000,
        action: {
          label: "Undo",
          onClick(event) {
            if (!notice.undo()) event.preventDefault();
          }
        }
      });
    } else if (notice.kind === "dismiss") {
      notifications.dismiss(id);
      notifications.dismiss(`${id}:offline`);
      notifications.dismiss(`${id}:rejected`);
      notifications.dismiss(`${id}:unknown`);
    } else if (notice.kind === "offline_cancel") {
      notifications.info(`${notice.sourceLabel} unlink was canceled while offline`, {
        id: `${id}:offline`,
        description: "The source link was kept."
      });
    } else if (notice.kind === "rejected") {
      notifications.error(`${notice.sourceLabel} link wasn’t removed`, {
        id: `${id}:rejected`,
        description: "Review the source link in task details before trying again."
      });
    } else {
      notifications.warning(`${notice.sourceLabel} unlink result not confirmed`, {
        id: `${id}:unknown`,
        description: "Open task details to check the original unlink."
      });
    }
  }
});
