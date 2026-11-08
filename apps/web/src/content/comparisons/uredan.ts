export const UREDAN_PRODUCT_UPDATED_AT = "2026-11-08";
export const UREDAN_PRODUCT_UPDATED_LABEL = "November 8, 2026";

export const UREDAN_CURRENT_SUMMARY =
  "A day-first planner with rolling days, weekly Backlogs, an optional manual Timeline, and a full personal task library.";

export const UREDAN_CURRENT_DESCRIPTION =
  "Uredan combines a continuous day planner and Braindump with Lists, labels, due dates and times, recurrence, timezone-aware reminders with opt-in background browser notifications, checklists, private attachments, saved views, import, and offline-first capture. When enabled for your account, read-only Google Calendar events and selected linked GitHub work add context without changing their source systems.";

export const UREDAN_CURRENT_LIMITS =
  "Uredan remains single-user and web-first. Optional Google Calendar access is read-only, with no calendar publishing or automatic schedule rebuilding, team projects, native apps, timers or actual-time tracking, voice capture, or general AI chat.";

export const uredanCurrentCapabilities = [
  {
    title: "Plan the day",
    description:
      "Use a continuous day rail, Weekly Backlogs, planned-time totals, optional guided daily planning, and a manual Timeline with scheduled starts and duration resizing."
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
      "When enabled, request bounded duration, existing-label, and grouping-title suggestions. MCP access is limited to the approved ChatGPT and Codex owner cohort; public connection setup remains unavailable."
  }
] as const;
