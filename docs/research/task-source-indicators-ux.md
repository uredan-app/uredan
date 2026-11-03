# Task source indicators UX impact

Status: accepted narrow extension of
[Provider-neutral integrations platform UX impact](./integrations-ux.md)

Last reviewed: 2026-11-03

Tracking issue: [INT-14 #216](https://github.com/uredan-app/uredan/issues/216).
Plural task links remain gated by
[INT-13 #214](https://github.com/uredan-app/uredan/issues/214).

## User outcome and frequency

An owner scanning Planner, Braindump, Tasks, or Trash can tell at a glance that
a task came from, or is linked to, an external source, and can tell when that
source needs attention, without the quiet planner turning into an integration
dashboard. In task details the owner can read the complete source record and
open it in the provider. Frequency is high for reading (every scan of a linked
task) and low for acting (only when a source is unavailable or disconnected).
Success means the same source and health meaning is read in every projection,
on every provider, without hover or color.

## Existing journey and regression surface

Traced on 2026-11-03 from `main` at `a4313b22` in code, shared stories, unit
tests, and the Linear e2e suite. The mock planner can show only Calendar,
GitHub, and Gmail origins through fixtures; the live Linear path was traced
through its e2e fixtures because there is no local live connector.

Before this change each provider rendered its own mark:

| Provider        | Compact task row (`TaskCard`)                                     | Task details                                                                                                   |
| --------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Google Calendar | `TaskOriginLink`, icon-only link, "Open source event for …"       | Same compact link inside a "Google Calendar source" section with Unlink                                        |
| GitHub          | `TaskOriginLink`, icon plus summary text hidden by ADR 0047 CSS   | Same compact element, visible summary "owner/repo#n · Issue · Open · Assigned · Last confirmed"                |
| Gmail           | `TaskOriginLink`, icon plus a visible "Gmail" word (ADR 0047 gap) | Bespoke two-line "Open in Gmail" / "Gmail · Source link unavailable" layout                                    |
| Linear          | None: the compact `origin` projection carries no Linear link      | `LinearTaskSourceLink` in a "Linear sources" region, "Captured from Linear" / "Linked to Linear", Unlink below |
| Azure DevOps    | None: Azure DevOps observes items but has no task-link writer yet | None                                                                                                           |

Four accessible-name grammars, three relationship vocabularies ("Created from",
"Captured from", "Linked to"), and two different ways of signalling an
unavailable source existed. GitHub's stale state was a trailing
"· Last confirmed" fragment that was invisible on compact rows.

Every compact projection (Planner day columns, Braindump, Tasks views, and
Trash) renders through `@uredan/ui` `TaskCard`, so the regression surface is
that card's action row, the task-details source sections in
`task-inspector.tsx` and `linear-task-sources.tsx`, and their Unlink dialogs
and focus return. The standard flow is: scan the row; optionally activate the
source mark (one activation, opens the provider in a new tab); or open task
details and read or unlink the source.

## Current pattern evidence

The interaction is already covered by accepted, recently revalidated research.
[Integrations UX](./integrations-ux.md) (reviewed 2026-08-30) accepts one
provider-neutral, always-perceivable compact source summary, a complete list in
task details, quiet healthy state, and the smallest actionable failure scope.
Its evidence includes
[Sunsama's GitHub integration](https://help.sunsama.com/docs/integrations/github/),
[Akiflow GitHub](https://product.akiflow.com/help/articles/5162538-github),
[Morgen task integrations](https://www.morgen.so/guides/import-tasks-from-your-external-tools),
and [Linear's GitHub integration](https://linear.app/docs/github-integration).
These products show a small provider mark on the task with the full record and
a source action in details, and none adds a persistent "synced" badge.
[ADR 0047](../adr/0047-icon-only-task-card-actions.md) separately requires
every task-card action to be icon-only, with a complete accessible name and
matching title, and exempts only state readouts such as checklist progress.

I revalidated these sources on 2026-11-03. They have not changed in a way that
affects the insertion point (an existing task-row mark and the existing
task-details section) or the information hierarchy. More competitor research
would not change a decision that only unifies an existing mark, so this brief
cites it rather than repeating it.

## Options and rejected alternatives

1. **Keep provider-specific marks and add states to each.** Rejected. Four
   grammars would keep diverging, and every later provider (Azure DevOps,
   Slack) would add another one.
2. **Add a text status chip ("Synced", "Paused") to task rows.** Rejected. It
   breaks ADR 0047's icon-only rows, makes healthy sync noisy, and the Gmail
   guidance forbids "Synced" or "Up to date" wording.
3. **Show source health only in task details.** Rejected. A disconnected or
   unavailable source would be invisible during the scan, where the owner
   decides whether to trust the link.
4. **One shared `TaskSourceIndicator` with a provider-neutral display contract
   and per-provider mappers (selected).** The compact mark stays icon-only. A
   non-healthy source adds a corner state glyph inside the same box. Like
   checklist progress, the glyph is a state readout, its shape differs per
   state, and it is never conveyed by color alone. Details list every source
   in one layout. Existing URL validators move into the mappers unchanged.

## Recommended integration and before/after steps

- `@uredan/ui` exports `TaskSourceIndicator`, the `TaskSourceDisplay` contract,
  `TaskSourceState`, `taskSourceAccessibleName`, and the mappers
  `taskSourceFromOrigin` (Calendar, GitHub, Gmail compact origin) and
  `taskSourceFromLinear` (generic v2 source read). `TaskOriginLink` and
  `LinearTaskSourceLink` are removed. Their behavior, validators, and stories
  move to the shared component.
- `TaskCard` renders the compact indicator for every task projection. Task
  details render the detail presentation inside the existing provider
  sections, and keep the existing Unlink confirmation and focus return.
- Relationship copy is **From {Provider}** for a source the task was created
  from, and **Linked to {Provider}** for an attached source. When plural links
  arrive, compact copy becomes **{n} sources**.
- The component accepts several sources. Compact rows show the primary source
  mark plus a visible `+N` readout, and details list every source. Persistence
  and browser/MCP plural reads are blocked on #214, so no projection passes
  more than one source today.

Step delta for the standard flow: zero. Activating a compact mark is still one
activation, details still contain one source action per source, and Unlink
still takes one confirmation.

## State, responsive, accessibility, and data contract

### States

| State                 | Produced today by                                            | Compact row                                   | Details                                                                              |
| --------------------- | ------------------------------------------------------------ | --------------------------------------------- | ------------------------------------------------------------------------------------ |
| `healthy`             | All providers when connected and available                   | Provider mark only, no glyph                  | No state line. Shows identity, scope, **Open in {Provider}**, and times              |
| `syncing`             | Reserved (no producer persists it yet)                       | Mark plus refresh glyph, which never animates | "Checking the source…"                                                               |
| `stale`               | GitHub `stale: true`                                         | Mark plus clock glyph                         | "Showing last confirmed details." The link stays available                           |
| `paused`              | Reserved for connection pause (#214 health cutover)          | Mark plus pause glyph                         | "Sync paused. Resume it in Settings → Integrations." The link stays available        |
| `permission_required` | Reserved for permission downgrade (#214 health cutover)      | Mark plus lock glyph                          | "Permission required. Review access in Settings → Integrations." No link             |
| `disconnected`        | Gmail and Linear `connectionState: "disconnected"`           | Mark plus unplugged glyph, no link            | "Disconnected. Reconnect the account in Settings → Integrations." No link            |
| `unavailable`         | Gmail and Linear `sourceState: "unavailable"`, unsafe URLs   | Mark plus link-off glyph, no link             | "Source link unavailable. Review the connection and selected scope in Integrations." |
| `deleted_at_source`   | Reserved for provider tombstones (#214 lifecycle projection) | Mark plus trash glyph, no link                | "Deleted at source. The task stays in Uredan."                                       |
| `unlinked`            | Local-only (pending or confirmed unlink overlay)             | Not rendered; the projection drops the link   | "Unlinked. The task stays in Uredan."                                                |

`unavailable` keeps the accepted **Source link unavailable** copy from ADR 0050.
It is never an initial-capture fallback. Calendar origins have no sync, so they
are always `healthy`. A Calendar origin without a validated URL renders a
passive mark. Copy never says "Synced" or "Up to date".

### Interaction, focus, and touch

- A source with a validated `href`, and no local `linkDisabledReason` such as
  offline, checking, or an unknown unlink result, is a link (`target=_blank`,
  `rel=noreferrer`). Otherwise the mark is passive `role="img"` and keeps the
  same name, so it is informational, not actionable. Recovery actions live in
  Settings and Unlink in task details, so the compact mark never becomes a
  repair control.
- The compact mark keeps its existing DOM position in the action row,
  between checklist and Labels. A 44 px target on coarse pointers and 375 px,
  and the 32 px desktop tier, are unchanged. The state glyph is absolutely
  positioned inside the same box, so it never shifts neighbouring controls.
- Accessible name grammar:
  `[Open ]{Provider} {item}[, {state}][: {identity}] for {task title}. {From/Linked to Provider}.`
  For example: "GitHub issue, showing last confirmed details:
  uredan-app/uredan#344 · Open · Assigned for Weekly review. From GitHub." The
  hover `title` repeats the same name without the task title. Multi-source
  compact names append "Plus N more sources in task details."
- Details tab order per source: **Open in {Provider}**, then that source's
  Unlink. Focus return after Unlink is unchanged.
- No toast is added. A failure appears once, at the source in details and as
  the compact glyph, never in both a toast and inline UI.

### Responsive, zoom, contrast, and motion

- At 375 px and 200% zoom the compact mark is fixed-size and icon-only. In
  details, identity, scope, and state lines wrap with `break-words` and
  `min-w-0`, and never cause document overflow.
- High contrast: the glyph is a distinct lucide shape on a `bg-card` ring with
  `forced-colors` preserved, and every state also reads as text in details and
  in the accessible name.
- Reduced motion: no state animates. `syncing` uses a static glyph.

### Loading, offline, read-only, error, rollback

- Compact marks render from the cached canonical task projection, so they
  remain readable offline. The link is disabled only when the source is not
  available. Details pass `linkDisabledReason` for offline or checking, which
  renders a passive mark and the reason text.
- Read-only entitlement and Trash keep the mark readable and the link
  usable. Unlink stays disabled exactly as before.
- Linear's existing loading, error, retry, and optimistic unlink overlay is
  unchanged. Only its per-source rendering moves to the shared indicator.

### Data and privacy

The display contract carries only already-projected, validated fields: provider,
item kind, relationship, state, identity, lifecycle summary, account or
workspace scope, a provider-validated HTTPS URL, and capture and confirmation
instants. It never carries installation IDs, link IDs, raw payloads, secrets, or
internal error details. The component also rejects any non-HTTPS or
credential-bearing `href` as defense in depth.

Browser and MCP already share the v2 generic source schema
(`tasks.integration_sources.list_v2`, with `connectionState`, `sourceState`,
and `relationshipMode`). This change derives state only in presentation, from
those same fields, so no capability, schema, or MCP contract changes. A unified
persisted health enum for paused, permission-required, and deleted-at-source,
and a compact Linear and plural projection, need the #214 metadata cutover and
a versioned sync-protocol addition.

## Verification plan

- Shared unit tests (`task-source-indicator.test.tsx`) cover the mappers for
  every provider; the URL validators (moved unchanged); every state's name,
  glyph, and detail copy; healthy quietness; multiple providers; multiple
  links from one provider; stale; permission loss; deletion; unlink; offline;
  read-only; and privacy (no link ID in the DOM).
- Storybook interaction stories cover compact and detail presentations for each
  provider and state, multi-source compact and details, keyboard focus, 44 px
  targets at 375 px, no horizontal overflow on long labels, and the
  accessibility checks.
- Existing `TaskCard`, task-details, Linear sources, and unlink tests are
  updated to the shared copy and still assert focus return, read-only, Trash,
  and offline behavior.
- Root gates: format, architecture, env, MCP, recovery, lint, typecheck, unit
  tests, and Storybook build and test.
