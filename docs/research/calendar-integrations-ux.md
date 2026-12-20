# Calendar integrations UX impact

Status: decision brief

Reviewed: 2026-08-09

Decision: [ADR 0027](../adr/0027-read-only-calendar-integrations.md)

Issues: [#194](https://github.com/uredan-app/uredan/issues/194),
[#195](https://github.com/uredan-app/uredan/issues/195),
[#196](https://github.com/uredan-app/uredan/issues/196), and
[#199](https://github.com/uredan-app/uredan/issues/199)

## Routine Calendar scheduling (2026-12-15)

### User outcome and frequency

Owners who enable Calendar should keep seeing current events without waiting
for background refresh or taking another action. Group routine checks within
the existing fifteen-minute healthy freshness target.

### Existing journey and regression surface

Owners select calendars in Settings and return to Planner, Plan or Timeline.
The minute worker reconciles provider changes even after a missed push.
Selection, initial sync, event actions, revocation, retries and watch renewal
all depend on deadlines that may precede the next routine check.

### Current pattern evidence

The [quiet refresh study](#quiet-background-calendar-refresh-addendum) and
[ADR 0027](../adr/0027-read-only-calendar-integrations.md) cover this exact
journey. Rechecked the UI and brand guides, `usePlannerCalendar` and its
30-second refresh, the disabled Last confirmed story, browser recovery tests
and the worker's parallel discovery, sync and renewal paths. No new workflow,
component or visual treatment is needed.

### Options and rejected alternatives

Restricting the cron to quarter hours would delay urgent work. Keeping separate
timers from completion scatters routine polls across minutes. Align only
healthy routine deadlines and keep the existing minute worker and repair bound.

### Recommended integration and before/after steps

Before and after, enter Planner and continue planning with zero extra steps.
Background completion requires no dismissal, cancellation or focus change.
Settings retains its own retry, cancellation and focus return.

### State, responsive, accessibility, and data contract

Desktop and 375 px touch views retain the same keyboard focus, motion, loading,
empty and offline behavior. Keep the actual confirmation timestamp, stale
indicator and disabled actions on error. Read-only access, checkbox rollback,
disconnect and deletion fences, owner isolation, browser and MCP projections
and reminder delivery remain unchanged.

### Verification plan

Exercise simultaneous accounts, exact and late boundaries, an earlier
deadline, a missed push, watch renewal, failure recovery and capacity overflow
against synthetic fixtures. Check Planner refocus and stale recovery on desktop
and mobile, plus selection and event actions. Compare freshness, backlog,
provider failures and reminder handoffs after release. Revert the scheduling
change through the normal release if any regress.

## Quiet background calendar refresh addendum

Reviewed: 2026-10-03

### User outcome and frequency

Returning to Planner keeps confirmed calendar cards visually stable while the
browser checks for updates. Focus, visibility, reconnect, and the existing
30-second refresh are frequent passive events. Success means a healthy refresh
does not briefly add **Last confirmed** or disable event actions.

### Existing journey and regression surface

The supplied production Planner capture, `usePlannerCalendar`, event projection
mapping, `CalendarEventCard` stories, and calendar browser tests were inspected.
Every refresh currently replays the device cache with `forceStale` before the
server read, even when that range is already confirmed on screen. This adds
temporary stale text and disables Dismiss/Create task until the response.

The journey remains **return to Planner -> continue planning**, with zero added
steps, focus transitions, controls, or destinations. Initial range restoration,
offline use, failed refreshes, server-reported staleness, Plan/Timeline overlays,
event actions, and projection purges after deselection/disconnect are the
regression surface. The production capture is baseline evidence only; no live
account or provider data is changed for verification. Local mock browser
verification will use synthetic events and isolated ports.

### Current pattern evidence

The accepted connection/event states and responsive/accessibility contract in
this brief already require healthy synchronization to remain quiet, retained
stale/offline events to explain their timestamp, and background work to preserve
focus. ADR 0027 requires stale data to remain identifiable and projection purges
to prevent removed events from returning. These exact patterns were revalidated
against the current hook, cache epoch checks, shared stale-event story, and
product UI/brand guides. This is a correction to the accepted refresh behavior;
another external workflow comparison would not change its insertion point.
Figtree, Stone tokens, logo assets, and the existing event primitive remain
appropriate, so no shared component or visual token is added.

### Options and rejected alternatives

1. Remove the stale indicator everywhere. Rejected because offline, failed, and
   provider-stale projections still need a truthful freshness explanation.
2. Delay stale text with a timer or replace it with a spinner. Rejected because
   routine background work would still introduce visual activity and new timing
   behavior.
3. Retain the current projection during an online background read, and restore
   the visibly stale device snapshot only for initial/offline display or a
   failed read. Selected because it removes the flash at its cause and keeps
   existing recovery semantics.

### Recommended integration and before/after steps

The existing hook continues reading the owner/session-fenced cache and the same
calendar API. An online refresh of an initialized range leaves the current
cards and actions in place until the response. Initial cache restoration and
cache-only/offline display remain visibly stale. A failed request restores the
retained cache as stale and keeps the existing error/retry state. Successful
reads apply the server's actual stale flag, including partial provider failure.
Cancelled reads cannot publish cache or network results. Entry, completion,
cancellation, and focus return use the existing path; the step delta is zero.

### State, responsive, accessibility, and data contract

- Desktop and 375 px touch views share the hook. Cards, names, action targets,
  and layout stay stable during a healthy background read.
- Keyboard focus remains on the current control; refreshing does not briefly
  disable a focused event action or add a live announcement. No animation is
  added, so reduced motion uses the same behavior.
- Initial loading/empty states remain unchanged. Offline/cache-only display,
  failed requests, and server-stale events retain **Last confirmed** and the
  existing disabled event actions. Task work remains usable.
- Read-only entitlement, provider flags, pending event mutations, their
  rollback, Dismiss/Undo, and Create task retain their existing policies. No
  destructive operation is introduced.
- The response remains authoritative for event content, disposition, freshness,
  and epoch. Owner/session isolation, retention, purge fences, capabilities,
  schemas, browser/MCP semantics, auth, and billing do not change.

### Verification plan

- Hook tests hold requests open through focus, visibility, online, and periodic
  refresh; assert no transient stale projection and apply the returned update.
- Cover initial cached display, offline restoration, failed-read fallback and
  recovery, server-reported staleness, and cancellation/purge isolation.
- Browser coverage at desktop and 375 px holds a focus refresh, checks text,
  action availability and focus stability, then checks failed refresh and
  recovery. Re-run event Dismiss/Undo/Create task, Plan/Timeline display, and
  the held pre-deselect response regression.
- Run formatting, architecture, environment, recovery, MCP, lint, typecheck,
  unit tests, database-chain checks, and product builds. Existing shared
  CalendarEventCard stories continue covering stale/disabled presentation;
  no shared UI implementation or export changes.

Local verification on 2026-10-03 passed all 11 hook regressions under React
Strict Mode, 24 focused hook/projection/cache tests, the root unit test gate
(1,447 app tests passed; 18 opt-in PostgreSQL cases skipped), formatting,
architecture, environment, MCP, recovery, migration-chain, lint, typecheck, and
both product builds. Eight focused browser checks passed with 12 deliberate
project exclusions: the new refocus/failure/recovery journey in desktop and
375 px Chromium/WebKit, plus the existing Planner/Plan/Timeline display,
Dismiss/Undo/Create task, mobile Plan, and pre-deselect purge regressions in
their reference projects. Desktop and mobile held-refresh screenshots were
inspected. The browser fixture uses a current confirmation timestamp so it
exercises the retained cache rather than aging out under the 30-day policy.

## Calendar-account choice truncation addendum

Reviewed: 2026-08-25

### User outcome and frequency

A person with several connected calendar accounts can scan and select an
account without a long email making one choice taller than its peers. Calendar
configuration is occasional. Success means a constrained desktop account
choice stays on one line with an ellipsis while its complete email remains its
accessible name.

### Existing journey and regression surface

The journey remains **Settings -> Integrations -> Calendar preferences ->
account choice** and its step-count delta is zero. The fixed-width desktop
choice rail already owns the available width, but its email currently uses
word-breaking and can wrap. The adjacent regression surface is selected-state
styling, pointer and keyboard activation, focus visibility, the mobile account
selector, 200% zoom, and document overflow.

### Current pattern evidence

The accepted rich-selection guidance already requires viewport-bounded content
and long names that truncate without hiding their selected meaning. The same
calendar brief requires a labelled narrow selector and complete accessible
account identity. This is an exact correction to those accepted Uredan
patterns, so external workflow research would not change the insertion point
or information hierarchy.

### Options and rejected alternatives

1. Widen the account rail. Rejected because it would reduce the calendar-detail
   region and still fail for sufficiently long addresses.
2. Keep wrapping. Rejected because variable-height choices weaken scanning and
   reproduce the reported defect.
3. Truncate only the visible text in the existing choice while retaining the
   complete DOM text and button name. Selected because it changes no control,
   state, or interaction.

### Recommended integration and before/after steps

Replace word-breaking on the desktop account-choice label with single-line
ellipsis truncation. Keep the full email as the button's accessible name and
leave selection, focus, and the compact mobile Select unchanged. Entry,
completion, cancellation, and focus return therefore do not change.

### State, responsive, accessibility, and data contract

The treatment applies equally to selected, unselected, loading-confirmed,
healthy, stale, read-only, and provider-off account labels. Pointer, touch,
keyboard, focus, reduced motion, empty, error, rollback, and destructive
behavior are unchanged. Desktop and 200% zoom truncate inside the rail; the
375 px selector retains its existing one-line clamp and complete option text.
No data, ownership, server-authority, browser, or MCP contract changes.

### Verification plan

Add a focused rendered-component assertion for the truncating account label
and browser coverage with an intentionally long email that verifies one-line
ellipsis styles, full accessible naming, account activation, and no document
overflow. Re-run the focused calendar component and browser tests at desktop
and 375 px, then formatting, architecture, MCP, lint, typecheck, tests, and the
app build.

## Consolidated account and calendar management addendum

Reviewed: 2026-08-25

This addendum supersedes the separate-card and single-provider-mark layout
decisions in the provider-led preferences addendum below.

### User outcome and frequency

A person with several connected calendar accounts can choose an account and
manage that account's connection, recovery, and calendars in one place. These
are occasional Settings actions. Success means **Calendar preferences** is the
only connected-account management card and each account choice makes its
integration source recognizable without hiding the verified email.

### Existing journey and regression surface

Today the journey splits into Add another account -> Connected accounts for
status/reconnect/disconnect and Calendar preferences for account selection and
calendar visibility. The same accounts therefore appear twice. The revised
journey is Add another account -> Calendar preferences -> account choice ->
scoped account or calendar action. Selecting an account remains one action;
reconnect, retry, disconnect, and calendar selection retain their step counts.
The regression surface is account switching, provider identity, long labels,
callback focus, recovery errors, retry state, disconnect focus, read-only and
provider-off cleanup, 375 px, 200% zoom, keyboard, touch, and calendar rollback.

### Current pattern evidence

The accepted provider-led addendum already places account choices beside one
selected account's calendars, and Notion Calendar's cited current pattern keeps
account and calendar configuration in one hierarchy. Uredan's selected-detail
patterns keep scoped actions with the selected object. This is a consolidation
of those accepted patterns, so additional external research would not change
the route or information hierarchy.

### Options and rejected alternatives

1. Keep both cards and restyle them. Rejected because it preserves duplicate
   account representation and split management.
2. Put an action menu on every account choice. Rejected because it would create
   competing selection and menu controls in a narrow rail and make mobile
   composition diverge.
3. Keep provider-marked account choices and place status, recovery, retry,
   reconnect, and disconnect in the selected-account detail above its calendars.
   Selected because account and calendar actions share one context on desktop
   and mobile without adding a route, modal, or step.

### Recommended integration and before/after steps

Remove the Connected accounts card. Keep **Add another account** followed by
one **Calendar preferences** card. On desktop, show compact provider-marked
account choices beside the selected detail; on narrow screens, use the existing
labelled Select with the same provider mark in its value and options. The
selected detail shows the complete email, enabled count, last-confirmed/status,
recovery, direct retry when applicable, and a labelled overflow containing
Reconnect and Disconnect. Calendar rows remain directly below it.

The provider mark is source recognition, not an account avatar. The email
remains the accessible choice name. Switching accounts updates the detail
without moving focus. Callback success focuses the affected selected-account
heading; recovery focuses its account menu. Menu dismissal returns focus to
that menu, Disconnect cancellation returns there, and successful Disconnect
selects and focuses the next account, then the previous account, Add, Connect,
or provider heading under the existing order.

### State, responsive, accessibility, and data contract

- Healthy, syncing, stale, reconnect-required, retrying, failed, read-only, and
  provider-off state remain scoped to the selected detail. Disconnect remains
  available when other mutations are disabled; errors and drafts do not leak
  when accounts switch.
- Desktop account choices stay one line and truncate with a complete accessible
  email. At 375 px the Select stays one line and its options remain named.
  Provider marks are decorative. All actions retain 44 px coarse-pointer
  targets, focus visibility, keyboard activation, Escape behavior, and 200%
  zoom without document overflow. Reduced motion behavior is unchanged.
- Empty accounts retain Connect; one account omits the selector but keeps its
  selected detail. Loading keeps confirmed content; account-list failure does
  not discard it. Disconnect remains the only destructive action and keeps its
  confirmation and retry path.
- No credential, calendar, ownership, server-authority, browser, MCP, schema, or
  projection contract changes.

### Verification plan

Update component coverage to assert one Calendar preferences card, no Connected
accounts card, provider-marked account choices, and selected-account actions.
Exercise account selection, reconnect recovery, retry, disconnect
cancellation/failure/success focus, read-only cleanup, calendar rollback, long
labels, and provider icons in focused Chromium desktop tests. Re-run the 375 px
and 200% zoom journeys, formatting, architecture, MCP, lint, typecheck, unit
tests, Storybook/app builds, and relevant end-to-end coverage.

## Provider-led preferences and reusable color picker addendum

Reviewed: 2026-08-13

### Layout and event-color clarification

The provider action order is **Add another account**, connected accounts, then
a separate **Calendar preferences** surface. The Add action belongs at the top
because it changes the account collection; it is not a footer for the last
account. Connected accounts and calendar preferences remain sibling sections
under the one Google Calendar provider rather than nesting preferences inside
the account card. This changes no setup step, authority, or focus contract.

The effective Uredan display color selected for a calendar is also the
subordinate leading accent and low-chroma tint for that calendar's events in
Planner and Timeline. Event title, calendar provenance, and Busy or Free text
remain visible, so color is never the only identifier. The provider color or a
deterministic neutral is used when no owner preference exists. Existing v1 and
v2 projection contracts remain stable; a versioned projection adds the
effective color for browser and MCP consumers.

### User outcome and frequency

A person with one or more connected Google accounts can recognize the provider
and connection state at a glance, choose which account to configure, and manage
calendar visibility, a Uredan-only display name, and a recognition color without
leaving Integrations. Connection management remains occasional; calendar
selection and presentation changes are less frequent. Success means the page
reads first as one Google Calendar integration rather than a stack of provider
cards, while every calendar remains identifiable by text when color is absent.

The normal Planner journey gains zero steps. The connected Integrations page
keeps calendar preferences in the existing route and visible account context.
Selecting a calendar still saves immediately. Opening one calendar's anchored
settings, changing its name or color, and saving adds only the steps required by
that new optional preference. The display name and color change Uredan only;
they never rename or recolor Google Calendar.

### Existing journey and regression surface

The existing connected journey is Settings -> Integrations -> one repeated
account section -> Choose calendars -> immediate checkbox change. Reconnect,
retry, and Disconnect are account-scoped; Disconnect owns the only destructive
confirmation. The revised surface keeps the same route and authority but makes
the Google provider heading a compact identity row, presents connected accounts
as a quiet account list, and keeps one selected account's calendar preferences
in a responsive detail region below it. Reconnect and Disconnect move into that
exact account row's labelled overflow, while Try sync again stays a direct
recovery only when that account needs attention. Their confirmation, recovery,
and focus contracts do not change.

The regression surface is multi-account focus and selection, provider-off and
read-only states, callback focus, calendar selection rollback, account retry,
Disconnect focus recovery, long account/calendar names, same-named calendars,
provider rediscovery, external-event provenance, Settings navigation, 375 px,
200% zoom, keyboard, touch, high contrast, and reduced motion.

The current Uredan route, component tests, and deterministic Playwright account
fixture were re-read on 2026-08-13. The page currently repeats bordered account
sections and hides every calendar list behind a Choose calendars disclosure.
The supplied visual references show one provider/account summary followed by a
calendar-account selector and per-calendar settings. No live third-party account
was authenticated for this addendum.

### Current pattern evidence

- [Notion Calendar](https://www.notion.com/en-gb/help/manage-your-calendars-and-events)
  documents multiple connected calendar accounts, calendar visibility beside a
  visible calendar name, and a per-calendar overflow for color. Its dedicated
  calendar-client sidebar is denser than Uredan needs, but the account ->
  calendar hierarchy and point-of-use color action transfer cleanly.
- Google's current
  [Calendar personalization guidance](https://support.google.com/a/users/answer/9323423)
  documents a preset palette plus a custom color for a calendar. This supports
  a compact palette with an explicit custom editor rather than exposing raw RGB
  fields as the first decision.
- Uredan already uses eight named recognition colors for Lists and Labels and
  requires visible names alongside them. The new shared picker reuses that
  recognizable first tier while allowing a consumer-owned custom-color policy.
  A reusable picker does not itself authorize arbitrary colors for Lists,
  Labels, priorities, themes, or semantic state.

### Options and rejected alternatives

1. Keep repeated account cards and add rename/color controls to every expanded
   calendar row. Rejected because dense forms would dominate an occasional
   Settings page and every account would compete for attention.
2. Add a nested Calendar Preferences route, modal, or permanent top-level
   destination. Rejected because it removes provider/account context, adds
   navigation or interruption, and duplicates the accepted Integrations owner.
3. Copy a full calendar-client sidebar, notifications, resync command, and
   provider event-editing controls. Rejected because Uredan is a read-only
   planning integration, not a calendar client.
4. Keep one provider group and account list, show one account's calendar
   preferences inline, save selection per row, and open rename/color in an
   anchored popover. Selected because it preserves context, keeps the common
   selection action direct, and progressively discloses the two less-frequent
   presentation fields.

### Recommended integration and before/after steps

The Google Calendar mark appears once beside the visible provider name. A
connected account row shows verified email, a non-color-only status, enabled
calendar count, and one labelled overflow. Selecting the account row changes
only the preferences detail below it. The account overflow contains Calendar
preferences, Reconnect, and Disconnect account; Try sync again remains visible
beside a stale or unavailable account. Unavailable actions retain their
explanation.

At desktop width, account choices and the selected account's calendar list may
share a two-column preferences surface. At narrow widths, the account choices
become a labelled selector above the same list. Do not create a second Settings
sidebar at 375 px. Calendar rows keep a checkbox, visible color swatch, complete
name, Primary text where applicable, timezone or recovery text, and a labelled
settings action. The checkbox commits immediately. The settings action opens
one anchored editor with a bounded name field, shared color picker, Restore
provider defaults, Cancel, and Save changes. Escape or Cancel returns focus to
that calendar's settings action; success closes and returns focus; failure keeps
the draft and editor open with Retry through Save changes.

The shared color picker presents caller-supplied named swatches first and an
explicit Custom color disclosure. Its custom editor uses a two-dimensional
saturation/value control, hue control, hex value, and RGB fields that remain one
synchronized value. Arrow keys adjust the focused control, typed values are
bounded before emission, and the selected color is exposed in text as well as
visually. A functional color spectrum is allowed only inside this picker; it is
not an ambient, identity, selection, status, or control gradient.

### State, responsive, accessibility, and data contract

- Loading keeps provider/account/calendar geometry stable. Empty accounts keep
  Connect. A connected account with no readable calendars keeps its recovery
  guidance in the preference detail. Account and row failures stay scoped.
- Read-only disables selection, rename, color, Connect, Add, Reconnect, and
  retry while retaining account/calendar content and Disconnect. Provider-off
  keeps the same cleanup surface. Pending selection affects only its checkbox;
  pending preferences affect only that calendar editor.
- The provider mark is decorative because Google Calendar is visible text.
  Connected, stale, syncing, and needs-attention state use text and icon, never
  hue alone. Swatches retain visible calendar names and accessible color names
  or hex values.
- Desktop, 375 px, touch, keyboard, and 200% zoom retain 44 px effective
  targets, wrapping labels, no horizontal overflow, Escape unwinding, and exact
  focus return. Reduced motion makes swatch and editor state changes immediate.
- The server stores the provider label and provider color separately from a
  nullable owner-scoped display-name and display-color preference. Provider
  rediscovery may update provider fields but never overwrites preferences. A
  blank name means restore the provider label; an absent custom color means use
  the provider color or deterministic neutral fallback. Inputs are strict,
  bounded plain text and uppercase `#RRGGBB`; no owner ID or provider identifier
  is accepted from the browser.
- The effective display label is used for Uredan calendar provenance. The color
  is a subordinate calendar-event accent and does not recolor task cards,
  semantic states, or the Google provider identity. Connection and presentation
  mutations remain accepted account-administration exemptions; the effective
  event color is exposed through a versioned event-read browser/MCP contract.
- Disconnect remains the only destructive action. Selection failure rolls back
  only the checkbox. Preference failure keeps the last confirmed label/color in
  the page and preserves the unsaved draft in the open editor.

### Verification plan

- Cover provider identity, healthy/stale/reconnect account rows, account
  selection, overflow actions, empty/error/read-only/provider-off states, and
  callback/disconnect focus recovery at desktop and 375 px.
- Cover immediate checkbox success/rollback beside an open preference editor,
  rename/color save and failure, Restore provider defaults, rediscovery that
  preserves preferences, and exact owner/account/calendar predicates.
- Give the shared picker Storybook variants for preset, custom, disabled,
  keyboard, narrow, dark, high-contrast-friendly, and reduced-motion states;
  test synchronized HSV, hue, hex, and RGB input plus focus-visible swatches.
- Verify provider labels remain safe, effective renamed provenance and color
  are returned through the versioned event projection, and old event contracts
  remain structurally unchanged.
- Re-run Settings navigation, Add/Reconnect/Retry/Disconnect, account deletion,
  Planner calendar projections, format, architecture, MCP, database migration
  chain, lint, typecheck, unit, Storybook interaction/accessibility, app build,
  and focused desktop/mobile end-to-end gates.

## Google watch compatibility and diagnostics addendum

Reviewed: 2026-08-12

### User outcome, frequency, and existing journey

Connected calendar changes should reach Planner promptly when Google push
delivery is available, while the existing fifteen-minute authoritative
reconciliation remains the correctness fallback. This affects background sync
after initial connection and every selected calendar; it adds no destination,
control, prompt, consent scope, or standard-flow step.

The accepted journey remains Settings -> Integrations -> Connect -> Google
consent -> connected primary calendar. Healthy watch creation is invisible.
Watch setup failure must not mark otherwise healthy event data stale, block
tasks, move focus, or ask the user to configure infrastructure they do not
control. The regression surface is initial and incremental sync, channel
creation and renewal, notification validation, provider fallback, cron health,
and privacy-safe production diagnosis.

### Current evidence and selected correction

Google's current
[push-notification guide](https://developers.google.com/workspace/calendar/api/guides/push)
defines `resourceUri` as the version-specific canonical URI returned for the
watched resource and requires notifications to be treated as content-free
change hints. Google's current
[system-parameter reference](https://cloud.google.com/apis/docs/system-parameters)
defines `alt=json` as the ordinary JSON response format across Google REST
APIs. A successful watch response may therefore preserve the exact Calendar
Events resource while adding that bounded parameter.

Three options were considered:

1. Accept any query string on the returned resource URI. Rejected because API
   keys, callbacks, field masks, or unknown parameters would weaken the
   substitution boundary.
2. Remove resource-URI validation. Rejected because channel ID, token,
   resource ID, and the exact watched resource remain necessary defenses for
   an unsigned webhook.
3. Continue validating HTTPS origin, exact Calendar Events path, exact decoded
   calendar identity, credentials, fragment, and every query entry, while
   accepting only one `alt=json` parameter. Selected because it matches the
   provider response without broadening authority.

### State, accessibility, privacy, and recovery contract

- Successful setup and renewal remain visually quiet on desktop, mobile, and
  at 200% zoom. Pointer, touch, keyboard, focus, screen-reader, reduced-motion,
  loading, empty, read-only, rollback, and destructive behavior do not change.
- A setup failure leaves the completed authoritative sync successful and is
  retried after the next normal reconciliation. It contributes a bounded
  `watch_setup_failures` cron-health reason without changing account health.
- Diagnostics record only an allowlisted stage (`lookup`, `provider_create`,
  or `persist`) and failure class. They never record an owner, connection,
  account, calendar, channel, resource, event, URL, token, credential, provider
  body, or raw error message.
- The notification remains a hint. Uredan validates the persisted channel and
  then schedules the existing authoritative fetch; polling remains available
  if creation, renewal, or delivery fails.

### Whole-journey verification plan

- Contract-test raw and percent-encoded calendar paths plus the documented
  `alt=json` variant; reject duplicates, other values, unknown parameters,
  credentials, fragments, origins, paths, and calendar substitutions.
- Prove watch creation and persistence after a successful initial sync, and
  prove provider or persistence failure does not fail that sync.
- Assert the structured failure event and aggregate cron health contain only
  the bounded stage/class and counts, return an alertable unhealthy snapshot,
  and exclude fixture secrets and identifiers.
- Re-run provider, lifecycle, notification-route, cron, application/MCP,
  architecture, formatting, lint, type, and relevant build gates. After the
  protected release, verify a selected production calendar has an active watch
  row, two consecutive cron snapshots recover to healthy, and a privacy-safe
  test change becomes visible without waiting for the polling interval.

## Compact Planner event actions addendum

Reviewed: 2026-08-11

### User outcome, frequency, and existing journey

People scanning the ordinary Planner should read calendar events as quiet
context beside their tasks. The event title, time, source, and Busy or Free
state are the primary content; **Dismiss** and **Create task** remain available
without dominating every event card. This affects every selected event shown in
the daily planning journey.

The journey remains event card -> Dismiss or Create task. The standard-flow
step delta is zero: action placement, keyboard order, focus recovery, Undo,
pending behavior, rollback, and the resulting task data do not change. The
regression surface is the compact Planner column, narrow mobile layout,
keyboard and touch access, stale/read-only events, and the existing Google
source link.

### Current pattern evidence and options

The production Planner was inspected at desktop width on 2026-08-11. Its text
action buttons occupied most of the card's final row and gave the secondary
actions more visual weight than the event itself. Existing Planner task cards
already use the accepted correction: quiet `ghost` icon actions with 32 px
desktop geometry, at least 44 px effective mobile touch targets, complete
accessible names, and matching hover titles. This is an exact Uredan pattern,
so another competitor workflow comparison would not change the decision.

Three integrations were considered:

1. Keep text labels and reduce padding. Rejected because two labels still
   consume most of a narrow event card and may wrap under longer translations.
2. Move the actions into an overflow menu. Rejected because it hides the two
   explicit ADR actions and adds a step to routine use.
3. Keep both actions in the same row and order, but render them as quiet
   icon-only controls using the task-card size tier. Selected because it fixes
   hierarchy without relocating, hiding, or changing either action.

### Recommended integration and state contract

Keep Dismiss before Create task in the existing trailing action row. Use the
Lucide X and Plus icons on borderless `ghost` controls, muted until hover or
focus. Preserve full action-and-event accessible names and matching hover
titles. A pending action disables both controls and uses the existing
reduced-motion-safe progress glyph. Desktop controls are 32 px; mobile and
coarse-pointer controls retain at least 44 px targets.

Pointer, touch, keyboard, focus, loading, disabled, stale, read-only, success,
Undo, error, and rollback behavior remain unchanged. Empty Planner days and
events without a valid external link gain no new state. This correction changes
no task, calendar, ownership, entitlement, persistence, route, browser, or MCP
contract and adds no destructive behavior.

### Verification plan

- Render the shared card at the Planner column width and at 375 px; confirm the
  icon actions remain quiet, do not wrap, and retain mobile touch targets.
- Tab from the validated source link through Dismiss and Create task; assert
  complete accessible names, hover titles, focus visibility, disabled/stale
  state, and reduced-motion-safe pending feedback.
- Re-run the shared component story interactions and accessibility checks,
  focused UI tests, formatting, architecture, MCP, lint, typecheck, and the
  relevant Storybook and app builds.

## User outcome and frequency

A signed-in user can connect the Google accounts they use for planning, such as
personal and work, keep only the calendars they want visible from each, and see
all existing commitments beside Uredan task blocks in one day view. The
ordinary list Planner shows the same selected events as distinct cards with
explicit Dismiss and Create task actions. Success means the user can answer
“what is already on my day?” without automatically copying an event into a
task, granting write access, switching the whole product between accounts, or
configuring synchronization rules.

Connection and calendar selection are occasional Settings actions. Reading
events in Planner, Plan, or the desktop Timeline inspector may happen every
planning day. Google Calendar is the first and only initial provider
implementation. Later providers must satisfy the same provider-neutral contract
rather than creating parallel Settings or planning flows.

The public-v1 provider set is Google only. The next provider decision must
resolve an approved iCloud path for Apple users; Microsoft 365/Outlook follows
that feasibility decision. Generic CalDAV and private ICS remain separate later
provider/security decisions.

Every provider integration supports zero or more independently authorized
accounts for one Uredan owner unless a later accepted provider decision records
a necessary exception. Google v1 supports simultaneous personal, work, and
other Google accounts, with multiple explicitly selected calendars per account.
Credentials, permissions, state, recovery, and disconnect remain independent;
enabled events compose into one Planner, Plan, and Timeline projection without
a global account switcher.

The initial release is deliberately read-only:

- Uredan does not edit, delete, accept, decline, or create Google events;
- events become independent Uredan tasks only after the owner's explicit Create
  task action and do not otherwise expose task controls;
- Uredan tasks are not published to Google Calendar;
- Busy event intervals constrain only derived automatic task placement, while
  Free events and user-fixed task starts do not; and
- no global or feature-level two-way switch is shown for capabilities that do
  not exist.

Outbound publication is a later, independently enabled capability. If
accepted, it uses a dedicated Uredan-owned calendar and requests additional
Google permission only when the user enables it.

## Existing journey and regression surface

### Baseline Uredan journey (2026-08-09)

The local mock product and current code were inspected on 2026-08-09 at
1280 × 800 and 375 × 812. Settings and desktop Plan were exercised with
keyboard-addressable controls. No live Google account, OAuth consent screen,
or paid competitor account was used.

Settings uses the shared authenticated shell and one canonical route per page.
Its current pages are Profile, Planning, Appearance, Notifications,
Subscription, optional AI access, and Account. Desktop uses a persistent
Settings sidebar; narrow layouts use a labelled selector. There is no current
Integrations page.

Planner entry to Settings is **account menu -> Settings**. Tasks has a direct
account-settings control. A named Settings page adds one selection only when a
direct link was not used. Route changes preserve the shared product navigation
and support native Back and Forward.

The list Planner is the default execution surface. A planned day has one
contextual **Plan** action; desktop may also show the optional Timeline
inspector. Plan opens the same day's canonical task list beside a 24-hour scale,
and **Done** returns to the exact Plan trigger. The existing timeline contains
only Uredan task blocks and due-time markers.

### Before and after step count

The normal planning journey gains **zero steps**. Events appear in the ordinary
Planner and when the user already opens Plan or the optional Timeline
inspector.

The initial setup path is:

1. Open **Settings -> Integrations**.
2. Choose **Connect Google Calendar** after reading the one-sentence outcome
   and read-only permission explanation.
3. Complete Google's provider-owned consent.
4. Return connected with the primary calendar enabled.

No Uredan configuration step follows consent when a usable primary calendar is
available. **Choose calendars** is optional post-connect configuration. If
Google returns no usable primary calendar, calendar choice becomes one required
Uredan step with a clear empty or permission state.

Adding a later account requires one Uredan action, **Add another account**, plus
Google's account selection and consent. That account also returns with only its
usable primary calendar enabled. Uredan uses the verified Google email as the
default label, so it does not require an account-name form.

### Adjacent regression surface

- Settings route loading, desktop sidebar, narrow selector, Back/Forward,
  shared navigation, Quick Add, read-only state, and Account deletion;
- Planner list entry, Plan/Done focus return, desktop inspector, mobile Plan,
  task drag, resize, due-time markers, overlaps, zoom, and reduced motion;
- offline task durability, replica partitioning, sign-out fencing, entitlement,
  and provider-independent task mutations;
- Google sign-in through Neon Auth, which must remain a separate grant and
  Google Cloud project from Calendar access;
- MCP consent and scope behavior; and
- private event data, logs, local storage, disconnect, and account deletion.

## Current pattern evidence

The comparison uses current first-party product documentation. Exact live
post-consent defaults were not inferred when documentation did not state them.

| Product                                                                                 | Relevant pattern                                                                                                                                                                                        | Decision for Uredan                                                                                                                                                |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Sunsama](https://help.sunsama.com/docs/integrations/calendar/)                         | Accounts and calendars are managed in Integrations. Enabled calendars may be hidden temporarily. Events and tasks remain distinct, while optional timeboxing can write events upstream.                 | Keep Settings ownership and distinct objects, but omit separate Enabled, Visible, and Busy layers in read-only v1. Do not inherit outbound writes from connection. |
| [Notion Calendar](https://www.notion.com/en-gb/help/manage-your-calendars-and-events)   | Multiple calendar accounts can be connected and their calendars managed together.                                                                                                                       | Support repeated account sections under one provider and compose enabled calendars into one view; do not add a Uredan-wide active-account switcher.                |
| [Structured](https://help.structured.app/en/articles/329730)                            | Imported calendars are one-way, but events appear as task-like items that can be checked off and locally decorated.                                                                                     | Reject checkable event cards because they imply task lifecycle on data Uredan cannot change.                                                                       |
| [Morgen](https://www.morgen.so/guides/connect-your-work-and-personal-calendars)         | Work and personal accounts can coexist; a full calendar client also separates active calendars, view-specific calendar sets, and busy calendars. Events and scheduled tasks are different object types. | Preserve simultaneous accounts and the object distinction, but avoid a three-layer visibility model and full calendar-client scope.                                |
| [Todoist](https://www.todoist.com/help/articles/use-the-calendar-integration-rCqwLCt3G) | External events remain read-only and visually separate from tasks. Calendar visibility is independent from optional task-to-calendar syncing.                                                           | Closest product model. Uredan improves the initial permission and setup by enabling only the primary calendar and requesting no write access.                      |
| [Things](https://culturedcode.com/things/support/articles/2803583/)                     | Users explicitly choose Apple calendars; events remain read-only above to-dos and are not synchronized through Things Cloud.                                                                            | Use the same strict task/event boundary, while supporting server sync and cross-device selected calendars because Uredan is a web product.                         |
| [Linear Google Calendar](https://linear.app/integrations/google-calendar)               | The connection promises one narrow result instead of presenting a generic automation surface.                                                                                                           | Lead with “Show events beside your tasks,” not protocol terminology.                                                                                               |
| [Linear GitHub](https://linear.app/docs/github-integration)                             | Connection, importing, automation, and one-way or two-way issue sync are separate decisions.                                                                                                            | A provider connection never grants or enables every possible feature. Future Calendar publication remains a separate capability and permission.                    |

Sunsama's [tasks versus events](https://help.sunsama.com/docs/getting-started/basics/tasks-vs-events-basics/)
and [meeting import](https://help.sunsama.com/docs/usage-guides/importing-meetings/)
documentation reinforce that a meeting becomes a task only through an explicit
action. Morgen's [calendar sets](https://www.morgen.so/guides/how-to-use-calendar-sets-in-morgen)
and [busy calendars](https://www.morgen.so/guides/set-up-your-busy-calendars)
show why visibility and scheduling availability must not be conflated.
Things' [calendar-event documentation](https://culturedcode.com/things/support/articles/4001304/)
demonstrates a simpler read-only presentation.

## Google platform evidence

- Google's [Calendar authorization guide](https://developers.google.com/workspace/calendar/api/auth)
  documents separate read-only calendar-list and event scopes. Uredan requests
  `calendar.calendarlist.readonly` and `calendar.events.readonly`, requires
  both, and never reuses the Neon Auth sign-in grant. It adds only `openid` and
  `email` from Google's
  [OpenID identity scopes](https://developers.google.com/identity/openid-connect/openid-connect#scope-param)
  to distinguish simultaneous accounts without a naming form; it requests no
  profile or Calendar write scope.
- Google's [OpenID reference](https://developers.google.com/identity/openid-connect/reference)
  defines `sub` as a stable, unique, never-reused account identifier and warns
  that email may change. Uredan therefore keys a provider subject by validated
  issuer plus `sub`, uses verified email only as display metadata, validates
  signature, issuer, audience, expiry, and nonce, and never accepts the Calendar
  ID token as Uredan authentication.
- Google's [OAuth web-server flow](https://developers.google.com/identity/protocols/oauth2/web-server)
  requires an exact redirect, non-guessable state, explicit offline access for
  refresh behavior, secure server exchange, and revocation handling. Google's
  [OAuth best practices](https://developers.google.com/identity/protocols/oauth2/resources/best-practices)
  support incremental authorization and encrypted token storage. The web flow
  supports `prompt=select_account`, which **Add another account** uses so a
  remembered personal login does not silently replace a work-account attempt.
- Calendar token revocation affects the authorization grant for the Google
  Cloud project. Calendar access therefore uses a project isolated from
  Uredan's Google sign-in project so Calendar disconnect cannot unexpectedly
  revoke sign-in access.
- The [CalendarList resource](https://developers.google.com/workspace/calendar/api/v3/reference/calendarList)
  exposes primary, selected, hidden, access role, and timezone metadata. Uredan
  safely defaults to the primary calendar only; Google's `selected` calendars
  may be suggestions but are not silently enabled.
- The [Event resource](https://developers.google.com/workspace/calendar/api/v3/reference/events)
  gives expanded recurring instances distinct IDs, preserves series and
  original-start metadata, uses date-only values for all-day events, and makes
  event end exclusive. Timed events always retain RFC 3339 instants and offsets;
  an event timezone is optional for a single event, so the source calendar
  timezone supplies fallback metadata.
- [Incremental synchronization](https://developers.google.com/workspace/calendar/api/guides/sync)
  uses one final sync token per calendar and requires a full reset after
  `410 Gone`. A moving `timeMin`/`timeMax` window must not be combined with a
  sync token in an undefined parameter contract.
- [Push notifications](https://developers.google.com/workspace/calendar/api/guides/push)
  are unsigned, content-free change hints. Uredan must treat them as untrusted,
  validate its high-entropy channel ID/token and expected resource metadata,
  then fetch authoritative state. Channels expire, require explicit renewal,
  can overlap, and do not replace periodic reconciliation.
- Google's [error guidance](https://developers.google.com/workspace/calendar/api/guides/errors)
  distinguishes revoked credentials, administrator policy, removed resources,
  expired sync state, quotas, and retryable provider failures.

Development OAuth projects in Testing status may issue refresh tokens with a
short lifetime. Production rollout therefore requires verified consent-screen
configuration, privacy/support links, isolated production credentials, and
real Workspace and consumer-account smoke evidence.

### Production disclosure revalidation

The public privacy notice and in-product connection disclosure were revalidated
on 2026-08-10 against Google's current
[API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy)
and
[Workspace API user data policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy).
The policies require a clear in-product explanation of the data requested and
its use immediately before consent, a comprehensive public privacy policy, user
controls for deletion, and an affirmative Limited Use commitment.

The release correction adds no destination, modal, checkbox, or recurring step.
The existing **Connect Google Calendar** and **Add another account** actions stay
in place. Immediately before each action, Settings names calendar-list and event
read access, the bounded display fields used by Uredan, the read-only outcome,
the prohibited advertising and general-model-training uses, the disconnect
control, and a public privacy link. The public notice separately documents the
complete stored projection, excluded fields, service-provider role, 30-day
unconfirmed-projection retention boundary, device cache, disconnect and Google
Account controls, encryption, and Limited Use statement.

A provider-owned consent screen remains the only external interruption. The
disclosure wraps in the existing account surface at 375 px and 200% zoom,
introduces no new focus stop except the ordinary privacy link, and precedes its
associated action in DOM order. Loading, unavailable, read-only, callback,
rollback, and Disconnect behavior do not change. Verification renders the
Settings empty and connected states, checks disclosure/action order and the
public legal copy, and reruns the existing keyboard, mobile, and accessibility
journeys.

### Production OAuth verification rollout

#### User outcome and frequency

The final production rollout makes the existing Google Calendar connection
available to every signed-in Uredan owner without adding a destination, setup
field, or planning step. Connection remains occasional Settings
administration; Planner, Plan, and Timeline retain their existing daily event
display. Success means a public Google account can complete the same read-only
consent flow without an unverified-app warning or test-user restriction.

#### Existing journey and regression surface

The calendar-platform stage already exposes Integrations while the independent
Google provider switch leaves Connect unavailable and keeps cleanup reachable.
The global transition changes only that existing action from unavailable to
available. The normal planning step delta remains zero; first connection keeps
the accepted Settings -> Connect -> Google consent -> connected account flow.
The regression surface is provider-off cleanup, non-cohort isolation during
verification, callback ownership, Add another account, calendar selection,
minute reconciliation, content-free health, and the provider kill switch.

#### Current pattern evidence

Google's production verification guidance was revalidated on 2026-08-10. A
published External app using `calendar.events.readonly` requires
sensitive-scope review, including an end-to-end video that shows the complete
English consent screen and the feature using the requested data. Google
explicitly directs a live application to record that evidence in staging or
behind a hidden test route instead of deploying unverified scopes to production
traffic. This is an exact extension of ADR 0027's accepted
consent-verification gate, so another competitor comparison would not change
the interaction decision.

#### Options and rejected alternatives

1. Enable the provider globally before Google approves the sensitive scope.
   Rejected because every user would encounter an unverified warning, the
   project-wide 100-user cap, and a flow Google explicitly says not to deploy.
2. Reuse the Neon Auth Google client or copy production Calendar credentials to
   Preview. Rejected because sign-in and Calendar grants have separate
   revocation boundaries, while Preview must not receive production secrets.
3. Enable the existing provider only for an exact server-side owner cohort,
   record and submit the production flow, then remove the cohort variable after
   Google approves the scope. Selected because it changes no user journey,
   keeps non-cohort owners in the existing provider-unavailable state, and lets
   the normal provider flag remain the immediate rollback.

#### Recommended integration and before/after steps

`UREDAN_GOOGLE_CALENDAR_ROLLOUT_OWNER_IDS` is an optional, server-only,
comma-separated set of authenticated owner UUIDs. When present, provider
workers remain active but connection, callback completion, calendar selection,
and manual retry are available only to those owners. Existing accounts stay
visible and Disconnect remains available outside the cohort. Use the smallest
verification cohort, submit Google's required evidence, and keep the public
Connect action unavailable until approval. Global release removes the cohort
variable and creates a new protected deployment; it does not change either
provider flag or any browser contract.

#### State, responsive, accessibility, and data contract

Allowed owners receive the already-reviewed available, connecting, callback,
connected, selection, recovery, and disconnect states. Other owners retain the
same unavailable copy, disabled Connect action, focus order, 44 px target, and
375 px/200% zoom behavior as the provider kill-switch stage. The allowlist is
server-only, validates bounded UUIDs, never enters the browser response or
logs, grants no owner authority, and does not affect webhook or cron identity.
Loading, read-only, rollback, destructive cleanup, offline retention, event
projection, MCP, and reduced-motion behavior are unchanged.

#### Verification plan

- Prove the exact owner can begin and complete OAuth while a second owner sees
  provider unavailable and cannot authorize, select, or retry.
- Record the English Google consent screen and the resulting selected primary
  calendar/event projection using privacy-safe test data; submit the video and
  scope justification to Google.
- Verify Connect, Add another account, primary-only default, read-only Timeline,
  personal plus Workspace accounts, and two consecutive healthy content-free
  cron snapshots in production.
- Remove the owner cohort only after Google reports the sensitive scope
  approved, merge through the protected release, and repeat authenticated
  desktop, 375 px, keyboard, callback, cleanup, health, and rollback smoke.

#### Production callback compatibility correction

Google's OpenID Connect reference was revalidated on 2026-08-10 after the
first production consent return. Google now always includes the RFC 9207
authorization-response issuer parameter, `iss=https://accounts.google.com`.
The original callback boundary rejected that documented parameter before it
could consume the owner-and-session-bound OAuth transaction, so the user
returned to the existing inline connection error even after approving the
correct read-only scopes.

The least-disruptive correction accepts exactly one `iss` value and requires
that exact Google issuer. Unknown, missing, duplicate, or substituted issuer
parameters still fail closed before token exchange. State, owner, session,
PKCE, nonce, granted-scope, ID-token, and provider-subject validation remain
unchanged. The standard flow remains Settings -> Connect -> Google consent ->
connected account, with zero added steps, controls, focus transitions, or
responsive changes. Cancellation, callback failure, read-only, unavailable,
rollback, and recovery states retain their accepted behavior.

Verification covers the documented issuer response, missing/duplicate/wrong
issuer rejection, ambiguous state rejection, and unknown-parameter rejection;
then repeats the real production consent return and confirms the primary
calendar's initial sync without logging or inspecting event content.

## Options and rejected alternatives

### 1. Full two-way calendar client

Rejected. Editing meetings, invitations, guests, and arbitrary provider events
adds broad scopes, destructive ambiguity, conflict handling, and calendar-client
expectations that do not serve Uredan's day-planning core.

### 2. Convert every event into a task

Rejected. It duplicates external commitments, pollutes completion history,
creates title-based identity mistakes, and makes provider lifecycle look like
Uredan task lifecycle.

### 3. Use calendar availability to move Uredan tasks automatically

Rejected. ADR 0022 keeps flexible task placement deterministic from Uredan list
order and deliberate starts. Calendar events may show overlap but do not own or
optimize task placement.

### 4. Ask for every calendar during setup

Rejected. It adds a configuration decision for most users and can silently
enable birthdays, holidays, shared calendars, or sensitive secondary
calendars. Primary-only is the safe zero-configuration default.

### 5. Keep events only in memory

Rejected. A temporary network or provider failure would make known commitments
disappear while planning. Store only a bounded, privacy-minimal last-confirmed
projection and mark it stale when current provider state cannot be confirmed.

### 6. Generic CalDAV

Deferred. [CalDAV](https://www.rfc-editor.org/rfc/rfc4791) provides a general
calendar-access protocol, but server discovery, authentication, capability
variation, write surface, and credential handling would expand the first
provider beyond the tested Google contract. It must enter through a later
provider-specific security and conformance decision, not a generic URL form.

### 7. Private ICS feed

Deferred. [iCalendar](https://www.rfc-editor.org/rfc/rfc5545) is a portable data
format, not the complete authenticated, incremental lifecycle Uredan needs. A
private bearer URL would itself be a server-only encrypted secret and polling,
revocation, recurrence, deletion, size, redirect, and SSRF behavior would need
a separate provider contract. It is not a shortcut around that review.

### 8. Read-only Google event overlay with optional calendar selection

Selected. It provides the requested planning outcome, needs no provider write
scope, uses existing Settings and Timeline surfaces, preserves task semantics,
and can be extended through separately accepted capabilities.

### 9. Limit each provider to one active account

Rejected. Work and personal identities are a routine planning input. Requiring
disconnect and reauthorization to change accounts is destructive setup churn,
hides part of the day, and creates pressure for an active-account mode in the
planning journey.

### 10. Merge similar events or tasks across sources

Rejected. Similar titles and times are not identity. Uredan deduplicates only an
exact provider calendar/event instance observed through more than one connected
account. It never fuzzy-merges separate events and never merges an external
event with a Uredan task.

## Recommended integration and before/after steps

### Settings

Add canonical `/settings/integrations` after Notifications and before
Subscription. Do not add Integrations to primary navigation, mobile bottom
navigation, onboarding, or Planner chrome.

Before a real connection can exist, the calendar-platform flag hides the route
from both Settings selectors and direct visits redirect to Profile. Once a
connection may exist, that flag cannot hide the route until cleanup is
complete. The independent Google provider kill switch keeps Integrations
reachable, disables new connection and refresh work, marks retained events
stale, and always leaves Disconnect available for an existing connection.

The initial page contains one **Calendars** group and one **Google Calendar**
provider surface:

- title: **Google Calendar**;
- outcome: **Show events beside your tasks. Uredan cannot change Google
  Calendar.**;
- primary action: **Connect Google Calendar**;
- concise permission summary before external handoff; and
- a link to privacy details without requiring a disclosure step.

After connection, keep one Google Calendar provider heading and render a
repeated account section for every independently authorized Google account. Do
not repeat a large provider card or add a global account switcher. Each section
uses the verified email as its heading, then shows the primary-calendar label,
enabled-calendar count, last-confirmed update, **Choose calendars**, **Try sync
again** only when recovery is useful, **Reconnect** when required, and
**Disconnect account**. **Add another account** follows the sections. Healthy
sync remains quiet. Account names and avatars are not requested, and a nickname
form is not required in v1.

Calendar selection expands inline on the dedicated page; it is not a modal and
has no Save step. The primary calendar starts enabled. Other calendars are off
until the user enables them. Each checkbox commits immediately to the server;
only that row becomes pending. Success announces the new state. Failure rolls
the checkbox back to its last confirmed value, keeps focus on it, and associates
one inline error. Disabling a calendar removes its projection only after the
server confirms the change. Calendars without event-read access remain visible
but disabled with **Busy-only access is not supported yet**. When the exact
calendar is also selected through another account, its row explains **Also
enabled via _account_**; disabling one source may leave the deduplicated event
visible through the other source.

Selection is bounded to 100 enabled calendars across at most 25 connected
accounts. The 101st checkbox rolls back with **You can enable up to 100
calendars.** This explicit capacity bound preserves predictable minute-level
bounded reconciliation without introducing a recurring setup step or silently
disabling another calendar. Fifteen-minute freshness is monitored against
provisioned rollout capacity rather than promised under arbitrary global load.

Connect and **Add another account** open Google's full browser authorization
flow; Add explicitly invokes Google's account chooser. Cancellation, partial
consent, callback replay, and provider failure leave every confirmed account
intact. After a successful redirect, focus the new account heading and announce
its connected result. If that subject is already connected, create no duplicate,
focus the existing account heading, and announce **Already connected**. A failed
grant returns focus to its initiating Connect/Add action when enabled, otherwise
the provider heading, associates and announces one inline recovery message, and
starts no sync. Reconnect is bound to its existing issuer and subject; selecting
another Google account never replaces it and returns a wrong-account recovery
message to that account section.

Google revocation applies to the project grant, so every local connection purge
first quarantines the provider-subject HMAC for ten minutes. Connect or
Reconnect for that subject fails generically during the quarantine and says to
try again in a few minutes; it never identifies another Uredan owner or adds a
setup choice. This brief delay is preferred to letting a late revocation from
the removed connection invalidate a newly stored grant.

Disconnect uses one confirmation because it interrupts an external
integration. The confirmation names the exact email and says Uredan will remove
only that account's grant, calendar selection, and otherwise-unreferenced cached
events while leaving Google Calendar events and other connected accounts
unchanged. An exact shared event may remain through another selected account.
Cancel returns focus to that section's **Disconnect account**. Confirmation
stops only that connection's channels and attempts remote revocation first,
then always severs local use and purges its local secrets and observations when
the local commit can succeed. Provider unavailability cannot trap the
connection or block account deletion; an unconfirmed remote outcome is
announced after local success with a Google Account manual-revocation link.
Success focuses the next account heading, previous account heading, **Add
another account**, or **Connect Google Calendar**, in that order as applicable;
if none is enabled it focuses the provider heading. If final cleanup turns off
the platform route, replace it with Profile and focus the Profile heading. A
local commit failure changes nothing, keeps the dialog open, and focuses
**Retry**.

### Planner, Plan, and Timeline

External events appear in the ordinary Planner, Plan, and the optional desktop
Timeline inspector. They never appear in Braindump, Tasks, search, task
reminders, completion history, or task counts.

- The ordinary Planner uses one compact task-like card with scheduled time or
  **All day**, source, and **Busy** or **Free** state. It exposes only a
  validated provider link plus explicit Dismiss and Create task actions. It has
  no task checkbox or property controls.

- Timed events occupy the 24-hour scale. One provider-neutral interval
  calculation assigns combined task/event lanes after existing task start
  placement is complete, so events change no task time or order and never
  geometrically cover a task or intercept its move/resize targets.
- All-day and multi-day events use one bounded strip above the scale so they do
  not compress hourly planning.
- Event blocks use a neutral, structurally distinct surface with visible
  **Google Calendar** or calendar-name provenance. When account context is
  needed to disambiguate identical calendar names, show
  **Calendar · account@example.com**. An exact event available through multiple
  connected accounts renders once and may expose **Available via 2 accounts**
  in details and accessible metadata. Event blocks have no checkmark, drag,
  resize, due, priority, List, label, completion, selection, context-menu, or
  task-details behavior.
- In Plan and Timeline, the event wrapper is a non-focusable semantic group
  whose only focusable action is a labelled **Open in Google Calendar** link
  after URL validation. The ordinary Planner card additionally exposes its
  labelled Dismiss and Create task controls. No event enters task selection or
  pointer-drag handling.
- Events and Uredan tasks may overlap in time, but combined lanes, explicit
  z-order, and disjoint pointer targets prevent visual or hit-test overlap. The
  UI describes the time conflict but does not move either object.

An event-only day renders its events without the existing centered **Add a
task...** empty message covering the scale; normal task creation remains
available in the surrounding Plan UI. A day with neither tasks nor events keeps
the current task-empty behavior.

The shared `@uredan/ui` `DayTimeline` receives the provider-neutral event
projection and owns combined lanes, all-day layout, semantic groups, z-order,
hit testing, and stories. The app composes the Settings surface from existing
`Checkbox`, `Dialog`, `InlineError`, `Sidebar`, and `Select` primitives instead
of creating provider-local controls.

Initial display policy is fixed rather than another setup form:

- show non-cancelled events from enabled calendars;
- exclude working-location records and events declined by the current user;
- show focus-time and out-of-office records as commitments;
- show all-day and multi-day records in the all-day strip;
- render a private or redacted event as **Busy**;
- transiently inspect only the attendee `self` marker and response status
  required for the decline decision, then discard them;
- never persist or render attendee identity, descriptions, organizer addresses,
  conference data, attachments, or locations in v1; and
- retain cancellation tombstones long enough to remove or suppress the exact
  projected instance.

## State, responsive, accessibility, and data contract

### Connection and event states

- **Available:** outcome, read-only permission explanation, Connect.
- **Connecting/adding:** only the initiating action communicates pending
  handoff; existing account sections and Settings navigation remain usable.
- **Connected:** verified-email label, primary-calendar label, and calendar
  count are confirmed per account; healthy state has no persistent success
  badge or activity spinner.
- **Syncing:** keep last-confirmed events visible; do not disable task work.
- **Stale/offline:** retain bounded last-confirmed events with one quiet
  timestamped explanation. Never infer deletion from absence during failure.
- **Needs attention:** scope revoked permission, removed calendar,
  administrator restriction, expired credentials, or exhausted retry to the
  affected account/calendar in plain language and offer the smallest recovery
  action. After five consecutive transient failures, show **Try sync again**
  only while the provider is available and the planner is writable; the server
  also probes automatically after one hour. The action stays inline, announces
  its pending/result state, retains focus, and is absent when no calendar is
  enabled. A failed work account does not mark a healthy personal account stale.
- **Disabled/read-only entitlement:** pause refresh and channel renewal, mark
  last-confirmed events stale, disable Connect, Reconnect, and calendar
  selection, preserve Disconnect, and remove the Timeline projection after 30
  days without a confirmed sync. Restored write access performs a fresh full
  cohort before clearing stale state. Disabled alpha billing continues refresh.
- **Provider kill switch:** keep Integrations reachable, suspend Connect and
  refresh, explain provider unavailability, and preserve Disconnect.
- **Disconnected:** after the revocation attempt, purge secrets, cursors,
  channels, selected-calendar state, server projections, and device projections
  in the local transaction even when Google cannot confirm remote revocation.
  A content-free ten-minute subject quarantine prevents an immediate new grant
  from racing that uncertain revocation.

Loading external events never replaces or blocks task data. An enabled calendar
with no events shows one quiet sentence only when the day has no other calendar
events; it does not add an illustration or make the Planner look incomplete. A
partial calendar failure preserves healthy calendars and identifies the
affected account and calendar in Settings. Cancelling or failing a new account
attempt never changes existing accounts.

### Identity and time

Provider-account identity is validated issuer plus immutable subject, stored as
an environment-keyed opaque lookup and owned by one Uredan account. Email is
verified display metadata, never an identity key. A duplicate callback for the
same owner/provider subject is idempotent and creates no second account section.
Identity-key rotation retains active and historical keys together: OAuth
session and provider-subject candidates are matched by exact key version, and a
confirmed account lazily migrates its opaque hash to the active key under the
same cross-owner lock. Because Uredan deliberately stores no raw subject, an
inactive account cannot be rehashed offline. Its historical identity key is
retained until that account reconnects or disconnects; unexpired OAuth bindings
and late-revocation quarantines also block retirement. Credential ciphertext is
different and is deterministically re-encrypted in bounded owner-scoped batches.

Canonical external-resource identity is owner, provider kind/resource
namespace, external calendar ID, Google event ID, and recurrence-instance
metadata. It is independent from the connection that observed it. Title and
`iCalUID` are never identity. Store recurring-series ID and original start
metadata so moved or cancelled exceptions target the exact instance. The exact
shared event may have multiple connection-scoped observations but renders once;
separate events with similar content never merge.

Tokens, scopes, selection, cursors, query fingerprints, cohorts, locks, retries,
notification channels, health, and cleanup remain scoped to the
connection-calendar pair. A canonical event chooses one complete, fresh,
authorized observation deterministically and never combines fields from two
accounts. When one observation disappears, another may keep the event visible;
if only a less-permissive observation remains, the projection redacts
immediately.

All-day values remain date-only and use Google's exclusive end date. Timed
events preserve their RFC 3339 instant and offset and the event IANA timezone
when supplied; otherwise the source calendar timezone is fallback metadata.
They render in Uredan's saved IANA timezone. DST gaps, repeated times,
cross-midnight events, and multi-day events never change Uredan's date-only task
fields.

### Privacy and authority

Persist only the fields required for identity, display, source navigation,
sync, and recovery: opaque provider subject, verified email label,
connection-calendar access/selection and safe label; canonical event identity;
connection-scoped observation; summary or redacted Busy state, start/end,
all-day state, timezone, status, transparency/event type where needed,
recurrence identity, revision/etag, updated time, and validated Google link. Do
not persist raw API payloads or profile data.

Provider summaries, calendar labels, status fields, and links are untrusted
boundary input. Normalize and length-limit text and never render provider HTML.
Only an HTTPS URL matching the accepted Google Calendar host/path policy may
produce the external action; omit invalid links.

Refresh tokens are server-only encrypted secrets with key versioning. OAuth
codes, ID tokens, tokens, secrets, raw event payloads, titles, emails, calendar
names, Google identifiers, URLs, and error bodies never enter logs or analytics.
Calendar OIDC identity is never accepted as Uredan authentication. Operational
events contain only opaque connection handles, provider kind, bounded state,
outcome, duration, and sanitized reason.

Last-confirmed event projections may be cached only in the existing
owner-and-session-bound browser replica. The server keeps only instances that
intersect 30 days before saved Today through 365 days after it; recurrence
expands only in that window. Replaced sync cohorts are deleted within 24 hours,
cancellation tombstones within seven days, and a projection unconfirmed for 30
days leaves Timeline. A fresh moving-window or `410` cohort builds beside the
explicitly stale last-confirmed cohort and replaces it atomically. The browser
receives only its requested 28-day Planner range and selected Plan day. It uses
the same activation marker, session fence, cross-account isolation, range
eviction, sign-out, and account-deletion cleanup as task data. Cached events are
read-only and never enter the task mutation outbox.

Calendar event reads, selection changes, and disconnect responses include one
opaque `generation:uuid` projection epoch. The generation is bounded to 19
decimal digits and compared numerically. The browser purges on a newer
generation and rejects equal-generation token conflicts or any older response,
preventing a late pre-removal read from restoring deselected or disconnected
events.

Connection setup, Add, calendar selection, reconnect, and per-account disconnect
are browser account-administration capabilities. Event queries belong to the
provider-neutral application boundary and receive browser and MCP parity. MCP
uses a separate `calendar:read` scope; an existing AI grant does not gain
calendar access implicitly.

### Responsive and accessibility

- At 375 px and 200% zoom, account email, integration copy, primary-calendar
  label, calendar names, state, and actions wrap without horizontal overflow.
  Account sections and actions stack; **Add another account** becomes full width
  rather than shrinking controls below 44 px touch targets.
- Desktop and narrow Settings navigation retain their existing route and focus
  behavior. Provider handoff never adds a wizard or modal.
- Calendar checkboxes retain visible names and text state; color is never the
  only calendar identifier.
- Repeated account sections have semantic headings. Provider marks are not
  repeated as account avatars, and identical calendar names remain
  distinguishable by text account provenance.
- Event groups expose event/calendar name, start/end or all-day state, Busy
  redaction, overlap, stale state, and external-link purpose to assistive
  technology. The group itself is not a tab stop; only its external link is.
  Decorative provider marks are hidden from the accessibility tree.
- The external link retains a 44 × 44 px effective touch target. Short-event
  layout and combined lane collision bounds reserve that target without placing
  it over a task control. Events are excluded from task drag and selection
  order.
- Connectivity and background sync do not move focus. The OAuth return and
  disconnect flows use the explicit focus rules above.
- Reduced motion removes connection-state movement and preserves the existing
  immediate Timeline behavior. No provider activity animation is required.

## Verification plan

### Decision and contract

- Verify ADR 0027 is linked from the product contract and the exclusions it
  narrowly supersedes.
- Verify Google is the only public-v1 provider, iCloud is the next feasibility
  decision, Microsoft 365/Outlook follows it, and CalDAV, ICS, and outbound
  publication remain separately gated.
- Verify every provider adapter models zero or more independent accounts and no
  global account switcher enters the planning journey.
- Verify browser/MCP event-read parity and the browser-only account-management
  exemption are represented before implementation.

### Provider foundation

- Contract-test owner/environment isolation, exact scopes, ID-token validation,
  issuer/subject identity, mutable verified-email label, nonce, account chooser,
  state and redirect binding, duplicate-account idempotency, bound reconnect,
  generic cross-owner rejection, encrypted-secret/key rotation, selected
  calendars, connection-independent resource identity, connection-calendar
  observations, 30-day-past/365-day-future recurrence expansion, cohort
  retention, stale and tombstone expiry, initial/incremental sync, pagination,
  atomic `410` shadow reset, moving-window reset, never combining time bounds
  with `syncToken`, forged/duplicate/out-of-order notification hints, channel
  renewal overlap, backoff, provider kill switch, per-account disconnect,
  revocation, and all-connections account deletion.
- Test simultaneous consumer and Workspace accounts, same-named calendars, the
  same shared calendar selected through both accounts, exact-event
  deduplication and observation failover, a removed calendar, `freeBusyReader`,
  missing event timezone, transient self-declined attendee state, partial
  permission, administrator policy, and short-lived Testing refresh-token
  behavior outside production.

### Settings

- Exercise direct `/settings/integrations`, desktop sidebar, narrow selector,
  platform-off redirect, provider-off cleanup, Back/Forward, Connect, cancel,
  Add another account, account chooser, partial consent, duplicate callback,
  wrong-account reconnect, primary-only default per account, no-primary
  selection, multiple calendars, shared-calendar **Also enabled via** state,
  immediate checkbox commit/rollback, per-account stale state, reconnect,
  disconnect one of several accounts, remote-revocation uncertainty, local
  disconnect failure, read-only entitlement pause/restore, and offline.
- Verify focus return, live announcements, keyboard use, 44 px touch targets,
  375 px, 200% zoom, high contrast, reduced motion, and no horizontal overflow.
- Re-run Profile, Planning, Appearance, Notifications, Subscription, AI access,
  Account, Quick Add, sign-out, and account-deletion journeys.

### Planner, Plan, and Timeline

- Storybook covers the ordinary Planner event card actions plus no events,
  timed, overlapping, private Busy, all-day, multi-day, cross-midnight,
  recurring exception, focus-time, out-of-office, event-only, stale, partial
  failure, offline, read-only, dense, and narrow states.
- Browser tests cover Settings selection through Planner and Timeline display,
  Dismiss/Undo, Create task, Google link validation, personal/work provenance,
  exact shared-event deduplication, observation failover/redaction,
  saved-timezone projection, all-day date ownership, DST gap and repeated time,
  combined task/event lanes, pointer hit testing, short-event 44 px link
  targets, desktop inspector, mobile Plan, 200% zoom, keyboard, touch, screen
  reader names, focus, and reduced motion.
- Re-run Planner task actions, Plan/Done, task drag, task resize, due time,
  completion, Timeline zoom, offline restore, and provider-failure journeys.

### Release

- Keep the feature and Google provider behind independent off-by-default kill
  switches until migrations, non-production real-account smoke, consent-screen
  verification, health/alerting, revocation, and rollback are proven.
- Run format, architecture, MCP registry, database, lint, typecheck, unit,
  Storybook interaction/accessibility, app build, and focused desktop/mobile
  end-to-end gates before release.

## Access limitations

This review used first-party documentation and Uredan's local mock product. It
did not authenticate into live Sunsama, Notion Calendar, Structured, Morgen,
Todoist, Things, Linear, or Google consent flows. Sunsama, Structured, and
Morgen do not fully document their immediate post-OAuth calendar defaults, so
no default was inferred. Sync latency, quota behavior, Workspace administrator
policy, Google verification, and physical mobile-browser consent return remain
implementation and release evidence, not claims established by this research.
