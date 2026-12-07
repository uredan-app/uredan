import {
  createTaskReminderRepository as createRepository,
  lockReminderScheduleWrite,
  type TaskRepositoryDatabase
} from "@uredan/db";

import { reminderWakeupsEnabled, signalDueWork } from "./due-work-wakeup";

export async function signalReminderSchedule(
  transaction: Pick<TaskRepositoryDatabase, "execute">,
  dueAt: Date
): Promise<void> {
  if (!reminderWakeupsEnabled()) return;
  await lockReminderScheduleWrite(transaction);
  await signalDueWork("deliver-reminders", dueAt);
}

export function createTaskReminderRepository(database?: TaskRepositoryDatabase) {
  return createRepository(database, signalReminderSchedule);
}
