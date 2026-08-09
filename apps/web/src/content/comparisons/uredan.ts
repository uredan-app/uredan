export const UREDAN_PRODUCT_UPDATED_AT = "2026-08-09";
export const UREDAN_PRODUCT_UPDATED_LABEL = "August 9, 2026";

export const UREDAN_CURRENT_SUMMARY =
  "A day-first planner with rolling days, weekly Backlogs, an optional manual Timeline, and a full personal task library.";

export const UREDAN_CURRENT_DESCRIPTION =
  "Uredan combines a continuous day planner and Braindump with Lists, labels, due dates and times, recurrence, timezone-aware reminders with opt-in background browser notifications, checklists, private attachments, saved views, import, and offline-first capture.";

export const UREDAN_CURRENT_LIMITS =
  "Uredan remains single-user and web-first, with no external calendar integration, automatic schedule rebuilding, team projects, native apps, timers or actual-time tracking, voice capture, or general AI chat.";

export const uredanCurrentCapabilities = [
  {
    title: "Plan the day",
    description:
      "Use a continuous day rail, Weekly Backlogs, planned-time totals, and an optional manual Timeline with scheduled starts and duration resizing."
  },
  {
    title: "Keep a complete task system",
    description:
      "Organize with Lists and labels, due dates and times, recurrence, timezone-aware reminders with opt-in background browser notifications, checklists, saved views, search, filters, Files, Archive, and Trash."
  },
  {
    title: "Capture and recover",
    description:
      "Use contextual or global Quick Add, private attachments, previewed Uredan, generic, or Todoist CSV import, and offline-first capture on known devices."
  },
  {
    title: "Choose optional assistance",
    description:
      "When enabled, request bounded duration, existing-label, and grouping-title suggestions or connect an authenticated AI client through provider-neutral MCP access."
  }
] as const;
