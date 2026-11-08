import { COMPARISON_REVIEWED_AT, type CompetitorComparison } from "@/content/comparisons/model";

export const calendarPlannerCompetitors = [
  {
    slug: "akiflow",
    name: "Akiflow",
    group: "calendar-and-auto-scheduling-apps",
    relationship: "Adjacent alternative",
    officialUrl: "https://akiflow.com/",
    sourceUrl: "https://akiflow.com/",
    sourceLabel: "Akiflow product overview",
    seoDescription:
      "Compare Uredan and Akiflow for daily planning, universal task capture, calendar time blocking, integrations, AI assistance, rituals, and manual control.",
    summary:
      "Akiflow gathers tasks from other tools into one inbox and turns them into calendar time blocks with planning rituals and AI assistance. Uredan asks for less setup and offers manual day planning with an optional internal timeline rather than a connected calendar hub.",
    productFocus: "An integration-heavy task and calendar command center for time blocking.",
    bestFor:
      "People whose work arrives from many tools and who want to consolidate it before protecting calendar time.",
    watchFor:
      "The main benefit depends on connecting task sources and calendars and maintaining a more precise schedule.",
    strengths: [
      "A universal inbox for capturing and importing tasks from connected tools.",
      "Calendar time blocking that puts actionable work beside meetings.",
      "Daily planning rituals, shortcuts, integrations, and AI-assisted scheduling."
    ],
    uredanStrengths: [
      "No external tool or calendar connection is required before the planner is useful.",
      "Tasks can stay flexibly ordered or receive a fixed start in the selected-day timeline.",
      "Braindump is a simple unscheduled list rather than an integration inbox."
    ],
    differences: [
      {
        topic: "Inputs",
        uredan: "Tasks are created directly in Uredan.",
        competitor: "A universal inbox consolidates tasks from many connected sources."
      },
      {
        topic: "Schedule",
        uredan: "Tasks can remain flexible within a day or use a manually chosen timeline start.",
        competitor: "Tasks can be placed into specific calendar time blocks."
      },
      {
        topic: "Automation",
        uredan: "Timeline placement and replanning stay manual.",
        competitor: "AI and planning assistance can help shape the schedule."
      },
      {
        topic: "Setup",
        uredan: "Google sign-in, then capture and plan.",
        competitor:
          "Calendars, integrations, inbox rules, and rituals unlock the intended workflow."
      }
    ],
    switchSteps: [
      "List the integrations that currently feed Akiflow and choose one authoritative source for each.",
      "Move only personal executable tasks into Braindump or a Uredan day.",
      "Recreate deliberate task blocks in Uredan’s timeline and keep appointments on the calendar."
    ],
    bottomLine:
      "Choose Akiflow when consolidating incoming work and blocking it on the calendar saves real coordination time. Choose Uredan when you want to plan manually without building an integration hub.",
    reviewedAt: COMPARISON_REVIEWED_AT
  },
  {
    slug: "routine",
    name: "Routine",
    group: "calendar-and-auto-scheduling-apps",
    relationship: "Adjacent alternative",
    officialUrl: "https://routine.co/",
    sourceUrl: "https://routine.co/features/planner",
    sourceLabel: "Routine planner",
    seoDescription:
      "Compare Uredan and Routine for daily planning, calendars, tasks, notes, time blocking, projects, recurring work, meeting capture, and a simpler personal workflow.",
    summary:
      "Routine combines calendar, tasks, notes, projects, and meeting workflows in one work environment. Uredan is not an all-in-one workspace; it pairs a focused personal task library with manual daily and timeline planning.",
    productFocus: "An integrated work planner for tasks, calendars, notes, and meetings.",
    bestFor:
      "Professionals who want planning, calendar operations, notes, projects, and meeting context in one application.",
    watchFor:
      "Its expanding all-in-one scope introduces more concepts than a personal day plan requires.",
    strengths: [
      "Tasks and calendar events can be planned beside each other with time blocking.",
      "Notes, projects, labels, priorities, recurrence, and calendar accounts share one system.",
      "Meeting and work context can remain connected instead of spread across separate tools."
    ],
    uredanStrengths: [
      "The interface is built for one job rather than acting as a work operating system.",
      "Braindump captures an obligation without asking where its note, project, or event belongs.",
      "Day-based movement stays lightweight when meetings and documentation already live elsewhere."
    ],
    differences: [
      {
        topic: "Scope",
        uredan: "A personal task library with daily and optional timeline planning.",
        competitor: "Tasks, calendars, notes, projects, and meeting workflows."
      },
      {
        topic: "Calendar",
        uredan: "Optional read-only Google Calendar context, without event management.",
        competitor: "Multiple calendars and bidirectional event management are central."
      },
      {
        topic: "Organization",
        uredan: "Braindump, Lists, labels, smart or saved views, and planned days.",
        competitor: "Projects, labels, priorities, notes, and recurring tasks."
      },
      {
        topic: "Audience",
        uredan: "A single person planning the day.",
        competitor: "Professionals and teams coordinating a wider body of work."
      }
    ],
    switchSteps: [
      "Keep calendar events, meeting notes, and project reference material in their authoritative systems.",
      "Move only the next personal actions into Uredan.",
      "Use Braindump for undecided work and day columns for commitments you are ready to make."
    ],
    bottomLine:
      "Choose Routine when calendar, notes, meetings, and tasks should be managed as one work environment. Choose Uredan when those systems already exist and only the personal daily decision needs a home.",
    reviewedAt: COMPARISON_REVIEWED_AT
  },
  {
    slug: "morgen",
    name: "Morgen",
    group: "calendar-and-auto-scheduling-apps",
    relationship: "Adjacent alternative",
    officialUrl: "https://www.morgen.so/",
    sourceUrl: "https://www.morgen.so/",
    sourceLabel: "Morgen product overview",
    seoDescription:
      "Compare Uredan and Morgen for daily planning, combined calendars, external tasks, AI plan recommendations, time blocking, cross-platform access, and control.",
    summary:
      "Morgen combines calendars and external task sources, then offers AI-generated time-blocked plans that you can approve or adjust. Uredan keeps the plan separate from the calendar and leaves every placement decision to you.",
    productFocus: "AI-assisted daily and weekly planning across calendars and task systems.",
    bestFor:
      "People with multiple calendars and external task tools who want recommended time blocks without surrendering final approval.",
    watchFor:
      "The workflow assumes calendar consolidation and gains complexity as more accounts, tasks, and scheduling rules are connected.",
    strengths: [
      "Consolidates calendars from several providers into one planning surface.",
      "Schedules tasks imported from project, to-do, and knowledge tools.",
      "AI Planner proposes adaptable plans that remain reviewable before they are confirmed."
    ],
    uredanStrengths: [
      "A calendar-independent plan can be useful for personal work outside meeting-heavy days.",
      "Manual order makes the reasoning behind the plan immediately visible.",
      "Optional rollout-gated AI can suggest task properties, but never creates or changes the schedule."
    ],
    differences: [
      {
        topic: "Plan creation",
        uredan: "The user chooses the day and order for every task.",
        competitor: "AI can recommend a daily or weekly time-blocked plan for approval."
      },
      {
        topic: "Calendar",
        uredan: "Optional read-only Google Calendar events; no calendar publishing.",
        competitor: "Multiple calendars are consolidated and managed together."
      },
      {
        topic: "Task sources",
        uredan: "Uredan owns its task list.",
        competitor: "Tasks can come from connected project, to-do, and knowledge tools."
      },
      {
        topic: "Conflict response",
        uredan: "The user moves tasks when the day changes.",
        competitor: "Recommendations can adapt when priorities or calendar conflicts change."
      }
    ],
    switchSteps: [
      "Identify which connected tool remains the source of truth for project work.",
      "Bring only the personal tasks you actively plan to execute into Uredan.",
      "Recreate deliberate work blocks as fixed starts and keep appointments on the calendar."
    ],
    bottomLine:
      "Choose Morgen when calendars and external tasks need one AI-assisted scheduling layer. Choose Uredan when manual day selection is enough and keeping the calendar separate feels calmer.",
    reviewedAt: COMPARISON_REVIEWED_AT
  },
  {
    slug: "motion",
    name: "Motion",
    group: "calendar-and-auto-scheduling-apps",
    relationship: "Adjacent alternative",
    officialUrl: "https://www.usemotion.com/",
    sourceUrl: "https://www.usemotion.com/",
    sourceLabel: "Motion product overview",
    seoDescription:
      "Compare Uredan and Motion for manual daily planning versus AI task prioritization, automatic calendar scheduling, dynamic replanning, projects, meetings, and teams.",
    summary:
      "Motion automatically prioritizes and time-blocks tasks, then rebuilds the calendar as work changes. It also extends into projects, meetings, documents, and team workflows. Uredan is deliberately manual, personal, and calendar-independent, with an optional in-app timeline.",
    productFocus: "An AI work platform centered on automatic task scheduling and replanning.",
    bestFor:
      "Busy professionals or teams who want deadlines, priorities, availability, and projects turned into an active calendar schedule.",
    watchFor:
      "Automation is only as useful as the durations, priorities, constraints, and calendar access supplied to it.",
    strengths: [
      "Automatically prioritizes tasks and places them into available calendar time.",
      "Dynamically replans when meetings, deadlines, or unfinished work change.",
      "Connects scheduling with projects, meetings, documents, and team workflows."
    ],
    uredanStrengths: [
      "The plan stays legible because every task position is directly chosen.",
      "A task can belong today without consuming a precise calendar block.",
      "The single-user product avoids organizational workflows, AI agents, and project administration."
    ],
    differences: [
      {
        topic: "Control",
        uredan: "Manual selection, ordering, movement, and rollover.",
        competitor: "AI prioritizes, schedules, and repeatedly recalculates work."
      },
      {
        topic: "Time model",
        uredan: "Duration estimates plus optional fixed starts in a manual day timeline.",
        competitor: "Tasks occupy calendar blocks around fixed events and constraints."
      },
      {
        topic: "Scope",
        uredan: "Personal Planner and searchable Tasks library.",
        competitor: "AI work platform spanning tasks, projects, meetings, documents, and teams."
      },
      {
        topic: "Plan changes",
        uredan: "The user decides what moves and where.",
        competitor: "The system can automatically rebuild the schedule."
      }
    ],
    switchSteps: [
      "Export or review assigned personal tasks separately from project and team records.",
      "Move active unscheduled work to Braindump and near-term work to Uredan days.",
      "Replace automatic blocks with manual order or fixed starts in Uredan’s day timeline."
    ],
    bottomLine:
      "Choose Motion when automatic rescheduling across a busy calendar and project system is the main value. Choose Uredan when you prefer to make the tradeoffs yourself on a much smaller surface.",
    reviewedAt: COMPARISON_REVIEWED_AT
  },
  {
    slug: "reclaim",
    name: "Reclaim",
    group: "calendar-and-auto-scheduling-apps",
    relationship: "Adjacent alternative",
    officialUrl: "https://reclaim.ai/",
    sourceUrl: "https://help.reclaim.ai/en/articles/6210740-features-in-reclaim",
    sourceLabel: "Reclaim feature guide",
    seoDescription:
      "Compare Uredan and Reclaim for manual day planning versus AI calendar optimization for tasks, habits, focus time, meetings, buffers, and schedule changes.",
    summary:
      "Reclaim uses AI to fit tasks, habits, focus time, buffers, and meetings around existing calendars. Uredan does not optimize calendar availability; it helps one person form an ordered day and optionally place tasks on a manual timeline.",
    productFocus: "AI calendar optimization for flexible work, habits, focus time, and meetings.",
    bestFor:
      "People and organizations that want flexible commitments automatically defended and moved around Google or Outlook calendars.",
    watchFor:
      "Its value is calendar optimization, so it is a poor fit when you do not want to connect calendars or schedule tasks at specific times.",
    strengths: [
      "Automatically schedules flexible tasks and focus time around existing events.",
      "Protects habits, buffers, and no-meeting preferences while adapting to change.",
      "Calendar sync and scheduling features help coordinate availability across calendars."
    ],
    uredanStrengths: [
      "No calendar permission or scheduling policy is required.",
      "The user sees a finite ordered day and an optional timeline, never a calendar managed in the background.",
      "Unscheduled obligations remain visible in Braindump without competing for a time slot."
    ],
    differences: [
      {
        topic: "Primary object",
        uredan: "A task placed on a date, in a Weekly Backlog, or left in Braindump.",
        competitor: "A flexible calendar commitment governed by availability and rules."
      },
      {
        topic: "Automation",
        uredan: "Manual day or timeline placement plus deterministic rollover.",
        competitor: "AI finds and defends time, then moves flexible blocks as needed."
      },
      {
        topic: "Calendar access",
        uredan: "Optional read-only Google Calendar access; the planner also works without it.",
        competitor: "Google or Outlook calendar data is fundamental to scheduling."
      },
      {
        topic: "Use case",
        uredan: "Personal task decisions.",
        competitor:
          "Individual and organizational focus, availability, habits, and meeting coordination."
      }
    ],
    switchSteps: [
      "Keep fixed events and shared scheduling policies on the calendar.",
      "Extract the personal actions behind Reclaim task or focus blocks.",
      "Put flexible actions in Braindump or a day, then order or time-block them manually."
    ],
    bottomLine:
      "Choose Reclaim when your calendar is the source of truth and flexible time must be protected automatically. Choose Uredan when a date and an ordered list are enough structure.",
    reviewedAt: COMPARISON_REVIEWED_AT
  },
  {
    slug: "skedpal",
    name: "SkedPal",
    group: "calendar-and-auto-scheduling-apps",
    relationship: "Adjacent alternative",
    officialUrl: "https://www.skedpal.com/",
    sourceUrl: "https://www.skedpal.com/",
    sourceLabel: "SkedPal product overview",
    seoDescription:
      "Compare Uredan and SkedPal for manual rolling-day planning versus adaptive AI time blocking based on priorities, durations, deadlines, availability, and calendars.",
    summary:
      "SkedPal turns a to-do list, durations, deadlines, and availability rules into an adaptive time-blocked schedule. Uredan replaces that constraint model with direct movement across day columns and an optional manually arranged timeline.",
    productFocus: "Adaptive AI scheduling that turns tasks and preferences into calendar blocks.",
    bestFor:
      "People with many deadline-driven tasks who are willing to define durations and scheduling boundaries so a system can find the time.",
    watchFor:
      "Good automatic schedules require accurate task data and maintained availability rules.",
    strengths: [
      "Builds a time-blocked schedule from tasks, priorities, durations, and deadlines.",
      "Adapts the plan when work or calendar availability changes.",
      "Uses scheduling preferences and calendar sync to respect when work can happen."
    ],
    uredanStrengths: [
      "A new task needs only a title; dates and estimates remain optional decisions.",
      "Dragging or moving a task makes every scheduling tradeoff explicit.",
      "The plan can stay intentionally loose when duration or availability is uncertain."
    ],
    differences: [
      {
        topic: "Planning input",
        uredan:
          "Title first, with optional notes, List, labels, dates, duration, reminders, and recurrence.",
        competitor:
          "Tasks plus durations, deadlines, priorities, calendars, and scheduling constraints."
      },
      {
        topic: "Output",
        uredan: "An ordered day plan with an optional manually arranged timeline.",
        competitor: "An adaptive calendar schedule with specific time blocks."
      },
      {
        topic: "Change handling",
        uredan: "Manual movement and transactional rollover.",
        competitor: "The schedule recalculates from its rules and current availability."
      },
      {
        topic: "Commitment level",
        uredan: "Choose the day without promising the hour.",
        competitor: "Reserve an intended time window for each scheduled task."
      }
    ],
    switchSteps: [
      "Preserve fixed appointments on the calendar and list only movable personal tasks.",
      "Use SkedPal durations as Uredan planned-minute estimates where they remain credible.",
      "Assign a day manually, then use order or a fixed timeline start to express intent."
    ],
    bottomLine:
      "Choose SkedPal when constraints and deadlines are complex enough to justify adaptive scheduling. Choose Uredan when entering those rules would cost more attention than moving the task yourself.",
    reviewedAt: COMPARISON_REVIEWED_AT
  }
] as const satisfies readonly CompetitorComparison[];
