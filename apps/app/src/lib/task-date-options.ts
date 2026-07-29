import type { TaskDayOption } from "@uredan/ui";
import { addDays, endOfWeek, format, parseISO } from "date-fns";

function dateOnly(value: Date): string {
  return format(value, "yyyy-MM-dd");
}

export function thisWeekendDate(today: string): string {
  return dateOnly(endOfWeek(parseISO(today), { weekStartsOn: 1 }));
}

export function createDueDateOptions(today: string): TaskDayOption[] {
  const todayDate = parseISO(today);
  const candidates: TaskDayOption[] = [
    { value: today, label: "Today" },
    { value: dateOnly(addDays(todayDate, 1)), label: "Tomorrow" },
    { value: thisWeekendDate(today), label: "This weekend" },
    { value: dateOnly(addDays(todayDate, 7)), label: "In one week" },
    { value: null, label: "No due date" }
  ];
  const seen = new Set<string | null>();

  return candidates.filter(({ value }) => {
    if (seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}
