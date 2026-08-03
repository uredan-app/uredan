# ADR 0021: Start-of-week review step

- Status: Accepted
- Date: 2026-08-03
- Extends: [ADR 0007](./0007-ux-safe-feature-integration.md)

## Context

Uredan opens directly into the Planner and previously deferred guided rituals.
The product decision for this change is to add one recurring start-of-week
step that summarizes the previous week. A later step may plan work from the
new week's Backlog, but that workflow is not yet accepted or implemented.

Because the summary adds a recurring step to the primary journey, ADR 0007
requires an explicit accepted product decision. The interaction evidence,
state contract, alternatives, and whole-journey regression plan are recorded
in [Weekly review step one UX](../research/weekly-review-ux.md).

Uredan does not track actual time or preserve an immutable historical plan.
The existing canonical task query can read current completed tasks, completion
instants, and planned estimates. The review must describe only those facts.

## Decision

On the first normal authenticated Planner entry on Monday in the user's saved
IANA timezone, show one in-route **Weekly review · Step 1** before the Planner
body. Do not use a modal, add a top-level destination, alter the fixed mobile
navigation, or add ritual settings in this iteration.

Step one shows the previous Monday-Sunday range, the count of currently active
tasks completed during that local period, the sum of current planned-minute
estimates on those tasks, and a read-only list of the matching task titles.
Planned estimates are not actual time. Reopened, trashed, and permanently
deleted tasks are not reconstructed as historical events.

**Continue to planner** acknowledges the current week in a content-free,
device-local cookie and opens the existing Planner. **Skip for now** opens the
Planner without acknowledgement. Other days, subsequent acknowledged Monday
entries, explicit Braindump entries, and offline restore add no step. Summary
failure offers Retry and Skip and never blocks access to Planner.

The summary composes the existing provider-neutral `tasks.query` capability
using its completed view and newest-completion ordering. Browser and MCP task
semantics therefore remain shared. The in-route layout, Monday trigger, focus
behavior, and acknowledgement cookie are accepted as a presentation exemption
under ADR 0012: they store no task content, owner identifier, entitlement, or
workflow mutation and do not require a separate MCP tool.

No placeholder for step two ships. A future backlog-planning step requires its
own UX impact update and must preserve the weekly Backlog's accepted placement,
ownership, ordering, read-only, rollback, offline, and MCP semantics.

## Consequences

- The first normal Monday Planner visit gains one explicit continuation step;
  all other standard entries retain their current step count.
- Completed work becomes visible without adding analytics, objectives,
  journals, timers, charts, calendar integration, or actual-time fields.
- Acknowledgement is device-local. Another device may offer the same weekly
  recap, which is preferable to persisting a browser-only account mutation.
- The online summary uses bounded pagination and states when its safety bound
  makes the recap partial.
- Existing Planner controls, mobile navigation, task mutations, entitlement,
  ownership, offline replica, database schema, and stable MCP contracts do not
  change.
