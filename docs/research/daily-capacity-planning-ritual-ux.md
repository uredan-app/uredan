# Daily capacity and guided planning UX impact

Status: accepted implementation brief

Reviewed: 2026-08-24

## User outcome and frequency

An authenticated owner can set a realistic amount of task-estimate capacity for
an ordinary day, understand today's planned load without a score or judgment,
and optionally walk through one focused planning sequence: review rolled work,
choose work from Braindump, add missing estimates, make room, order the day, and
finish. Capacity is an occasional preference; the ritual is optional and may be
used once or revisited during a day.

Success means the owner can enter from today's existing planned-time breakdown,
leave at any step, return to the same step on another device, skip a step that
does not help, and finish with an idempotent owner-and-local-date record. The
ordinary Planner remains immediately usable without the ritual.

## Existing journey and regression surface

Planner already rolls incomplete historical work into saved-local Today, keeps
Braindump next to the day rail on desktop and as a mobile destination, edits
planned duration on every task card, shows remaining estimated minutes in the
day header and selected mobile date, moves work between Braindump and a day,
and persists one canonical day order. The planned-time trigger opens the shared
task-progress popover. **Plan** separately opens the selected day's Timeline and
must retain that meaning.

The current standard journey is open Planner -> act on the visible day. It has
no daily prompt or required ritual. After this change that journey remains
unchanged. The optional journey is open today's planned-time breakdown ->
**Plan today** -> work through or skip the five bounded steps -> **Finish
planning**. Its standard-flow delta is zero because it never opens
automatically, and existing Timeline entry remains one action.

The regression surface is Today rollover and order; Braindump placement and
pagination; duration editing; planned-time totals and progress breakdowns;
desktop day-header hover controls; the 375 px selected-date trigger; task
details, Sort, Plan/Timeline, Quick Add, weekly review, mobile navigation,
read-only and offline Planner states; optimistic rollback; dialog focus and
history; saved timezone changes; duplicate browser/MCP mutations; and reduced
motion.

The current mock product, checked-in 1280 px and 375 px Planner references,
shared DayTimeBreakdown story, weekly-review modal, Settings Planning section,
and focused Playwright journeys were inspected. The product exposes every
required task mutation already; the new user data is only daily capacity and
ritual progress/completion.

## Current pattern evidence

The accepted [Sunsama task workflow study](./sunsama-task-workflows.md) was
revalidated on 2026-08-24 against Sunsama's current
[Daily Planning basics](https://help.sunsama.com/docs/getting-started/basics/daily-planning-the-basics/)
and [complete Daily Planning guide](https://help.sunsama.com/docs/usage-guides/daily-planning/).
It still uses a guided sequence of reviewing unfinished work, adding backlog
work, estimating, checking a configurable workload threshold, deferring work,
and ordering the day. It supports manual re-entry as well as automatic prompts.
Uredan adopts the sequence and manual re-entry, not the automatic prompt,
shutdown time, calendar timeboxing, sharing, channels, or actual-time model.

Akiflow's current [Rituals guide](https://product.akiflow.com/articles/0805246-rituals)
was revalidated on 2026-08-24. Its daily ritual reviews the prior day, checks
unplanned sources, chooses focus, defers non-urgent work, and may add a shutdown
calendar task. This supports a bounded review-and-choose flow while also showing
why Uredan should reject day ratings, productivity analysis, goals, notes,
calendar shutdown tasks, and automatic reminders.

Uredan already has the exact direct-manipulation and anchored-control patterns
needed for task movement, duration, order, and load inspection. External
evidence changes the sequence, not the product's task controls or information
architecture.

## Options and rejected alternatives

1. Automatically open daily planning on the first visit. Rejected because it
   adds a recurring step to the primary journey and repeats the interruption
   cost of the explicitly weekly-only review.
2. Add Daily planning to primary navigation or the authenticated header.
   Rejected because it creates permanent chrome for an optional contextual
   action and competes with Planner, Braindump, Tasks, and Timeline.
3. Replace the existing **Plan** action. Rejected because **Plan** already means
   the in-context Timeline and changing it would slow an established journey.
4. Put another always-visible action beside Sort, Plan, and Add. Rejected
   because the daily load trigger already owns the question the ritual answers
   and another control would crowd 288 px columns and 375 px floating actions.
5. Add **Plan today** to today's existing planned-time breakdown, then open one
   user-invoked full-screen focus boundary. Selected because it keeps entry at
   the load being decided, preserves every ordinary journey, and gives the
   multi-step work enough responsive and keyboard-safe space. The accepted ADR
   explicitly authorizes this focused modal exception.

## Recommended integration and before/after steps

Add **Daily capacity** to canonical Settings -> Planning after working hours.
Use the shared forgiving duration syntax and store 15–1,440 minutes. The
default is six hours until the owner chooses another value. Explain that this
is a planning boundary, not working hours or a target to maximize.

Keep every existing day total and progress breakdown. For current and future
days, add one neutral capacity sentence above task progress: planned estimate,
saved capacity, and either time remaining, an exact match, or time beyond the
preference. Do not add a gauge, percentage, score, warning color, streak,
celebration, or comparative language. Only saved-local Today adds a footer
action: **Plan today**, **Resume planning**, or **Review today's plan** according
to its authoritative state. Weekly Backlog and past days never offer it.

The full-screen flow keeps the complete Planner mounted and inert underneath,
like the accepted weekly-review focus boundary, and uses these pages:

1. **Review rolled work** lists today's incomplete tasks with a rollover count.
2. **Choose today's work** lists today's active tasks and loaded Braindump work;
   Add and Move to Braindump use the existing placement capability.
3. **Add estimates** keeps the ordinary duration editor beside each active task
   and identifies missing estimates without blocking continuation.
4. **Make room** repeats the neutral capacity sentence and lets the owner move
   any canonical task to Braindump. Being beyond capacity never blocks Next.
5. **Order the day** reuses the canonical day reorder capability through named
   Move up/down actions, then **Finish planning** records completion.

Every page has **Back** where applicable, **Skip step**, and **Exit planning**.
Skip advances without task mutation. Exit closes without changing the saved
current step. Re-entry resumes that step. Task changes save as they happen and
remain authoritative if the flow is exited. Finish is an idempotent monotonic
write for the owner and saved-local date; an already completed day opens the
final read-only review instead of erasing completion.

## State, responsive, accessibility, and data contract

- Desktop centers a bounded two-column step inside an opaque full-viewport
  dialog. At 375 px it stacks, owns vertical scrolling, respects safe areas,
  and keeps every control at least 44 px. Long titles and durations wrap without
  document overflow. Tablet follows the mobile stack until the content fits.
- Opening focuses the step heading and traps focus. Back/Next keep focus on the
  next heading. Exit, Escape, and completion return focus to the exact
  planned-time trigger. Escape means Exit, not Skip or Finish. Pointer and touch
  use the same named actions; no step depends on drag or hover.
- Reduced motion removes dialog and step transforms. No progress animation,
  celebration, sound, score, or capacity color is introduced.
- Initial Planner loading remains route-shaped. Starting or advancing writes
  only the ritual state; pending disables that transition, not task controls.
  A state failure stays inline with Exit and keeps its original action available
  to retry. An initial start failure is retried through **Plan today**. Empty rolled work,
  Braindump, estimate, and day lists each use one factual sentence and retain
  Skip/Next. Partial Braindump loading is disclosed rather than presented as a
  complete queue.
- Task mutation failure keeps the current page, restores only the failed
  optimistic change through the existing replica contract, and shows one
  scoped error. Later task changes cannot be overwritten by a stale ritual
  response.
- Read-only users can inspect capacity and task progress but cannot start or
  resume a mutating ritual. Offline Planner remains fully usable; the ritual
  action is disabled with reconnect guidance because cross-device step state
  is server-authoritative. No cached entitlement grants ritual writes.
- Moving work to or from Braindump is reversible through the same control and
  is not destructive. Finish changes no task. No confirmation or Undo-specific
  mutation is added.
- `profiles.daily_capacity_minutes` stores the owner preference. A new
  `daily_planning_sessions` row is unique by `(owner_id, local_date)` and stores
  the current step, completion instant, version, and timestamps. The server
  derives `local_date` from the persisted IANA timezone; input never supplies
  an owner or timezone. Completion is monotonic and repeated completion returns
  the same authoritative result.
- Browser and MCP adapters share versioned daily-capacity read/update and
  daily-planning state read/update capabilities. The ritual composes existing
  task move, update, and reorder capabilities; transport code does not reproduce
  ownership, entitlement, rollover, ordering, or local-date logic.
- The migration is expand-only: one nullable-compatible profile column with a
  server default and one new owner-cascading table. Application rollback leaves
  both unused; database rollback is a forward fix, not a drop.

## Verification plan

- Unit-test capacity parsing and neutral below/equal/beyond descriptions;
  saved-timezone date derivation; session create/resume/back/skip; version
  conflicts; monotonic repeated completion; owner isolation; and schema bounds.
- Database integration-test the additive default, owner/date uniqueness,
  cascade, exact owner predicates, idempotent completion, and migration chain.
- Storybook covers below/equal/beyond capacity, empty and partial task sources,
  every step, loading/error/read-only/offline, 375 px, keyboard focus, and
  reduced motion. Interaction tests exercise skip, back, task actions, exit,
  and finish.
- Browser tests at 1280 px and 375 px enter from today's existing breakdown,
  verify the unchanged Timeline action, move a Braindump task, set a duration,
  reduce load, reorder, exit and resume after reload, finish and reload, and
  confirm another owner/date is independent. Exercise keyboard-only focus,
  Escape return, touch targets, no overflow, and axe checks.
- Re-run weekly review, Planner load/progress, Braindump, duration, move,
  reorder, Sort, Plan/Timeline, read-only, offline, task-details, Settings,
  MCP registry, architecture, migration, formatting, lint, typecheck, full
  tests, Storybook, app build, and focused Playwright lanes.
