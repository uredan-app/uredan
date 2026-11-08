import { COMPARISON_REVIEWED_AT, type ComparisonGroup } from "@/content/comparisons/model";

export const comparisonGroups = [
  {
    slug: "daily-planner-apps",
    name: "Daily planner apps",
    relationship: "Direct competitors",
    eyebrow: "Direct alternatives",
    description:
      "Compare Uredan with daily planner apps built around choosing, sequencing, timing, and completing the work that belongs today.",
    introduction:
      "Daily planners turn a backlog into a believable day. The closest Uredan alternatives differ less on whether they can store a task and more on how much ritual, calendar structure, automation, and setup they place around that daily decision.",
    decisionCriteria: [
      {
        title: "How you want to see the day",
        description:
          "Choose between Uredan’s day-first rail with an optional manual Timeline, a calendar-connected timeline, a guided ritual, or a single-task focus queue."
      },
      {
        title: "How much setup feels useful",
        description:
          "Some planners work immediately with a task and a date; others become valuable after calendars, projects, or integrations are configured."
      },
      {
        title: "How plans should change",
        description:
          "Look at manual movement, unfinished-task rollover, capacity feedback, and automatic rescheduling before committing."
      }
    ],
    faq: [
      {
        question: "What makes an app a direct Uredan competitor?",
        answer:
          "A direct competitor makes daily planning—not only task storage, calendar viewing, or team projects—the center of the product experience."
      },
      {
        question: "Should a daily planner include a calendar?",
        answer:
          "Calendar context can help when fixed events affect your day. Uredan keeps a day-first rail and optional manual Timeline, with read-only Google Calendar events when enabled for your account. It does not publish or edit calendar events."
      },
      {
        question: "Which daily planner is the simplest?",
        answer:
          "Simplicity depends on the workflow you want to keep. Compare the number of concepts you must maintain after capture: dates, projects, integrations, rituals, priorities, and automated schedules."
      }
    ],
    reviewedAt: COMPARISON_REVIEWED_AT
  },
  {
    slug: "task-management-apps",
    name: "Task management apps",
    relationship: "Adjacent alternatives",
    eyebrow: "Task-list alternatives",
    description:
      "Compare Uredan’s day-first planner and personal Tasks library with broader task management apps built around projects, collaboration, integrations, and native clients.",
    introduction:
      "Task managers are strong systems of record. Uredan now includes Lists, labels, smart and saved views, search and filters, due dates, recurrence, reminders, checklists, imports, and private attachments, while keeping those tools subordinate to one question: what belongs in a realistic day, and what should stay safely unscheduled?",
    decisionCriteria: [
      {
        title: "Breadth or daily focus",
        description:
          "Decide whether you need team projects, broad integrations, and many configurable work models or a personal task library anchored by a readable daily plan."
      },
      {
        title: "Personal or shared work",
        description:
          "Several task managers support shared projects, assignment, and comments. Uredan remains intentionally single-user and does not add team or project workflows."
      },
      {
        title: "Platform and ecosystem",
        description:
          "Native apps, wearables, email capture, browser extensions, and operating-system integrations can matter more than the planning method; Uredan remains an installable web app rather than a native platform client."
      }
    ],
    faq: [
      {
        question: "Is Uredan a to-do list app?",
        answer:
          "Yes, but it is designed around daily planning. Its Tasks library adds Lists, labels, saved views, due dates, recurrence, reminders, checklists, imports, private attachments, and Trash without replacing the rolling Planner, weekly Backlog, or Braindump."
      },
      {
        question: "When is a general task manager a better fit?",
        answer:
          "Choose one when you need projects, teams, collaboration, broad integrations, or native platform apps more than a dedicated personal daily-planning surface."
      },
      {
        question: "Can a task manager and Uredan be used together?",
        answer:
          "They can. Uredan can show read-only Google Calendar events and explicitly capture selected GitHub work when enabled for your account. Other task-manager integrations are not implied; choose the source of truth and move selected personal work deliberately."
      }
    ],
    reviewedAt: COMPARISON_REVIEWED_AT
  },
  {
    slug: "calendar-and-auto-scheduling-apps",
    name: "Calendar and auto-scheduling apps",
    relationship: "Adjacent alternatives",
    eyebrow: "Calendar-first alternatives",
    description:
      "Compare Uredan’s optional manual task Timeline with calendar-first planners that connect events, time-block work, or automatically rebuild a schedule around availability and priorities.",
    introduction:
      "Calendar and auto-scheduling tools treat open calendar time as the planning canvas. They can protect focus blocks and recalculate a schedule when meetings move. Uredan remains day-first, with optional fixed task starts and read-only Google Calendar context when enabled for your account; it does not publish calendar blocks or automatically rebuild your schedule.",
    decisionCriteria: [
      {
        title: "Manual or automatic control",
        description:
          "Decide whether you want to choose each day, order, and optional Timeline start yourself or give rules, deadlines, calendar access, and availability to an auto-scheduler."
      },
      {
        title: "Calendar access",
        description:
          "Calendar-first tools need calendar data to deliver their main benefit. Uredan works without a connection and can optionally show read-only Google Calendar events when enabled for your account."
      },
      {
        title: "Precision of the plan",
        description:
          "Uredan lets an estimate and order remain enough, then adds a manual Timeline start when an exact hour helps. Calendar-first products make timed placement the primary plan."
      }
    ],
    faq: [
      {
        question: "Does Uredan automatically schedule tasks?",
        answer:
          "No. You choose the day, order, estimate, and any exact Timeline start. Optional AI suggestions can draft a duration or match existing labels, but they never connect a calendar, place a task, or rebuild the schedule."
      },
      {
        question: "Who benefits most from auto-scheduling?",
        answer:
          "People with meeting-heavy calendars, firm deadlines, and many movable tasks often gain the most from a system that can repeatedly rebuild time blocks."
      },
      {
        question: "Why choose day planning instead of time blocking?",
        answer:
          "Day planning keeps exact times optional. Uredan can show sequence and capacity in the day rail, then use its manual Timeline only for tasks whose start time is worth maintaining."
      }
    ],
    reviewedAt: COMPARISON_REVIEWED_AT
  },
  {
    slug: "project-and-workspace-tools",
    name: "Project and workspace tools",
    relationship: "Indirect alternatives",
    eyebrow: "Workspace alternatives",
    description:
      "Compare Uredan with project and workspace tools that organize tasks alongside documents, boards, databases, and team coordination.",
    introduction:
      "Workspace tools can model almost any process and keep context beside the work. That flexibility is valuable for projects and teams, but a personal daily plan often has to be designed and maintained inside the larger system. Uredan supplies that opinionated daily layer from the start.",
    decisionCriteria: [
      {
        title: "Personal day or shared system",
        description:
          "Choose an individual planning surface for daily execution or a shared workspace when ownership, status, and cross-team context come first."
      },
      {
        title: "Ready-made or configurable",
        description:
          "Uredan provides one opinionated planner and personal task library. Workspace tools trade immediate focus for project schemas, templates, permissions, views, and general automation."
      },
      {
        title: "Where context belongs",
        description:
          "Uredan can keep notes, checklists, labels, and private task attachments with an action. Documents, databases, project artifacts, and shared knowledge still fit naturally in a workspace."
      }
    ],
    faq: [
      {
        question: "Why compare Uredan with project tools?",
        answer:
          "They are indirect alternatives because many people build personal task and daily-planning systems inside tools they already use for projects or notes."
      },
      {
        question: "Can Uredan replace a team workspace?",
        answer:
          "No. Uredan is single-user and has no team projects, shared ownership, workspace permissions, documents, or collaboration workflow. Private task attachments do not turn it into a shared file or knowledge system."
      },
      {
        question: "When is Uredan the better companion?",
        answer:
          "Uredan can be the simpler execution layer when the workspace remains the source of project truth and you only need a calm view of the tasks you personally intend to do."
      }
    ],
    reviewedAt: COMPARISON_REVIEWED_AT
  }
] as const satisfies readonly ComparisonGroup[];
