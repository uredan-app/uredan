# ADR 0027: Read-only calendar integrations with Google Calendar first

- Status: Accepted
- Date: 2026-08-09
- Amended: 2026-09-01 (Google approval and independent MCP cohort)
- Amended: 2026-08-30 (protected external-client validation superseding the global pause)
- Amended: 2026-08-29 (external-client Google-data verification pause)
- Amended: 2026-08-25 (consolidated account and calendar preferences)
- Amended: 2026-08-16 (explicit task-origin unlinking and projection recovery)
- Amended: 2026-08-12 (Planner projection, explicit task creation, Busy time, task provenance, and linked-task recovery)
- Amended: 2026-08-13 (provider-led Settings, separate account/preferences layout,
  and calendar-colored event presentation)
- Partially supersedes:
  [ADR 0013](./0013-personal-task-system-and-navigation.md),
  [ADR 0014](./0014-advanced-personal-task-workflows.md), and
  [ADR 0022](./0022-day-timeline-planning.md)
- Extends:
  [ADR 0010](./0010-offline-first-task-sync.md),
  [ADR 0012](./0012-mcp-first-application-access.md), and
  [ADR 0025](./0025-unified-local-first-authenticated-shell.md)

## Context

Uredan's day Timeline can arrange estimated task blocks, but it cannot show the
meetings and other commitments already held in an external calendar. A user
must currently switch products or copy an event into a task before deciding
what fits in the day.

The product contract and ADRs 0013, 0014, and 0022 deliberately excluded
calendar integrations. Adding one changes authenticated Settings, external
authorization, private-data retention, offline and provider-failure states,
Timeline presentation, and browser/MCP parity. It therefore requires the
UX-safe product decision recorded in
[the calendar integrations brief](../research/calendar-integrations-ux.md).

The product direction is to begin integrations with Google Calendar and keep
the setup as short as safely possible. That does not imply that connecting one
provider account authorizes every provider feature or two-way mutation. A user
may also need the same integration for more than one identity, such as personal
and work Google accounts, without switching the whole product between them.

The non-normative
[calendar integration boundary map](../calendar-integration-boundaries.md)
records the compatibility facade, injected orchestration and provider seams,
operational limits, and future-adapter location. It does not amend this ADR.

## Decision

Accept one bounded calendar-integration expansion. Google Calendar is the first
and only initial provider implementation. Version one shows selected external
calendar events read-only beside Uredan tasks in the existing Plan and Timeline
surfaces.

### Product boundary

External calendar events and Uredan tasks remain distinct canonical records.
An event:

- is never created as a task automatically;
- may be rendered with the task-card information hierarchy in the ordinary
  Planner, but has no completion, planning, priority, List, label, reminder,
  Uredan task recurrence, selection, merge, drag, resize, or Trash semantics;
- becomes a canonical Uredan task only after an explicit owner action, which
  copies its bounded title, selected local day, and available scheduled
  time/duration into a new task; the task retains a read-only Google Calendar
  origin and validated source link without synchronizing later edits in either
  direction; the owner may explicitly unlink that origin from Task details,
  which changes no Google data, leaves the Uredan task intact, and makes the
  source event eligible to appear and create a task again; creation is
  idempotent while any linked task remains active, but unlinking, moving every
  linked task to Trash, or permanently deleting it makes the event eligible for
  another explicit task creation;
- may be dismissed from the ordinary Planner through a reversible owner-scoped
  preference without disappearing from Plan/Timeline or changing the provider;
- cannot be edited, accepted, declined, deleted, or created through Uredan;
- constrains derived automatic task placement only when the provider marks its
  time Busy; Free events never constrain placement and fixed task starts remain
  user-authoritative; and
- appears in the ordinary day Planner, Plan, and the optional desktop Timeline
  inspector, but not in Braindump, Weekly Backlog, Tasks, search, task
  notifications, or task history.

Google Calendar is the only public-v1 provider. It is not a commitment to a
general calendar client. The next provider decision must resolve an approved
iCloud path as the Apple-user requirement; Microsoft 365/Outlook follows that
feasibility decision. Generic CalDAV and private ICS feeds remain later
provider decisions. Every later adapter must pass the provider contract and
release evidence independently.

Publishing Uredan tasks to a calendar is not part of this decision. A later
accepted capability may create fixed blocks only in a dedicated Uredan-owned
provider calendar. It must request its write scope when enabled and remain
independent from inbound event visibility. Uredan does not expose one vague
global “two-way sync” switch.

### Entry and setup

Add canonical `/settings/integrations` to authenticated Settings after
Notifications and before Subscription. Keep Integrations out of primary
navigation, mobile bottom navigation, onboarding, Planner header actions, and
the standard planning journey.

The standard setup path is:

1. Open the Google Calendar connection surface.
2. Read the outcome and read-only permission explanation, then choose
   **Connect Google Calendar**.
3. Complete Google's provider-owned consent.
4. Return connected with the primary calendar enabled.

The primary calendar is the only automatic selection. Other Google-selected,
shared, holiday, birthday, and secondary calendars remain off until explicitly
enabled through optional inline **Choose calendars** configuration. If no
usable primary calendar exists, one calendar-selection step is required.

Every calendar provider adapter supports zero or more independently authorized
accounts for one Uredan owner unless a later accepted provider decision records
a necessary exception. Google v1 supports simultaneous personal, work, and
other Google accounts. After the first connection, the provider surface offers
**Add another account**. The user completes Google account selection and
consent, then returns with that account's primary calendar enabled; Uredan adds
no required naming or configuration step. There is no global active-account
switcher: enabled calendars from all connected accounts feed the same Plan and
Timeline projection.

V1 bounds one owner to 25 connected Google accounts and 100 enabled calendars
across those accounts. The server serializes selection against the owner-wide
limit; the 101st selection is rejected without evicting an existing calendar.
Calendar discovery may add newly available calendars in the off state, while a
newly discovered primary is enabled only when it is the connection's initial
discovery and owner capacity remains.

Settings presents one Google Calendar provider group with one selected account
at a time inside **Calendar preferences**. The account choice uses the verified
email as its label and a compact provider mark as source recognition. The
selected account detail keeps its enabled-calendar count, last-confirmed update
or recovery state, conditional **Reconnect**, **Disconnect account**, retry,
and calendars together. Long account choices truncate while retaining the
complete accessible email; detail labels may wrap. Each account owns its
credentials, granted scopes, selected calendars, health, retry, and cleanup
state. Only calendars whose CalendarList `accessRole` permits event reads are
selectable. A `freeBusyReader` calendar is shown unavailable because busy-only
FreeBusy access is not part of v1.

After the read-only disclosure, **Add another account** precedes one
**Calendar preferences** card. Do not render a separate Connected accounts
card: account selection, state, recovery, access actions, and per-account
calendars belong to the same management context.

The connected provider group uses one provider-approved Google Calendar mark
beside the visible provider name. Repeat that mark at compact size inside each
account choice only to identify its integration source; it is decorative and
does not become an account avatar or replace the complete email. At narrow
widths, account choice becomes one labelled selector above the same selected
account detail and calendar list. This is a responsive presentation of the
same account sections, not another route, modal, top-level destination, or
global active-account mode.

Each readable calendar may have one owner-scoped Uredan display-name override
and display-color override. These preferences never rename or recolor Google
Calendar and never affect provider identity. Provider rediscovery updates the
provider label and provider color while preserving the nullable overrides. The
effective label is used for Uredan source provenance; the effective color is a
subordinate indicator beside the visible calendar name in Settings and a narrow
leading accent plus low-chroma event tint in Planner and Timeline. It never
recolors task cards or semantic state, and event text/provenance prevents
color-only identity. Rename and color use an anchored editor
with explicit Save, Cancel, Restore provider defaults, focus return, scoped
pending/error state, and no page-level Save.

The shared Uredan color picker presents bounded named swatches before an
explicit custom-color editor. Calendar preferences may persist a strict
`#RRGGBB` custom value. Reuse of the component does not authorize custom color
for Lists, Labels, priorities, themes, provider identity, selection, or
semantic states; every consumer retains its domain allowlist. Functional
spectrum gradients are limited to the picker's input surface and are not
product decoration.

The connection promise is: **Show events beside your tasks. Uredan cannot
change Google Calendar.** Healthy state remains visually quiet. OAuth
cancel, partial consent, callback replay, and provider failure affect only the
initiating account attempt and leave every confirmed connection intact. A new
connection focuses its account heading. A duplicate-account callback focuses
the existing account heading and announces that it is already connected. A
failed Add or Connect returns focus to its initiating action when available,
otherwise the provider heading, with an associated inline recovery message.
Reconnect is bound to the expected provider subject; choosing another Google
account cannot silently replace that connection and instead returns a
wrong-account recovery message.

Every connection purge first writes a content-free quarantine for the stable
provider-subject HMAC. The quarantine lasts ten minutes, is created before any
remote revocation begins, and temporarily rejects Connect or Reconnect for that
Google subject across Uredan owners. This prevents a late project-wide Google
revocation from invalidating a newly stored grant after the old connection has
released its uniqueness row. The invariant also applies in mock and local-only
cleanup so purge behavior cannot drift by environment; expired quarantines are
pruned by retention. The generic callback recovery says to try again in a few
minutes and reveals neither the prior owner nor the subject hash.

Disconnect uses one confirmation because it interrupts an external
integration. The dialog names the exact account and explains that other
connected accounts remain. After confirmation, Uredan stops only that
connection's channels and attempts provider revocation first; an already-invalid
credential counts as revoked. Provider unavailability never traps the user's
data: Uredan always severs local use and purges that connection's secrets,
configuration, access observations, and otherwise-unreferenced event
projections once the local operation can commit. When remote revocation cannot
be confirmed, the disconnected state explains that limitation without
retaining the credential and links to Google Account access controls for manual
revocation. It never changes Google events. An exact shared event may remain
visible when another connected account still provides selected access to it.

Cancelling the confirmation returns focus to **Disconnect**. A local failure
keeps the confirmed connection, leaves the dialog open with a focused **Retry**
action, and changes no provider or projection state. Local success returns
focus to the next account heading, the previous account heading, **Add another
account**, or **Connect Google Calendar**, in that order as applicable. If no
action is enabled, it focuses the Google Calendar heading. If final cleanup lets
the calendar-platform route turn off, navigation replaces the route with
Profile and focuses the Profile heading. Success announces which account was
disconnected and, when needed, the separate manual-revocation guidance.

### Google authorization and environment isolation

Calendar authorization is separate from Neon Auth Google sign-in. It uses an
isolated Google Cloud project and separate production and non-production OAuth
clients, exact HTTPS redirects, verified domains, explicit state binding,
server-side code exchange, and offline refresh behavior.

Initial Google authorization requests only:

- `openid`;
- `email`;
- `https://www.googleapis.com/auth/calendar.calendarlist.readonly`; and
- `https://www.googleapis.com/auth/calendar.events.readonly`.

No Calendar write scope is requested. Granted scopes are checked after
callback. Both read-only scopes are required for v1; a partial grant fails
closed, starts no synchronization, preserves any previously confirmed
connection, and offers **Reconnect**. The `openid` and `email` scopes provide the
minimum stable account identity and human-readable label needed to distinguish
multiple connections; Uredan requests no profile scope. The callback validates
the ID token signature, issuer, audience, expiry, nonce, and verified-email
claim. Stable identity is the provider issuer plus immutable `sub`; email is
display metadata only and may change. The lookup key is an environment-keyed
HMAC of issuer and subject, and raw subject material is encrypted if retained
for a bound reconnect hint. The Calendar ID token is never accepted as a Neon
Auth session or Uredan principal.

**Add another account** uses Google's account chooser, owner-bound state,
nonce, server-side code exchange, and offline access. Reconnect is constrained
to the connection's expected issuer and subject and may use that subject as a
login hint. A callback for a subject already connected to the same Uredan owner
is idempotent: it creates no duplicate row or projection and may rotate the
existing encrypted credential only after the complete callback validates.
Within an environment, one Google issuer/subject may belong to only one Uredan
owner so disconnect or account deletion cannot revoke another owner's grant;
the rejection is generic and never reveals whether another owner has it.
Refresh tokens are encrypted server-side with key versioning and are never
returned or redisplayed. Calendar disconnect must not revoke the independent
Uredan sign-in grant.

Production enablement requires a verified consent screen, Uredan privacy and
support contacts, separate production credentials, consumer and Workspace
smoke tests, and a provider kill switch. Preview and development use isolated
provider projects and synthetic or owner-approved test data, never production
tokens or event projections.

### Event policy and presentation

The initial fixed display policy avoids another setup form:

- show non-cancelled events from explicitly enabled calendars;
- exclude working-location records and events declined by the current user;
- show focus-time and out-of-office records;
- retain only whether Google marks the event Busy (`opaque`, including the
  provider default) or Free (`transparent`) so automatic flexible task
  placement can avoid Busy timed intervals;
- render private or provider-redacted events as **Busy**;
- put all-day and multi-day events in a bounded strip above the hourly scale;
- preserve event source/calendar/account provenance and provide one validated
  **Open in Google Calendar** action;
- inspect only the transient attendee `self` marker and response status needed
  to exclude the current user's declined events, then immediately discard it;
  and
- ingest no attendee identity, description, organizer address, location,
  conference data, attachment, or raw provider payload.

Timed events retain their provider RFC 3339 instant and offset, plus the event
IANA timezone when Google supplies one; otherwise the source calendar timezone
is retained as fallback metadata. They render in Uredan's saved IANA timezone.
All-day events remain date-only with an exclusive end. Cross-midnight and
multi-day events are clipped or continued for each displayed local day without
changing Uredan task dates.

Canonical external-resource identity is independent from the credential that
observed it. It is the owner, provider kind/resource namespace, external
calendar ID, immutable Google event ID, and recurrence-instance metadata. The
connection remains on the source observation and synchronization state, never
on the canonical event key. Titles and `iCalUID` are not identity. Recurring
series and moved or cancelled exceptions retain their Google series, instance,
and original-start metadata so a replay or tombstone targets the exact
projection.

When the same shared Google calendar is selected through more than one account,
each connection may synchronize it independently but the exact calendar/event
identity renders once. Uredan never fuzzy-merges events by title, time, or
similarity and never merges an event record with a Uredan task record. A task
created explicitly from an event retains an exact owner/event association used
only for provenance, idempotency, and projection deduplication. Uredan retains
separate source observations and selects one complete, fresh, authorized
observation deterministically rather than combining fields. If that observation
disappears, the remaining authorized observation takes over; a less-permissive
remaining source causes immediate redaction. Calendar selection explains when
the exact calendar is also enabled through another account, so disabling one
source may legitimately leave the event visible.

Provider summaries, calendar labels, status fields, and URLs are untrusted
boundary input. Normalize and length-limit strings and render them only as text.
Parse source URLs against the accepted HTTPS Google Calendar host/path policy;
omit an action whose URL is invalid rather than rendering arbitrary navigation.

Event blocks use a neutral Uredan surface, visible provider/calendar text, and
non-color-only state. When calendar labels are ambiguous, provenance includes
the verified account email. An exact event reachable through more than one
account may expose **Available via 2 accounts** in details and accessible
metadata without rendering a duplicate block. Events remain structurally and
behaviorally distinct from task blocks. Unrelated overlap between events and
tasks is visible and accessible but does not mutate either object. When an
active task is linked through explicit event-to-task creation, Plan and Timeline
render only the task and give it a visible calendar-origin indicator; the
external event remains a separate read-only record and still contributes its
Busy interval to derived placement.

In the ordinary Planner, the same projection uses a compact task-like card with
its local scheduled time or **All day**, source, and visible **Busy** or **Free**
state. The card has explicit **Create task** and labelled **Dismiss** actions,
plus the existing validated Google link when available. It never renders a task
checkbox or task property controls. Creating a task hides the event card and its
Plan/Timeline block only while at least one exactly linked task remains active.
Moving the last linked task to recoverable Trash, or permanently deleting it,
restores the event and its **Create task** action; Undo or an ordinary Trash
restore hides it again. Dismissing the event hides only its ordinary Planner
card, not its Plan/Timeline block or Busy-time effect. Plan and Timeline expose
the same direct **Create task** action on an unlinked event without adding a
modal or changing the external event. Dismiss offers Undo and is persisted per
owner and exact canonical event identity.

The shared `@uredan/ui` `DayTimeline` owns one provider-neutral interval model
and combined task/event lane calculation. Busy timed event intervals participate
in derived automatic task placement after fixed tasks are known even when an
exact linked task suppresses the event's visual block; Free events do not. Fixed
task starts remain user-authoritative, task order never changes, and no inferred
start is persisted. No event may geometrically cover or hit-test above task
move/resize controls. An event is a non-focusable semantic group; its direct
**Create task** action and validated external link are independent 44 × 44 px
effective touch targets. An event-only day suppresses the centered task-empty
message over the scale while leaving ordinary Plan task creation available.

### Provider-neutral data and synchronization

The server owns provider-neutral, owner-scoped records for provider subjects,
connections, connection-to-calendar access and selection, bounded canonical
event projections, per-connection source observations, incremental cursors,
notification channels, last-confirmed state, and recovery status. Credentials,
scopes, sync state, and cleanup are connection-scoped; canonical resource
identity is not. Schema changes are expand-only with explicit owner predicates,
uniqueness, retention, and forward-fix notes.

The authoritative server projection contains only event instances intersecting
the window from 30 days before saved **Today** through 365 days after it.
Recurring events expand only inside that window. A moving boundary starts a new
full-sync cohort; the old cohort remains an explicitly stale display snapshot
until the new one succeeds and swaps transactionally. Replaced cohorts are
deleted within 24 hours. Cancellation tombstones used to suppress replay are
retained for at most seven days. A projection that has not been confirmed for
30 days is removed from Timeline while its content-free connection recovery
state remains in Settings. The browser replica receives only event dates in its
requested 28-day Planner window and selected Plan day and evicts them under the
existing session, range, sign-out, and account-deletion fences.

Each selected connection-calendar pair performs an authoritative initial fetch
and then uses a provider-compatible incremental strategy. Sync tokens, query
fingerprints, locks, retries, and cohorts are stored per connection-calendar.
`410 Gone` invalidates only that source's token-derived authoritative cohort;
its last-confirmed observation stays visible and marked stale while a shadow
cohort performs a fresh full sync, then replaces it atomically. Healthy
observations from other accounts remain current. Advancing the bounded window
likewise starts a fresh cohort. `timeMin` and `timeMax` are never sent with
`syncToken`.

Push notifications are untrusted, content-free change hints, not event payloads
or correctness authority. Before scheduling an authoritative fetch, require the
HTTPS endpoint and validate the high-entropy channel ID and client-supplied
token, expected resource ID and URI, and known channel state. Each selected
connection-calendar has a renewable channel. Renewal may overlap safely.
Duplicate or out-of-order hints coalesce into one idempotent incremental worker,
and periodic reconciliation covers missed notifications. Rate limits, bounded
exponential backoff with jitter, circuit breaking, sanitized health, and
provider kill switches are mandatory.

Five consecutive transient failures open the affected calendar circuit, retain
its last-confirmed projection as stale, and show an unavailable recovery state.
The server automatically schedules a half-open probe after one hour. While the
provider is available and the planner is writable, the affected account also
offers one quiet **Try sync again** action that atomically schedules its enabled
calendars; it requests no new permission and adds no standard-flow step.

The production reconciliation job runs every minute. Each invocation claims at
most eight due calendars fairly across owners, processes two just-in-time waves
of four bounded workers, and aborts an individual Google request after four
seconds; three total event requests, including `410` recovery, cap a claim at
7,500 provider items. Up to four atomically claimed connections are rediscovered
concurrently so added and removed CalendarList entries recover automatically
even when no calendar is selected. Fifteen-minute healthy freshness is a
monitored target under provisioned rollout capacity, not a universal guarantee
for every owner at arbitrary global load. Provider flags remain off until due
backlog, freshness, and circuit alerts are operational and scaling is ready.

Last-confirmed events remain visible during offline state, provider outage,
rate limiting, cursor recovery, or permission loss and are marked stale at the
smallest actionable connection or calendar scope. A revoked work account never
marks a healthy personal account stale. Absence during failure is never treated
as confirmed deletion. Provider work never blocks or disables local Planner
reads or task mutations.

Only the privacy-minimal bounded event projection may enter the existing
owner-and-session-bound browser replica. It uses the same activation marker,
session fence, cross-account isolation, sign-out, and account-deletion cleanup
as task data, but is read-only and never enters the task outbox.
Every projection response and destructive calendar mutation carries one opaque,
server-ordered `generation:uuid` projection epoch. The replica compares its
bounded decimal generation numerically, purges older generations, and rejects
late responses from an equal or older generation so a pre-deselect or
pre-disconnect read cannot repopulate removed event data.

### Application, MCP, and account lifecycle

Connection setup, **Add another account**, external OAuth callback, calendar
selection, reconnect, and per-account disconnect are account-administration
capabilities and may use the accepted browser-only exemption from ADR 0012.
Provider adapters translate Google requests and events; they do not own
authorization, owner isolation, retention, projection, or lifecycle rules. The
provider-neutral contract requires every adapter to model multiple independent
connections even when its first test fixture contains one.

Event queries are authenticated user-data capabilities at
`@uredan/application`. Browser and MCP adapters use the same versioned schemas,
owner predicates, date window, redaction, stale state, and stable errors. MCP
requires `calendar:read` for projections and `calendar:write` for the
owner-scoped Planner visibility preference; the latter never grants Google
Calendar writes. Explicit event-to-task creation additionally requires
`tasks:write`. Signed scope and permission claims remain technical
resource-server authority; they do not by themselves prove a separate
per-client consent decision for Calendar or Google-derived task data.

#### External-client Google-data protected validation (supersedes the global pause, 2026-08-30)

Signed WorkOS role permissions are technical resource-server authority, not a
proven separate consent decision for each external client. They also do not
bound a client provider's model, account tier, workspace policy, retention, or
training setting. In addition, a Calendar-created task carries the copied event
title and planned date and, for a timed event, planned start and duration in
ordinary task fields. `tasks:read` could therefore expose Google-derived data
even when a client lacks `calendar:read`; unlinking clears the current origin,
source link, and event association without clearing copied task content. A
Calendar-account disconnect removes connection data and event projections but
does not alter an already-created task or its current origin/source link, while
task duplication keeps ordinary copied title/date/duration fields but drops the
Calendar origin and planned start.

The August 29 global MCP pause remains the default after Google approved
Uredan's read-only Calendar data-access review on August 31, 2026. That approval
resolved the Calendar review condition, not the separate external-client consent, durable-
lineage, provider-policy, or public-release gates. A protected-production
validation cohort may continue using MCP. Production configuration must contain
an explicit MCP owner cohort independent from the Calendar rollout cohort.
Removing the Calendar cohort for global Calendar availability neither widens
nor disables MCP. OAuth completion, bearer authorization, and authenticated
Settings all reject non-cohort owners without logging their identity.

This exception is limited to the approved ChatGPT/Codex account after its
account-wide model-improvement control is verified off. The owner explicitly
accepts that WorkOS assigns all nine Uredan permissions through the account
role because dynamic DCR/CIMD clients cannot select a smaller custom-permission
subset. The public setup surface and every other host remain unapproved; a host
name is display metadata and cannot expand the cohort or authorization. The
separate **Copy for assistant**, **Open in Codex**, and assistant-copy Settings
follow ADR 0033's 2026-10-03 local-export restoration. Built-in suggestions are governed instead by ADR 0023's reviewed
in-app provider and post-approval rollout gate.

This protected pilot covers Calendar projections and Google-derived ordinary
task fields under the same explicit owner decision. Google's data-access
approval does not establish public external-client availability, marketplace
publication, another owner, or another provider plan. Broader release still
requires a separately accepted
consent authority, durable lineage or exclusion through derivation, and
verified provider-plan controls that prevent generalized or non-personalized
model training or improvement.

Read-only entitlement preserves known event visibility and always permits safe
disconnect/revocation. When billing is live and an entitlement becomes
read-only, Uredan pauses provider refresh and channel renewal, marks the
last-confirmed projection stale, disables Connect, Reconnect, and calendar
selection, and applies the 30-day stale-retention limit. Restoring write access
starts a fresh authoritative cohort for every selected connection-calendar
before clearing its stale state. Disabled alpha billing continues normal
refresh.

Account deletion cancels renewable billing first, then acquires one leased,
owner-scoped deletion claim that blocks new Calendar OAuth transactions and
connection confirmation. A second request cannot launch duplicate cleanup;
an expired lease may be taken over safely. Every prepared Calendar subject is
quarantined before bounded remote workers begin. Those workers share one
deadline signal and all started refresh, watch-stop, and revocation calls settle
before local subject uniqueness is released. Uredan then revokes MCP access,
removes all integration secrets, observations, and projections, handles private
file cleanup, and only then deletes the Neon identity. A recoverable failure
before identity deletion clears only the request's deletion claim so the
existing account can reconnect safely; successful profile deletion cascades
the claim. Provider unavailability never causes Uredan to retain Calendar
credentials. Only failure of the Calendar local purge or the MCP revocation
required by ADR 0012 stops deletion with a retryable, content-free state;
unconfirmed remote Calendar revocation alone does not.

Logs and analytics exclude OAuth codes, tokens, authorization headers, webhook
bodies, raw provider responses, Google account/calendar/event identifiers,
event titles, URLs, and private content. Content-free audit records use opaque
connection handles, provider kind, bounded operation/outcome/reason, timestamp,
and duration.

### Interaction and accessibility

The complete responsive, focus, state, privacy, and regression contract is in
[`calendar-integrations-ux.md`](../research/calendar-integrations-ux.md).

In summary:

- the normal list Planner and task flows gain zero steps;
- Settings uses its existing desktop routes/sidebar and narrow selector;
- one provider group contains repeated account sections and **Add another
  account**, without a product-wide account switcher;
- calendar selection expands inline, not in a setup wizard or modal;
- the external OAuth handoff and destructive Disconnect confirmation are the
  only intentionally interruptive interactions;
- callback and disconnect focus moves to the affected account or the initiating
  action, with the outcome announced and any inline error programmatically
  associated;
- event identity, Busy redaction, time, all-day state, overlap, provider, stale
  state, and external-link purpose remain accessible without color or hover;
- 375 px, 200% zoom, touch, keyboard, high contrast, screen reader, and reduced
  motion are required; and
- loading or provider failure never replaces task content or moves focus.

## Rollout

Before any real connection can exist, the off-by-default calendar-platform flag
hides Integrations from both Settings selectors and redirects a direct
`/settings/integrations` visit to Profile. That flag may not be turned off once
connections can exist until cleanup is complete. The independent Google
provider kill switch keeps Integrations reachable, disables new Connect and
refresh work, marks retained events stale, and shows existing users a quiet
unavailable state with Disconnect still enabled. Emergency provider disable
never removes the cleanup path.

1. Land this decision and UX impact with no integration code.
2. Add the provider-neutral connection/event model, encrypted-secret boundary,
   mock provider, conformance suite, and disabled rollout flags.
3. Render deterministic mock read-only events in Planner, Plan, and Timeline;
   verify explicit task creation, reversible Planner dismissal, and Busy-time
   automatic placement.
4. Add isolated multi-account Google OAuth, primary-only per-account default
   selection, incremental sync, channel renewal, reconnect, disconnect, and
   account cleanup.
5. Verify simultaneous consumer and Workspace accounts, duplicate callbacks,
   bound reconnect, same-named and shared calendars, exact-event deduplication,
   disconnecting one source, recurrence, private events, timezones/DST,
   revoked/admin-restricted access, quota/backoff, partial provider failure,
   mobile/desktop, and MCP scope consent.
6. Enable Google only after migrations, consent verification, security review,
   content-free health/alerts, kill switch, and rollback are proven.

Rollback disables the Google provider flag immediately. It disables and hides
the calendar-platform route only when no connection remains; otherwise
Integrations stays available for safe Disconnect and bounded cleanup while
last-confirmed event projections remain visibly stale under their retention
limit. Task work continues normally. Additive connection and event data remains
in place for a forward fix; production migrations are not reversed.

## Rejected alternatives

- **Reuse the Neon Auth Google grant:** rejected because sign-in and Calendar
  permissions have different consent, revocation, environment, and blast-radius
  boundaries.
- **Full calendar editing:** rejected because broad write scopes and meeting
  lifecycle are outside Uredan's planning outcome.
- **Event-to-task conversion by default:** rejected because it duplicates
  records and conflates provider and task authority. Explicit point-of-use
  conversion is accepted.
- **Automatic availability optimization:** rejected beyond the bounded rule
  that deterministic flexible placement skips Busy timed intervals. Uredan
  does not reorder or reschedule fixed tasks.
- **Enable every Google-selected calendar:** rejected because it silently
  imports secondary or sensitive calendars and adds clutter.
- **One active account per provider:** rejected because work and personal
  identities are a routine requirement and replacing one grant to use another
  adds destructive setup churn.
- **A global account switcher:** rejected because it hides commitments from
  other connected accounts and adds a planning mode. Account management belongs
  in Settings; enabled events are composed in one projection.
- **Fuzzy event merging:** rejected because similar titles and times are not
  provider identity. Only the exact provider calendar/event instance is
  deduplicated across connection observations.
- **Generic CalDAV as the first provider:** deferred because discovery,
  authentication, capability variance, and credential handling need their own
  provider security and conformance decision.
- **Private ICS as a shortcut:** deferred because the feed URL is a secret and
  polling, redirect, recurrence, deletion, revocation, size, and SSRF behavior
  still require a provider contract.
- **Busy-only for every event:** rejected because it removes useful planning
  context from ordinary events; private/redacted events still use Busy.
- **One global two-way switch:** rejected because inbound display and future
  outbound task publication have different outcomes, permissions, failure, and
  deletion behavior.

## Consequences

- Uredan gains useful calendar context without becoming a calendar editor or
  weakening its day-first task model.
- Google Calendar is the first provider and creates the conformance baseline
  for later calendar adapters, including multiple independent accounts per
  provider.
- Setup is short and least-privilege, but live release requires OAuth
  verification, encrypted secrets, incremental synchronization, renewable
  channels, and provider operations.
- Personal and work events can coexist without a global mode, while each
  account can fail, reconnect, select calendars, and disconnect independently.
- External event data expands the protected user-data surface and must be
  bounded, redacted, owner/session isolated, removable, and absent from logs.
- Planner, Plan, and Timeline become mixed projections of distinct task and
  event objects; interaction, layout, accessibility, and tests must preserve
  that distinction.
- Browser/MCP event-read and Planner-preference parity add explicit calendar
  scopes without expanding existing AI grants; event-to-task creation uses the
  existing task-write authority.
- Calendar publishing, non-Google providers, task-source synchronization, and
  arbitrary automation remain unaccepted or separately gated work.

The 2026-10-03 ADR 0033 amendment restores explicit local task handoffs and their
device-local settings independently of MCP authorization. Earlier handoff-pause
references in this document are historical and superseded only for those
presentation actions; protected MCP cohort and provider-policy gates continue.

### Due-work wakeup amendment (2026-12-07)

Calendar's Vercel cron still runs each minute. A durable, private wakeup record
derived from Postgres event, discovery, and watch deadlines gates empty
invocations. Validated provider push hints and user actions that schedule work
advance the record after persistence. Postgres retains all sync, retry,
renewal, watch validation, and claim authority. Periodic incremental
reconciliation still covers provider notifications that never arrive. A lost
wake signal is repaired by a full sweep within ten minutes of the previous
snapshot. A wakeup store read failure reverts to the ordinary minute sweep.
Retention and rotation backlog keep the minute worker active. See the
[deployment runbook](../deployment.md#calendar-and-reminder-database-wakeups).
