# ADR 0021: Start-of-week review step

- Status: Accepted
- Date: 2026-08-03
- Amended: 2026-08-03
- Extends: [ADR 0007](./0007-ux-safe-feature-integration.md)
- Partially superseded by:
  [ADR 0041](./0041-daily-capacity-and-guided-planning.md)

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
IANA timezone, show **Weekly review · Step 1** in an opaque full-screen modal
above the complete authenticated application. The Planner header, notices,
navigation, Braindump, and day rail remain mounted in their normal geometry
underneath the inert modal; the review must not replace, hide, or push any of
them. Do not add a top-level destination or ritual settings in this iteration.

Step one shows the previous Monday-Sunday range, the count of currently active
tasks completed during that local period, the sum of current planned-minute
estimates on those tasks, and a read-only list of the matching task titles.
Planned estimates are not actual time. Reopened, trashed, and permanently
deleted tasks are not reconstructed as historical events.

**Continue to planner** writes the current Monday as the authenticated owner's
latest completed weekly-review week. The server validates it against the
current week in the saved timezone and confirms the idempotent, owner-scoped
write before closing the modal. Every device reads the same account state, so
completion on one device suppresses the review on the others. **Skip for now**,
Escape, and modal cancellation close the modal without acknowledgement. Other
days, subsequent account-acknowledged Monday entries, explicit Braindump
entries, and offline restore add no step. Summary failure offers Retry and
Skip and never blocks access to Planner. Completion failure keeps the modal
open with retry and Skip instead of claiming that the review was saved.

The summary composes the existing provider-neutral `tasks.query` capability
using its completed view and newest-completion ordering. Browser and MCP task
semantics therefore remain shared. Reading and completing the weekly-review
presentation state pass through `@uredan/application`, use the existing
preference scopes internally, and are registered as presentation exemptions
under ADR 0012. They store only one date-only Monday on the owned profile and
do not expose task content, a new external planning command, or a new MCP tool.

No placeholder for step two ships. ADR 0041 later accepts a separately invoked
daily planning ritual; it does not append a step to this automatic weekly recap
or change this acknowledgement contract.

## Consequences

- The first normal Monday Planner visit gains one explicit continuation step;
  all other standard entries retain their current step count.
- Completed work becomes visible without adding analytics, objectives,
  journals, timers, charts, calendar integration, or actual-time fields.
- Acknowledgement is account-synced. A nullable date-only profile field stores
  only the latest completed review week, and the additive migration remains
  compatible with the previously deployed application. The automatic migration
  performs no data backfill; an earlier device-local acknowledgement cannot be
  inferred on another device, but all completions recorded after this amendment
  use the canonical account state.
- The full-screen modal owns focus and visual hierarchy while leaving the
  underlying Planner layout unchanged and ready for immediate continuation.
- The online summary uses bounded pagination and states when its safety bound
  makes the recap partial.
- Existing Planner controls, mobile navigation, task mutations, entitlement,
  ownership, offline replica, and stable MCP contracts do not change.
