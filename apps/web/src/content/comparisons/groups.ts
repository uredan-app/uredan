import { COMPARISON_REVIEWED_AT, type ComparisonGroup } from "@/content/comparisons/model";

export const comparisonGroups = [
  {
    slug: "daily-planner-apps",
    name: "Daily planner apps",
    relationship: "Direct competitors",
    eyebrow: "Direct alternatives",
    description:
      "Compare Uredan with daily planner apps built around choosing, sequencing, and completing the work that belongs today.",
    introduction:
      "Daily planners turn a backlog into a believable day. The closest Uredan alternatives differ less on whether they can store a task and more on how much ritual, calendar structure, automation, and setup they place around that daily decision.",
    decisionCriteria: [
      {
        title: "How you want to see the day",
        description:
          "Choose between quiet day columns, a calendar timeline, a guided ritual, or a single-task focus queue."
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
          "Only if calendar timeboxing is how you plan. Uredan keeps the MVP centered on day columns and estimates; several alternatives place tasks directly beside or inside calendar events."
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
      "Compare Uredan with flexible to-do list and task management apps for personal organization across lists, projects, and devices.",
    introduction:
      "Task managers are strong systems of record. They usually give each task more ways to be filed, filtered, repeated, shared, or integrated. Uredan narrows that model to one question: what belongs in a realistic day, and what should stay safely unscheduled?",
    decisionCriteria: [
      {
        title: "Breadth or daily focus",
        description:
          "Decide whether you need a flexible task database or a smaller planning surface that makes the current week easy to read."
      },
      {
        title: "Personal or shared work",
        description:
          "Several task managers support shared lists and team assignment. Uredan is intentionally single-user in its MVP."
      },
      {
        title: "Platform and ecosystem",
        description:
          "Native apps, wearables, email capture, browser extensions, and operating-system integrations can matter more than the planning method."
      }
    ],
    faq: [
      {
        question: "Is Uredan a to-do list app?",
        answer:
          "Uredan includes task capture and completion, but it is designed as a daily planner. Its rolling day columns, planned-time estimates, Braindump, and rollover are the core workflow."
      },
      {
        question: "When is a general task manager a better fit?",
        answer:
          "Choose one when you need projects, recurring tasks, rich filtering, collaboration, or a broad integration ecosystem more than a dedicated daily planning surface."
      },
      {
        question: "Can a task manager and Uredan be used together?",
        answer:
          "They can, but the Uredan MVP has no calendar or task-manager integration. Using both currently means choosing which one is authoritative and moving selected work manually."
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
      "Compare Uredan with calendar-first planners that time-block tasks or automatically rebuild a schedule around availability and priorities.",
    introduction:
      "Calendar and auto-scheduling tools treat open time as the planning canvas. They can protect focus blocks and recalculate a schedule when meetings move. Uredan keeps tasks date-based and manually arranged so the plan stays lighter and directly controlled.",
    decisionCriteria: [
      {
        title: "Manual or automatic control",
        description:
          "Decide whether you want to place work yourself or give rules, deadlines, and availability to an auto-scheduler."
      },
      {
        title: "Calendar access",
        description:
          "Calendar-first tools need calendar data to deliver their main benefit. Uredan does not require or currently offer a calendar connection."
      },
      {
        title: "Precision of the plan",
        description:
          "Time blocks answer when work should happen; day columns answer what belongs today without promising an exact hour."
      }
    ],
    faq: [
      {
        question: "Does Uredan automatically schedule tasks?",
        answer:
          "No. Uredan lets you choose a day, estimate the task, and order it yourself. Automatic or AI scheduling is outside the MVP."
      },
      {
        question: "Who benefits most from auto-scheduling?",
        answer:
          "People with meeting-heavy calendars, firm deadlines, and many movable tasks often gain the most from a system that can repeatedly rebuild time blocks."
      },
      {
        question: "Why choose day planning instead of time blocking?",
        answer:
          "Day planning creates a lighter commitment. It is useful when sequence and capacity matter but exact start times would add maintenance or false precision."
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
          "Uredan provides one workflow. Workspace tools trade immediate focus for templates, fields, views, permissions, and automation."
      },
      {
        title: "Where context belongs",
        description:
          "Documents and project artifacts fit naturally in a workspace; short task notes and a date are enough for the current Uredan workflow."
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
          "No. The Uredan MVP is single-user and has no team projects, permissions, documents, or collaboration workflow."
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
