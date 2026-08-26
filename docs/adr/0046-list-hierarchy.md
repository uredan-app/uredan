# ADR 0046: List hierarchy

- Status: Accepted
- Date: 2026-08-25
- Extends:
  [ADR 0007](./0007-ux-safe-feature-integration.md) and
  [ADR 0012](./0012-mcp-first-application-access.md)
- Partially supersedes:
  [ADR 0013](./0013-personal-task-system-and-navigation.md) and
  [ADR 0014](./0014-advanced-personal-task-workflows.md)

## Context

[ADR 0013](./0013-personal-task-system-and-navigation.md) accepted user-managed
Lists as a flat organization axis: a task belongs to at most one List, and
Lists themselves are one level deep. [ADR 0014](./0014-advanced-personal-task-workflows.md)
kept nested projects out of scope.

Owners now need related Lists grouped under a parent List in the Tasks
sidebar, persisted sibling order for those children, and a choice when
filtering a parent: that List's tasks only, or every task in its sublists.
A careless implementation would turn parents into empty folders, add a Lists
manager destination, silently include descendant tasks in existing List URLs,
or break v1–v3 List contracts.

The current-product trace, Todoist versus Reminders evidence, options, and
whole-journey plan are recorded in
[List hierarchy UX](../research/list-hierarchy-ux.md).

## Decision

Allow an owner-scoped List tree. Each List may have one optional parent List
of the same owner. A task still belongs to at most one List; nesting does not
create a second organization axis, a project type, or automatic membership in
the parent.

Persist sibling order with the existing `sort_key`, scoped to Lists that share
the same `parent_list_id` (null for roots). Maximum depth is four, counting
the root as depth 0. The server rejects cycles, self-parenting, a missing or
foreign parent, and moves that would place any descendant beyond that depth.

Configure hierarchy on the existing Tasks surfaces only:

- Desktop sidebar drag reorders siblings or nests a List under another List.
- Selected-List overflow keeps Move up/down among siblings and adds Nest
  under previous and Move out.
- Edit List includes a Parent List select with No parent.

Do not add a top-level destination, standard-flow modal, or duplicate Lists
manager.

List views and List filters default to exact membership, matching today's
URLs. When the selected or filtered Lists have descendants, expose a labelled
**List scope** control: **This List** or **This List and sublists**. The
broader scope is URL-addressable as `includeDescendants=1` and may be stored
on a saved-view List filter. The server expands descendant IDs; clients must
not persist a stale flattened ID set as the only record of that choice.

Archive remains per List and keeps `parent_list_id`. Active children of an
archived parent appear among active roots until the parent is restored. Delete
promotes children to the removed List's parent, or to root, and never cascades
task unassignment through the subtree.

Add nullable `parent_list_id` to `task_lists` through an expand-only
migration. Existing rows remain roots without backfill. Preserve strict v1
List contracts without icon, color, or parent, v2 with icon only, and v3 with
icon plus color. Add v4 list/create/update/archive/restore/reorder
capabilities and MCP tools that include `parentListId`. Browser routes use v4.
Reorder v3 continues to permute all active Lists and must not clear parents.

`includeDescendants` is an optional boolean defaulting to false on the List
query filter and the List view. Existing `is_any_of` payloads stay exact.

## Consequences

- Owners can organize Lists as a shallow tree without changing task
  membership, planner placement, or Braindump.
- Exact List URLs and v1–v3 clients keep current membership semantics.
- Application, browser, database, and MCP code must prove v1–v3 outputs do
  not acquire `parentListId`.
- Sidebar, compact selector, Edit List, overflow, Filters, saved views, and
  List delete/archive must render and mutate the same parent/sibling contract.
- Schema rollback is forward-only; unused `parent_list_id` values remain if
  the application is reverted.
