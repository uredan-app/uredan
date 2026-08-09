import { COMPARISON_REVIEWED_AT, type CompetitorComparison } from "@/content/comparisons/model";

export const workspaceCompetitors = [
  {
    slug: "notion",
    name: "Notion",
    group: "project-and-workspace-tools",
    relationship: "Indirect alternative",
    officialUrl: "https://www.notion.com/",
    sourceUrl: "https://www.notion.com/product",
    sourceLabel: "Notion product overview",
    seoDescription:
      "Compare Uredan and Notion for personal daily planning versus a configurable workspace for docs, databases, projects, automation, calendar, collaboration, and AI.",
    summary:
      "Notion is a configurable workspace for documents, knowledge, databases, projects, automation, calendar, collaboration, and AI. It can host a custom planner; Uredan supplies an opinionated planner without requiring you to build one.",
    productFocus: "A configurable workspace spanning docs, knowledge, projects, databases, and AI.",
    bestFor:
      "People and teams that want tasks to live beside rich documents, databases, project context, and custom workflows.",
    watchFor:
      "A personal daily planner usually has to be assembled from databases, properties, views, templates, and maintenance conventions.",
    strengths: [
      "Documents, databases, project tracking, knowledge, and tasks can share one workspace.",
      "Flexible views, properties, templates, automation, and integrations support custom systems.",
      "Collaboration and AI features operate across a large body of work and context."
    ],
    uredanStrengths: [
      "The planner is useful immediately without choosing a template or schema.",
      "Day capacity, timeline planning, recurrence, reminders, and rollover are product behavior rather than database configuration.",
      "The narrow surface makes it harder for reference material to crowd out today’s work."
    ],
    differences: [
      {
        topic: "Starting point",
        uredan: "A ready-made Braindump and rolling daily plan.",
        competitor: "A flexible workspace that can be configured into many systems."
      },
      {
        topic: "Content",
        uredan: "Tasks with notes, checklists, private attachments, and planning fields.",
        competitor: "Pages, databases, media, projects, tasks, knowledge, and AI outputs."
      },
      {
        topic: "Collaboration",
        uredan: "Single-user.",
        competitor: "Designed for personal and team workspaces with sharing and permissions."
      },
      {
        topic: "Maintenance",
        uredan: "The workflow is fixed and product-managed.",
        competitor: "The user or team owns the planner schema, views, templates, and conventions."
      }
    ],
    switchSteps: [
      "Keep project briefs, databases, meeting notes, and knowledge in Notion.",
      "Select only personal next actions and move uncommitted ones to Braindump.",
      "Assign near-term actions to Uredan days while linking back to Notion in the task note if needed."
    ],
    bottomLine:
      "Choose Notion when the planner must live inside a configurable knowledge and project workspace. Choose Uredan when maintaining the planning system is the problem and a calm fixed workflow is the solution.",
    reviewedAt: COMPARISON_REVIEWED_AT
  },
  {
    slug: "trello",
    name: "Trello",
    group: "project-and-workspace-tools",
    relationship: "Indirect alternative",
    officialUrl: "https://trello.com/",
    sourceUrl: "https://trello.com/",
    sourceLabel: "Trello product overview",
    seoDescription:
      "Compare Uredan and Trello for personal daily planning versus visual boards, cards, Inbox, Planner, calendar sync, automation, project workflows, and team collaboration.",
    summary:
      "Trello organizes work on visual boards with lists and cards, and now also offers Inbox and Planner surfaces. Uredan’s columns represent real dates or fixed weekly Backlogs rather than configurable project stages.",
    productFocus: "Visual work management with boards, cards, project workflows, and teams.",
    bestFor:
      "Individuals or teams who think spatially and need customizable Kanban stages, shared ownership, and project automation.",
    watchFor:
      "A board column usually represents workflow state; using it as a date-based daily planner requires conventions and ongoing board maintenance.",
    strengths: [
      "Visual boards, lists, and cards make project state easy to scan and rearrange.",
      "Sharing, assignment, comments, checklists, integrations, and automation support teams.",
      "Inbox and Planner capabilities can bring incoming work and focused time into the wider board system."
    ],
    uredanStrengths: [
      "Every column has a product-defined day or weekly Backlog meaning, not a board convention.",
      "Duration totals and the optional day timeline make personal capacity visible.",
      "Braindump and rollover are built into the workflow instead of modeled with custom lists or rules."
    ],
    differences: [
      {
        topic: "Column meaning",
        uredan: "Each Planner column is a date or a fixed weekly Backlog.",
        competitor: "Each list is a configurable workflow stage, category, or date convention."
      },
      {
        topic: "Ownership",
        uredan: "Personal tasks only.",
        competitor: "Cards can be shared, assigned, discussed, and moved by a team."
      },
      {
        topic: "Capacity",
        uredan: "Optional minute estimates roll up at the day level.",
        competitor: "Boards emphasize card state and project flow; capacity needs a chosen method."
      },
      {
        topic: "Automation",
        uredan:
          "No general automation; bounded recurrence and rollover rules serve personal planning.",
        competitor:
          "Rules, buttons, integrations, and project automations can move or update cards."
      }
    ],
    switchSteps: [
      "Keep shared project boards and workflow state in Trello.",
      "Extract only cards that represent your personal next actions.",
      "Place unscheduled actions in Braindump and date only the work you genuinely plan to do."
    ],
    bottomLine:
      "Choose Trello when visual project flow and collaboration matter. Choose Uredan when you do not need to design a board and want columns to mean specific days or weekly Backlogs.",
    reviewedAt: COMPARISON_REVIEWED_AT
  },
  {
    slug: "asana",
    name: "Asana",
    group: "project-and-workspace-tools",
    relationship: "Indirect alternative",
    officialUrl: "https://asana.com/",
    sourceUrl: "https://asana.com/product",
    sourceLabel: "Asana product overview",
    seoDescription:
      "Compare Uredan and Asana for personal daily planning versus organizational work management with projects, owners, dependencies, portfolios, automation, reporting, and AI.",
    summary:
      "Asana coordinates projects, ownership, dependencies, goals, portfolios, reporting, automation, and AI across organizations. Uredan is not a project-management replacement; it is a personal execution surface for the work one person chooses now.",
    productFocus: "Organizational work management for coordinating projects, workflows, and teams.",
    bestFor:
      "Teams that need shared ownership, dependencies, status, portfolios, reporting, permissions, and cross-functional coordination.",
    watchFor:
      "Using an organizational work graph as a personal day planner can expose more status and structure than daily execution needs.",
    strengths: [
      "Projects, tasks, owners, dependencies, goals, and portfolios connect work across teams.",
      "Multiple views, workflow automation, reporting, and permissions support organizational processes.",
      "Collaboration and AI features operate on shared context and coordinated outcomes."
    ],
    uredanStrengths: [
      "The plan contains only one person’s actionable daily commitments.",
      "Braindump safely holds unplanned work without adding it to a team project.",
      "Lists, labels, smart views, and reminders organize personal work without shared project state."
    ],
    differences: [
      {
        topic: "Scale",
        uredan: "One person and one daily plan.",
        competitor: "Teams and organizations coordinating portfolios of work."
      },
      {
        topic: "Work model",
        uredan:
          "Tasks, Lists, labels, dates, duration, recurrence, reminders, checklists, and Files.",
        competitor: "Projects, owners, dependencies, milestones, goals, workflows, and reporting."
      },
      {
        topic: "Authority",
        uredan: "The user owns every planning decision.",
        competitor: "Assignments and project state are shared organizational records."
      },
      {
        topic: "Daily focus",
        uredan: "Rolling days are the product’s default surface.",
        competitor: "Personal assigned-task views sit inside a broader work-management platform."
      }
    ],
    switchSteps: [
      "Keep project ownership, dependencies, deadlines, and status authoritative in Asana.",
      "Copy only the personal next actions you intend to execute.",
      "Use Uredan for daily sequence and capacity, then update shared status in Asana when the work changes."
    ],
    bottomLine:
      "Choose Asana to coordinate shared outcomes across people and projects. Choose Uredan as a personal daily layer when organizational structure is necessary but should not dominate the moment-to-moment plan.",
    reviewedAt: COMPARISON_REVIEWED_AT
  }
] as const satisfies readonly CompetitorComparison[];
