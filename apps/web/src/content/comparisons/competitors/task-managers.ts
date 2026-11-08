import { COMPARISON_REVIEWED_AT, type CompetitorComparison } from "@/content/comparisons/model";

export const taskManagerCompetitors = [
  {
    slug: "todoist",
    name: "Todoist",
    group: "task-management-apps",
    relationship: "Adjacent alternative",
    officialUrl: "https://www.todoist.com/",
    sourceUrl: "https://www.todoist.com/features",
    sourceLabel: "Todoist features",
    seoDescription:
      "Compare Uredan and Todoist for daily planning, fast task capture, projects, recurring work, flexible views, collaboration, integrations, and simplicity.",
    summary:
      "Todoist is a flexible task system for personal and shared work, with fast natural-language capture, projects, filters, recurring dates, and multiple views. Uredan pairs a ready-made day plan with Lists, labels, recurrence, and a focused task library, while leaving projects and collaboration out.",
    productFocus: "Cross-platform task management for personal projects, routines, and teamwork.",
    bestFor:
      "People who need one trusted task database with fast capture, recurring work, organization, and broad integrations.",
    watchFor:
      "A realistic daily-planning practice still has to be shaped using Today, Upcoming, filters, labels, priorities, and calendar views.",
    strengths: [
      "Fast natural-language capture for dates, recurrence, and reminders.",
      "Projects, labels, priorities, filters, subtasks, and list, board, or calendar views.",
      "Cross-platform apps, integrations, shared projects, assignment, and comments."
    ],
    uredanStrengths: [
      "The default view is already a daily plan rather than a configurable task database.",
      "Planned-minute totals and an optional timeline make capacity decisions visible.",
      "Braindump, searchable task views, and unfinished-task rollover share one planning loop."
    ],
    differences: [
      {
        topic: "Organization",
        uredan: "Braindump, Lists, labels, smart or saved views, and date-based day columns.",
        competitor: "Projects, sections, labels, priorities, filters, and custom views."
      },
      {
        topic: "Daily plan",
        uredan: "Daily assignment, order, estimates, and nearby days share one surface.",
        competitor: "Today and Upcoming select dated work from the wider task system."
      },
      {
        topic: "Recurring work",
        uredan: "Recurring rules support planned or due anchors and future-series controls.",
        competitor: "Natural-language recurring dates are a core capture feature."
      },
      {
        topic: "Collaboration",
        uredan: "Single-user by design.",
        competitor: "Shared projects, assigned tasks, comments, files, and team workspaces."
      }
    ],
    switchSteps: [
      "Export active Todoist tasks as CSV and preview them with Uredan’s Todoist importer.",
      "Map Todoist organization into Lists and labels, sending truly unscheduled work to Braindump.",
      "Review imported dates, checklists, and recurrence; keep shared project work in Todoist."
    ],
    bottomLine:
      "Choose Todoist when projects, integrations, natural-language capture, or collaboration matter most. Choose Uredan when you want capable personal task organization that begins with a believable day instead of a configurable project system.",
    reviewedAt: COMPARISON_REVIEWED_AT
  },
  {
    slug: "ticktick",
    name: "TickTick",
    group: "task-management-apps",
    relationship: "Adjacent alternative",
    officialUrl: "https://ticktick.com/",
    sourceUrl: "https://ticktick.com/features",
    sourceLabel: "TickTick features",
    seoDescription:
      "Compare Uredan and TickTick for daily planning, task capture, calendars, habits, Pomodoro focus, recurring work, collaboration, and a quieter workflow.",
    summary:
      "TickTick combines to-do lists with calendar views, habits, Pomodoro focus, recurrence, and collaboration. Uredan covers fewer jobs and makes the rolling day plan—not the feature set—the center of attention.",
    productFocus: "An all-in-one task planner with calendar, focus, and habit tools.",
    bestFor:
      "People who want tasks, reminders, calendar planning, focus sessions, and habit tracking in one cross-platform product.",
    watchFor:
      "Its many views and utilities are useful when you need them, but they create a broader mental model than a dedicated day planner.",
    strengths: [
      "Quick capture with natural-language dates, reminders, and recurring tasks.",
      "Calendar and agenda views alongside lists, Kanban, and timeline options.",
      "Built-in Pomodoro focus, habits, collaboration, and wide device support."
    ],
    uredanStrengths: [
      "Planner and Tasks views share one task system with a clear daily default.",
      "Braindump keeps unscheduled work close while Lists and saved views remain optional.",
      "Restrained visual feedback avoids streaks, scores, and extra productivity systems."
    ],
    differences: [
      {
        topic: "Breadth",
        uredan: "Focused on daily task planning and movement.",
        competitor: "Combines tasks, calendar, habits, focus tools, and collaboration."
      },
      {
        topic: "Views",
        uredan: "Rolling day columns plus searchable smart and saved task views.",
        competitor: "List, agenda, calendar, Kanban, and other planning views."
      },
      {
        topic: "Focus",
        uredan: "Planned minutes and ordering support a self-directed work sequence.",
        competitor: "Pomodoro timers and focus records are built into the product."
      },
      {
        topic: "Repeating work",
        uredan: "Recurring tasks support schedules, limits, skip, pause, and series edits.",
        competitor: "Recurring tasks and habit routines are supported."
      }
    ],
    switchSteps: [
      "Separate active tasks from habits, notes, and completed history.",
      "Move undated list items to Braindump and dated priorities to the matching Uredan day.",
      "Recreate task recurrence in Uredan; keep habit streaks and focus-session history in TickTick."
    ],
    bottomLine:
      "Choose TickTick for an all-in-one calendar, habit, and focus toolbox. Choose Uredan when a personal task library and optional timeline should stay centered on the simple act of shaping today.",
    reviewedAt: COMPARISON_REVIEWED_AT
  },
  {
    slug: "things",
    name: "Things",
    group: "task-management-apps",
    relationship: "Adjacent alternative",
    officialUrl: "https://culturedcode.com/things/",
    sourceUrl: "https://culturedcode.com/things/features/",
    sourceLabel: "Things features",
    seoDescription:
      "Compare Uredan and Things for personal daily planning, Inbox capture, Today and Upcoming views, projects, recurring tasks, Apple devices, and web access.",
    summary:
      "Things is a polished personal task manager organized around Inbox, Today, Upcoming, Anytime, Someday, areas, and projects. Uredan uses fewer organizational layers and works through the web across desktop and mobile.",
    productFocus: "A personal task manager designed specifically for the Apple ecosystem.",
    bestFor:
      "Apple users who want refined native apps, project organization, recurrence, tags, deadlines, and strong system integrations.",
    watchFor:
      "Things has no browser, Windows, Android, or Linux app, and each Apple platform is purchased separately.",
    strengths: [
      "Carefully designed native Mac, iPhone, iPad, Watch, and Vision experiences.",
      "Clear Inbox, Today, Upcoming, Anytime, and Someday lists with areas and projects.",
      "Repeating to-dos, deadlines, tags, checklists, calendar display, and Apple automation."
    ],
    uredanStrengths: [
      "Responsive browser access makes the same planner available beyond Apple hardware.",
      "Visible nearby day columns make cross-day movement more spatial and direct.",
      "Smart views, recurrence, reminders, and rollover support the wider personal task loop."
    ],
    differences: [
      {
        topic: "Platforms",
        uredan: "Web access on modern desktop and mobile browsers.",
        competitor: "Native Apple apps only; no browser or non-Apple client."
      },
      {
        topic: "Structure",
        uredan: "Braindump, optional Lists and labels, smart views, and dated day columns.",
        competitor: "Inbox, areas, projects, tags, Today, Upcoming, Anytime, and Someday."
      },
      {
        topic: "Dates",
        uredan: "Planned date, due date or time, reminders, and recurrence serve distinct roles.",
        competitor: "Start dates, deadlines, reminders, and repeating rules serve distinct roles."
      },
      {
        topic: "Collaboration",
        uredan: "Single-user.",
        competitor: "Also personal-only, with no real-time shared lists."
      }
    ],
    switchSteps: [
      "Map Things Inbox and Someday items to Braindump.",
      "Move Today and the next several Upcoming days into equivalent Uredan columns.",
      "Flatten only the active project tasks you intend to execute; preserve project reference material elsewhere."
    ],
    bottomLine:
      "Choose Things for an exceptional Apple-native personal task system with areas, projects, and deep platform integration. Choose Uredan for browser and installable-web access, recurrence, and a more explicit multi-day planning surface.",
    reviewedAt: COMPARISON_REVIEWED_AT
  },
  {
    slug: "microsoft-to-do",
    name: "Microsoft To Do",
    group: "task-management-apps",
    relationship: "Adjacent alternative",
    officialUrl: "https://www.microsoft.com/en-us/microsoft-365/microsoft-to-do-list-app",
    sourceUrl: "https://www.microsoft.com/en-us/microsoft-365/microsoft-to-do-list-app",
    sourceLabel: "Microsoft To Do product overview",
    seoDescription:
      "Compare Uredan and Microsoft To Do for My Day planning, smart suggestions, shared lists, Outlook tasks, cross-platform access, rolling days, and Braindump.",
    summary:
      "Microsoft To Do offers free cross-platform lists and a My Day view with suggestions, sharing, reminders, and Outlook task integration. Uredan adds a spatial multi-day plan, optional timeline, searchable task library, and persistent Braindump.",
    productFocus: "Simple cross-platform to-do lists with My Day and Microsoft integration.",
    bestFor:
      "People already using Outlook or Microsoft 365 who want free lists, reminders, sharing, and a lightweight daily selection.",
    watchFor:
      "My Day is a focused daily list rather than a rolling view of several days and their combined workload.",
    strengths: [
      "My Day suggestions help select tasks for a clean daily list.",
      "Free sync across web, Windows, iOS, and Android.",
      "Shared lists, reminders, steps, and direct Outlook task integration."
    ],
    uredanStrengths: [
      "Several nearby days are visible together instead of planning one reset daily list.",
      "Planned-minute estimates and the optional timeline expose an overloaded day.",
      "Braindump, Lists, labels, saved views, and due-date views organize personal work."
    ],
    differences: [
      {
        topic: "Daily view",
        uredan: "Persistent rolling days with manual ordering and rollover.",
        competitor: "My Day is rebuilt with selected tasks and personalized suggestions."
      },
      {
        topic: "Ecosystem",
        uredan: "Independent web planner with Google-only sign-in.",
        competitor: "Part of the Microsoft ecosystem with Outlook task integration."
      },
      {
        topic: "Sharing",
        uredan: "Single-user.",
        competitor: "Lists can be shared with family, friends, or colleagues."
      },
      {
        topic: "Capacity",
        uredan: "Planned minutes total the intended work for each day.",
        competitor:
          "The official workflow emphasizes selection and reminders rather than workload totals."
      }
    ],
    switchSteps: [
      "Move tasks not selected for a particular day into Braindump.",
      "Recreate the current My Day and near-term due work in Uredan day columns.",
      "Leave shared lists and Outlook-dependent tasks in Microsoft To Do."
    ],
    bottomLine:
      "Choose Microsoft To Do for free shared lists and Outlook continuity. Choose Uredan when you want nearby days, workload estimates, and unscheduled work to form one dedicated planning surface.",
    reviewedAt: COMPARISON_REVIEWED_AT
  },
  {
    slug: "anydo",
    name: "Any.do",
    group: "task-management-apps",
    relationship: "Adjacent alternative",
    officialUrl: "https://www.any.do/",
    sourceUrl: "https://www.any.do/daily-planner/",
    sourceLabel: "Any.do daily planner",
    seoDescription:
      "Compare Uredan and Any.do for daily planning, My Day suggestions, calendar context, lists, reminders, family or team collaboration, and rolling day columns.",
    summary:
      "Any.do’s My Day starts from a clean daily list, suggests tasks, and can show calendar context. The wider product also supports lists, reminders, family organization, and team workflows. Uredan stays personal and visibly multi-day.",
    productFocus: "A broad task and daily-planning product for individuals, families, and teams.",
    bestFor:
      "People who want a guided My Day alongside calendars, reminders, shared lists, and broader personal or collaborative planning.",
    watchFor:
      "The product spans several audiences and work modes; its scope is wider than an individual daily planner.",
    strengths: [
      "A My Day flow with task suggestions and daily calendar context.",
      "Cross-platform tasks, lists, reminders, recurrence, and calendar features.",
      "Options for shared family organization and team boards."
    ],
    uredanStrengths: [
      "The product has one audience and one daily-planning workflow.",
      "Rolling columns show how moving a task changes tomorrow and the rest of the week.",
      "Braindump preserves unscheduled work without requiring another list structure."
    ],
    differences: [
      {
        topic: "Daily ritual",
        uredan: "The dated plan persists and unfinished work rolls forward.",
        competitor: "My Day begins with a clean slate and helps select work for the day."
      },
      {
        topic: "Calendar",
        uredan: "Optional read-only Google Calendar context when enabled for your account.",
        competitor: "Calendar context is part of the My Day planning experience."
      },
      {
        topic: "Audience",
        uredan: "A single user planning personal work.",
        competitor: "Individual, family, and team workflows."
      },
      {
        topic: "Navigation",
        uredan: "Braindump, rolling days, and the Tasks library are the primary structure.",
        competitor: "Lists, calendar, My Day, family, and workspace surfaces cover different needs."
      }
    ],
    switchSteps: [
      "Identify personal active tasks and leave shared family or workspace boards in Any.do.",
      "Move the general backlog to Braindump and the current My Day to today’s Uredan column.",
      "Assign upcoming dates only when you are prepared to make a real daily commitment."
    ],
    bottomLine:
      "Choose Any.do when calendar context and shared family or team planning belong in the same product. Choose Uredan for opt-in browser reminders in a smaller personal workflow that makes several days visible together.",
    reviewedAt: COMPARISON_REVIEWED_AT
  },
  {
    slug: "superlist",
    name: "Superlist",
    group: "task-management-apps",
    relationship: "Adjacent alternative",
    officialUrl: "https://www.superlist.com/",
    sourceUrl: "https://www.superlist.com/",
    sourceLabel: "Superlist product overview",
    seoDescription:
      "Compare Uredan and Superlist for daily planning, tasks, notes, reminders, shared lists, AI-assisted capture, collaboration, Braindump, and rolling day views.",
    summary:
      "Superlist combines tasks and notes with reminders, shared lists, daily planning, and AI-assisted capture from meetings or voice. Uredan stays single-user, keeps notes and attachments task-sized, and limits optional AI to advisory property suggestions.",
    productFocus: "A modern task-and-note product for personal and collaborative work.",
    bestFor:
      "People who want tasks, rich notes, shared lists, and AI-assisted capture in one polished cross-platform space.",
    watchFor:
      "Richer content and collaboration make Superlist a broader home for work, not only a daily execution layer.",
    strengths: [
      "Tasks and notes coexist in flexible lists for work and personal planning.",
      "Sharing and real-time collaboration support lists owned with other people.",
      "AI and voice features can turn unstructured input or meetings into action items."
    ],
    uredanStrengths: [
      "Daily capacity and movement are more central than documents or shared lists.",
      "No AI processing is required to capture, plan, or complete a task.",
      "Braindump and the Files view keep unscheduled work and private attachments easy to find."
    ],
    differences: [
      {
        topic: "Content model",
        uredan: "Tasks with notes, private attachments, checklists, labels, dates, and duration.",
        competitor: "Tasks and rich notes live together inside flexible lists."
      },
      {
        topic: "Daily planning",
        uredan: "Rolling day columns are the main product view.",
        competitor: "Daily planning is one capability inside a broader list system."
      },
      {
        topic: "Collaboration",
        uredan: "Single-user.",
        competitor: "Shared lists and collaborative work are supported."
      },
      {
        topic: "AI",
        uredan:
          "Optional rollout-gated AI suggests duration, existing labels, or a grouping title; it never applies changes automatically.",
        competitor: "AI-assisted meeting and voice capture can create summaries and actions."
      }
    ],
    switchSteps: [
      "Separate actionable tasks from notes and collaborative reference material.",
      "Move uncommitted personal tasks to Braindump and planned actions into Uredan days.",
      "Keep shared lists, meeting records, and rich documents in Superlist."
    ],
    bottomLine:
      "Choose Superlist when tasks need to live with notes, collaborators, voice, and AI-assisted capture. Choose Uredan when you already know the task and need a calmer place to decide when it belongs.",
    reviewedAt: COMPARISON_REVIEWED_AT
  }
] as const satisfies readonly CompetitorComparison[];
