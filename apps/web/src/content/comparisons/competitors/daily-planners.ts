import { COMPARISON_REVIEWED_AT, type CompetitorComparison } from "@/content/comparisons/model";

export const dailyPlannerCompetitors = [
  {
    slug: "sunsama",
    name: "Sunsama",
    group: "daily-planner-apps",
    relationship: "Direct alternative",
    officialUrl: "https://www.sunsama.com/",
    sourceUrl: "https://www.sunsama.com/daily-planning",
    sourceLabel: "Sunsama daily planning",
    seoDescription:
      "Compare Uredan and Sunsama for daily planning, timeboxing, calendar integrations, guided rituals, simplicity, and realistic workload planning.",
    summary:
      "Sunsama wraps the workday in a guided planning ritual and brings tasks and calendars into one daily view. Uredan keeps the same core decision—what belongs today—but removes calendar setup, integrations, and ritual steps.",
    productFocus: "Guided daily planning with calendar timeboxing and task integrations.",
    bestFor:
      "People who want a structured start and end to the workday and who plan directly around meetings.",
    watchFor:
      "Its value grows with connected tools and calendars, which also creates a broader setup and maintenance surface.",
    strengths: [
      "A guided daily-planning flow for reviewing yesterday and shaping a realistic day.",
      "Calendar timeboxing that places planned tasks beside fixed commitments.",
      "Integrations that pull work from established task and project systems."
    ],
    uredanStrengths: [
      "Rolling day columns and Braindump are ready without connecting another service.",
      "Manual estimates and ordering keep the plan visible without assigning every task a time.",
      "A deliberately smaller feature set reduces the number of planning decisions to maintain."
    ],
    differences: [
      {
        topic: "Planning rhythm",
        uredan: "Open the week and move tasks into the day that fits.",
        competitor: "Follow a guided daily ritual with review, selection, and workload reflection."
      },
      {
        topic: "Calendar",
        uredan: "No calendar connection or time-blocking in the MVP.",
        competitor: "Calendar events and task timeboxes are central to the daily view."
      },
      {
        topic: "Task sources",
        uredan: "Tasks live directly in Uredan or its unscheduled Braindump.",
        competitor: "Can draw tasks from connected productivity tools."
      },
      {
        topic: "Product scope",
        uredan: "Single-user day planning, movement, estimates, and rollover.",
        competitor:
          "A broader workday system with rituals, objectives, analytics, and integrations."
      }
    ],
    switchSteps: [
      "Choose only active personal tasks; leave project history in its existing source.",
      "Put unscheduled commitments in Braindump and assign dates only to work you intend to do.",
      "Replace calendar timeboxes with planned-minute estimates where an exact hour is unnecessary."
    ],
    bottomLine:
      "Choose Sunsama when guided reflection, calendar timeboxing, and imported work are essential. Choose Uredan when you want the daily-planning core in a quieter surface with less setup.",
    reviewedAt: COMPARISON_REVIEWED_AT
  },
  {
    slug: "ellie",
    name: "Ellie",
    group: "daily-planner-apps",
    relationship: "Direct alternative",
    officialUrl: "https://ellieplanner.com/",
    sourceUrl: "https://ellieplanner.com/",
    sourceLabel: "Ellie product overview",
    seoDescription:
      "Compare Uredan and Ellie for daily Kanban planning, Braindump capture, task rollover, timeboxing, calendar connections, mobile apps, and simplicity.",
    summary:
      "Ellie is the closest workflow match: both products center a Braindump and scrollable day columns with rollover. Ellie extends that model with calendar timeboxing, recurrence, integrations, analytics, and native apps; Uredan keeps it intentionally spare.",
    productFocus: "A Braindump plus daily Kanban planner with optional calendar timeboxing.",
    bestFor:
      "People who like day columns but also want timeboxing, recurring tasks, integrations, or native Apple experiences.",
    watchFor:
      "The shared planning model makes the decision depend on whether the extra power features are useful or distracting.",
    strengths: [
      "An infinite daily Kanban that makes moving work between dates direct.",
      "A prominent Brain dump paired with configurable unfinished-task rollover.",
      "Optional timeboxing, calendar integrations, recurring tasks, and native iOS support."
    ],
    uredanStrengths: [
      "A narrower workflow with fewer modes, filters, integrations, and power features.",
      "Desktop rolling columns and the mobile selected-day view share one restrained system.",
      "Every move has explicit keyboard and menu alternatives alongside touch and pointer controls."
    ],
    differences: [
      {
        topic: "Core layout",
        uredan: "Rolling day columns beside a dedicated Braindump.",
        competitor: "An infinite Calendar Kanban paired with Brain dump and list options."
      },
      {
        topic: "Time planning",
        uredan: "Estimate minutes at the day level without a calendar grid.",
        competitor: "Drag tasks into a Timebox and optionally connect external calendars."
      },
      {
        topic: "Repeat work",
        uredan: "Recurrence is outside the current MVP.",
        competitor: "Supports recurring tasks and daily planning or shutdown rituals."
      },
      {
        topic: "Platforms",
        uredan: "Responsive web product for desktop and mobile.",
        competitor: "Web and desktop access plus a feature-rich native iPhone and iPad app."
      }
    ],
    switchSteps: [
      "Move the Brain dump first because it maps directly to Uredan Braindump.",
      "Convert the next several Calendar Kanban days into Uredan dates and preserve their order.",
      "Keep recurring or calendar-dependent work elsewhere until Uredan supports that workflow."
    ],
    bottomLine:
      "Choose Ellie if Uredan’s Braindump-and-days model appeals to you but you also need timeboxing, recurrence, integrations, or native iOS depth. Choose Uredan for the leaner version of that planning loop.",
    reviewedAt: COMPARISON_REVIEWED_AT
  },
  {
    slug: "structured",
    name: "Structured",
    group: "daily-planner-apps",
    relationship: "Direct alternative",
    officialUrl: "https://structured.app/",
    sourceUrl: "https://structured.app/",
    sourceLabel: "Structured product overview",
    seoDescription:
      "Compare Uredan and Structured for daily planning with rolling task columns versus a visual timeline, calendar import, cross-device access, and AI planning.",
    summary:
      "Structured turns tasks and appointments into a single visual timeline. Uredan uses ordered day columns instead, which shows what fits in the day without assigning a start and end time to every item.",
    productFocus: "A visual daily timeline that combines tasks, to-dos, and calendar events.",
    bestFor:
      "Visual schedulers who want to see the day unfold chronologically across phone, computer, and watch.",
    watchFor:
      "A timeline is most useful when you are comfortable giving activities durations and positions in the day.",
    strengths: [
      "A chronological timeline that makes gaps, overlaps, and the shape of a day concrete.",
      "Calendar import alongside weekly and monthly planning views.",
      "Broad device access, including mobile and wearable planning surfaces."
    ],
    uredanStrengths: [
      "Date-based planning stays useful even when start times are unknown or likely to change.",
      "Braindump keeps unscheduled tasks visible without placing them on a timeline.",
      "Rolling columns make moving work across nearby days the primary interaction."
    ],
    differences: [
      {
        topic: "Planning canvas",
        uredan: "Ordered lists inside rolling day columns.",
        competitor: "One visual timeline combining tasks and appointments."
      },
      {
        topic: "Precision",
        uredan: "Planned minutes express load without a promised start time.",
        competitor: "Tasks occupy chronological space in the daily schedule."
      },
      {
        topic: "Calendar data",
        uredan: "No calendar import in the MVP.",
        competitor: "Can import existing calendars into the timeline."
      },
      {
        topic: "Unscheduled work",
        uredan: "Braindump is a first-class rail beside planned days.",
        competitor: "The product emphasis is the visual schedule and supporting inbox features."
      }
    ],
    switchSteps: [
      "Copy only the tasks you still intend to complete, not past timeline history.",
      "Use the same durations as Uredan planned-minute estimates where they remain meaningful.",
      "Send work with no real date to Braindump instead of forcing it into a placeholder day."
    ],
    bottomLine:
      "Choose Structured when a chronological picture of the day helps you act. Choose Uredan when dates, order, and capacity are useful but an exact timeline would create false precision.",
    reviewedAt: COMPARISON_REVIEWED_AT
  },
  {
    slug: "amazing-marvin",
    name: "Amazing Marvin",
    group: "daily-planner-apps",
    relationship: "Direct alternative",
    officialUrl: "https://amazingmarvin.com/",
    sourceUrl: "https://amazingmarvin.com/",
    sourceLabel: "Amazing Marvin feature overview",
    seoDescription:
      "Compare Uredan and Amazing Marvin for simple daily planning versus a highly customizable ADHD-friendly task system with focus modes, timers, and strategies.",
    summary:
      "Amazing Marvin is a configurable personal productivity system with day planning, capacity feedback, timers, habits, goals, and many optional strategies. Uredan takes the opposite path: one opinionated workflow with almost nothing to configure.",
    productFocus:
      "A deeply customizable task manager and day planner built around focus challenges.",
    bestFor:
      "People who want to experiment with productivity strategies or need specific supports for starting and sustaining focus.",
    watchFor:
      "The breadth of settings is its advantage, but choosing and tuning a system is part of using it.",
    strengths: [
      "Day planning with capacity feedback, time estimates, and optional calendar scheduling.",
      "Focus tools such as single-task modes, timers, work sessions, and task breakdown.",
      "Extensive customization across layouts, strategies, themes, and task attributes."
    ],
    uredanStrengths: [
      "One fixed planning model removes the need to design a productivity system first.",
      "The interface stays neutral and quiet rather than using motivation or gamification layers.",
      "Braindump, dates, estimates, movement, and rollover cover the complete intended loop."
    ],
    differences: [
      {
        topic: "Philosophy",
        uredan: "Opinionated simplicity with a small stable set of concepts.",
        competitor: "Enable and combine strategies to build a personal productivity system."
      },
      {
        topic: "Focus support",
        uredan: "A finite day and quiet visual hierarchy reduce planning noise.",
        competitor: "Dedicated focus modes, timers, task selection aids, and procrastination tools."
      },
      {
        topic: "Customization",
        uredan: "Shared tokens and a consistent workflow with minimal preferences.",
        competitor: "Hundreds of settings and many optional features, layouts, and strategies."
      },
      {
        topic: "Scope",
        uredan: "Tasks, daily assignment, estimates, completion, movement, and rollover.",
        competitor: "Also covers habits, goals, time tracking, gamification, projects, and more."
      }
    ],
    switchSteps: [
      "Decide which Marvin strategies are truly essential before moving any data.",
      "Transfer the active Today and near-term planned lists into equivalent Uredan days.",
      "Keep habits, goals, recurrence, and strategy-specific metadata in Marvin or another system."
    ],
    bottomLine:
      "Choose Amazing Marvin when customization and purpose-built focus supports help you follow through. Choose Uredan when configuring the system would become another task and a calm default is enough.",
    reviewedAt: COMPARISON_REVIEWED_AT
  },
  {
    slug: "llama-life",
    name: "Llama Life",
    group: "daily-planner-apps",
    relationship: "Adjacent alternative",
    officialUrl: "https://llamalife.co/",
    sourceUrl: "https://llamalife.co/features",
    sourceLabel: "Llama Life features",
    seoDescription:
      "Compare Uredan and Llama Life for planning a realistic day versus working through one timed task at a time with end-time estimates and focus support.",
    summary:
      "Llama Life is strongest after today’s list already exists: it adds per-task timers, finishing-time feedback, and tools for breaking down intimidating work. Uredan is stronger one step earlier, when deciding which tasks belong on each day.",
    productFocus: "A focus tool for completing today’s list one timed task at a time.",
    bestFor:
      "People who know what they need to do but benefit from timers, visible end times, and a single-task execution queue.",
    watchFor:
      "It can complement a master task system rather than replace broader backlog or multi-day planning.",
    strengths: [
      "Per-task countdowns that create a clear boundary for the work in front of you.",
      "Total-list and projected end times that expose an unrealistic execution queue.",
      "Task breakdown and focus aids aimed at reducing overwhelm."
    ],
    uredanStrengths: [
      "Rolling columns make choices across several nearby days visible at once.",
      "Braindump is a durable home for work that has not earned a day yet.",
      "Rollover and date movement handle changing plans without rebuilding a focus queue."
    ],
    differences: [
      {
        topic: "Primary job",
        uredan: "Choose and arrange work across days.",
        competitor: "Start and finish the tasks already selected for today."
      },
      {
        topic: "Time",
        uredan: "Optional planned-minute estimates summarize daily load.",
        competitor: "Live task timers and a projected finishing time guide execution."
      },
      {
        topic: "Backlog",
        uredan: "Braindump holds unscheduled obligations beside the plan.",
        competitor: "Often complements another task manager that owns the larger backlog."
      },
      {
        topic: "Planning horizon",
        uredan: "Rolling multi-day planning on desktop and a selected day on mobile.",
        competitor: "A focused today list worked through sequentially."
      }
    ],
    switchSteps: [
      "Move the full unscheduled backlog into Braindump before rebuilding today.",
      "Convert useful Llama Life task durations into Uredan planned-minute estimates.",
      "Order today’s Uredan tasks in the sequence you intend to work, then adjust rather than time each one."
    ],
    bottomLine:
      "Choose Llama Life when starting and sustaining focus is the hard part. Choose Uredan when the harder problem is deciding what fits today while keeping the rest organized across nearby days.",
    reviewedAt: COMPARISON_REVIEWED_AT
  }
] as const satisfies readonly CompetitorComparison[];
