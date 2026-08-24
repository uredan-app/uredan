# ADR 0041: Daily capacity and optional guided planning

- Status: Accepted
- Date: 2026-08-24
- Extends:
  [ADR 0007](./0007-ux-safe-feature-integration.md),
  [ADR 0012](./0012-mcp-first-application-access.md), and
  [ADR 0019](./0019-exclusive-braindump-placement.md)
- Partially supersedes:
  [ADR 0021](./0021-start-of-week-review-step.md)

## Context

Uredan already provides rollover, exclusive Braindump/day placement, duration
estimates, descriptive day totals, canonical ordering, and an optional
Timeline. The accepted Sunsama workflow study deferred a guided daily ritual,
and ADR 0021 deliberately limited the recurring review to one Monday summary.

Issue 28 accepts the strongest deferred extension of the day-first promise: a
personal daily-capacity preference and an optional guided sequence for making
today finite. A careless implementation would interrupt every Planner entry,
replace the existing Timeline action, add permanent ritual navigation, turn
capacity into a score, or implement browser-only task orchestration.

The current-product trace, revalidated Sunsama and Akiflow evidence, options,
state contract, and whole-journey plan are recorded in
[Daily capacity and guided planning UX](../research/daily-capacity-planning-ritual-ux.md).

## Decision

Add an owner-scoped daily-capacity preference of 15 through 1,440 planned
minutes. New profiles resolve to six hours until changed. Settings -> Planning
owns the labelled editor and explains that capacity is a planning boundary,
not a working-hours value or a target to maximize.

The existing planned-time breakdown may compare a current or future day's
incomplete task estimates with that preference using neutral factual prose.
It retains the exact planned total and task-progress content. It adds no
percentage, gauge, productivity score, shame signal, warning color, streak,
celebration, or actual-time claim.

Only saved-local Today's breakdown adds a direct ritual action. It is labelled
**Plan today**, **Resume planning**, or **Review today's plan** from the
authoritative daily state. It opens a user-invoked full-screen focus boundary
over the mounted Planner. This explicit exception permits the focused modal
because the sequence spans several existing direct controls; it does not
permit an automatic prompt, recurring required step, top-level destination,
header control, duplicate Timeline action, or ritual settings surface.

The five pages are Review rolled work, Choose today's work, Add estimates,
Make room, and Order the day. They compose existing canonical task move,
update, and reorder capabilities. Skip advances without task mutation; Back
changes only the saved step; Exit and Escape retain the current step; re-entry
resumes it. Task mutations save as they happen and keep their established
local-first rollback semantics. Being beyond capacity never blocks
continuation. Finish changes no task and writes completion idempotently.

Store `daily_capacity_minutes` on the owned profile. Store daily ritual state
in an additive `daily_planning_sessions` table keyed by owner and date-only
local day, with current step, nullable completion instant, version, and
timestamps. The application derives the date from the persisted IANA timezone.
Completion is monotonic: a repeated completion returns the same completed
state, and a completed local day cannot be reset by a stale request.

Register versioned read/update capabilities for daily capacity under
`preferences:read` / `preferences:write` and for daily ritual state under
`tasks:read` / `tasks:write`. Browser and MCP adapters call the same
`TaskApplication` use cases. Existing task capabilities remain the only
authority for placement, estimate, and order mutations. Inputs accept no owner
ID, timezone override, sort key, or client-computed local date.

The guided flow is online-only because its resume state is account-synced.
Offline Planner task editing remains available without it. Read-only access
keeps capacity and load visible while disabling ritual entry. No task content
or ritual task selection is copied into the session table or logs.

The schema change is expand-only and backward-compatible. Application rollback
redeploys the earlier build and leaves the unused profile column and session
rows intact. Database rollback is forward-only; repair defects in a later
additive migration instead of dropping shared data.

## Consequences

- Ordinary Planner entry, capture, planned-time inspection, Sort, and
  Plan/Timeline retain their current step counts.
- The optional ritual makes rollover, Braindump, duration, capacity, and order
  one recoverable sequence without creating another task system.
- Daily capacity remains descriptive preference data, not analytics, tracked
  time, performance history, or a goal-completion score.
- Account-synced step and completion state add an owner/date data lifecycle and
  matching browser/MCP contracts.
- The focused implementation and verification contract is the linked UX brief.
