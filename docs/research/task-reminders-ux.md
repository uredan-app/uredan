# Task reminders UX impact

Status: implementation gate

Reviewed: 2026-08-09

Decision: [ADR 0014](../adr/0014-advanced-personal-task-workflows.md)

## Planned-start relative reminders and recurring defaults addendum

Reviewed: 2026-08-13

### UX impact brief

A relative reminder may follow the task's due date and due time, or, when that
pair is absent, its planned date and scheduled start. The picker labels the
active anchor explicitly. It never invents either date or time: due-relative
requires both due fields, while planned-start-relative requires both planned
fields. A task with neither complete anchor keeps relative choices disabled and
explains what is missing. Exact reminders remain independent.

When a task belongs to an active or paused recurring series, setting or removing
its reminder also updates the series reminder default in the same owner-locked
transaction. Future occurrences therefore inherit the latest rule; the current
occurrence retains its own delivery lifecycle. Snooze and Dismiss remain
occurrence-only and never rewrite the series. This fills the existing recurring
defaults contract without adding a recurrence setup step or a second reminder.

The reminder and recurring-task research already compares Todoist, Microsoft To
Do, and Things and defines one visible reminder property plus inherited series
defaults. That exact evidence was revalidated; automatic reminders, repeated
nagging, and separate reminder recurrence remain rejected.

Moving a planned task, changing its scheduled start, removing either planned
anchor field, or changing timezone reschedules or cancels a
planned-start-relative reminder transactionally. Failure rolls back the task
change and reminder together. Read-only, offline, loading, permission,
unsupported, destructive, keyboard, touch, 375 px, and reduced-motion behavior
otherwise stays unchanged. Persistence adds an optional bounded planned-start
offset while preserving the deployed due-relative representation and existing
v1 contract; the versioned reminder capability exposes the new schedule kind.

Verification covers planned-start validation and rescheduling, missing-anchor
explanations, recurrence set/remove inheritance into future occurrences,
snooze/dismiss isolation, owner predicates, rollback, browser/MCP parity, DST,
and the existing exact and due-relative journeys.

## User outcome and frequency

The user can ask Uredan for one timely nudge about an active task without turning
its planned or due date into a notification rule. Setting a reminder is
occasional; receiving and opening one must be predictable even when Uredan is
not the active tab.

Entry is a labelled **Reminder** field in task details and an explicit
**Enable notifications** action in Account. Success means the server schedules
one versioned reminder using the saved timezone, delivery state is visible,
normal retries are deduplicated on a best-effort basis, and completing,
trashing, or rescheduling the task updates the pending notification without
relying on an open browser.

## Existing journey and regression surface

Uredan has independent planned dates and due date/time, a saved IANA timezone,
read-only entitlement, an installable web app, and a service worker limited to
the current offline shell. The accepted due design explicitly says a due time
does not create a reminder. There is no notification permission request, Web
Push subscription, reminder scheduler, delivery state, or stale-notification
recovery.

The standard title-only capture, task opening, placement, and due editing flows
must remain unchanged. Adjacent regressions include timezone settings, DST,
due/overdue views, recurring occurrence generation, completion, Trash,
subscription state, service-worker updates, browser permission denial,
multiple subscribed browsers, logs, and provider-neutral parity.

The current Uredan repository and accepted date guidance supplied the baseline.
Physical background-delivery and browser permission behavior were not
available during research; implementation must validate supported browsers and
clearly report platform limitations rather than claiming universal delivery.

## Current pattern evidence

[Todoist's reminder guide](https://www.todoist.com/help/articles/introduction-to-reminders-9PezfU)
was reviewed on 2026-07-29. It distinguishes automatic, custom, recurring, and
location reminders and exposes notification settings separately. Uredan borrows
the visible reminder property and explicit notification channel, but limits
scope to one time-based reminder and no location or automatic reminder.

[Microsoft To Do's due-date and reminder guide](https://support.microsoft.com/en-us/todo/add-due-dates-and-reminders-in-microsoft-to-do)
was reviewed on 2026-07-29. It treats due date and Remind me as separate task
properties and offers relative shortcuts plus a date/time picker.

[Things' reminder guide](https://culturedcode.com/things/support/articles/2803585/)
and
[notification troubleshooting](https://culturedcode.com/things/support/articles/1665164/)
were reviewed on 2026-07-29. They frame a reminder as a brief notification,
recommend using interruptions sparingly, and document that platform or
background state can prevent or delay delivery. Uredan must likewise expose
delivery limitations.

[Todoist's fixed and floating time guide](https://www.todoist.com/help/articles/set-a-fixed-time-or-floating-time-for-a-task-YUYVp27q)
was reviewed on 2026-07-29. It demonstrates that travel semantics must be
explicit. Uredan chooses the floating wall-clock behavior already established
for saved due times.

## Options and rejected alternatives

1. **Use the due time as an automatic reminder.** Rejected because a deadline
   and an interruption are independent intentions and notification permission
   may be unavailable.
2. **Schedule with a browser timer.** Rejected because closed tabs, suspended
   devices, clock changes, and duplicate tabs make delivery unreliable.
3. **Request notification permission when the app first loads or when the
   first reminder is set.** Rejected because permission prompts need user
   intent and denial is difficult to reverse.
4. **Store one reminder, schedule server-side, and subscribe browsers
   explicitly.** Selected. It keeps authority centralized and limits UI and
   interruption volume.

## Recommended integration and before/after steps

The inspector adds **Reminder** after Due. Its anchored picker keeps exact
options for Later today, Tomorrow morning, One week from now, and Pick date and
time. When both due date and due time exist it also offers At due time,
15 minutes before, 1 hour before, and 1 day before. A relative choice remains
linked to authoritative due changes; it never invents a due time. Setting an
exact reminder does not add or change planned or due fields. The row shows a
quiet bell only when a reminder is pending; its accessible label includes the
full effective local date, time, timezone, and whether it follows the due time.

Account contains notification state: Not enabled, Enabled on this browser,
Permission denied, or Unsupported. **Enable notifications** is the only action
that triggers the browser permission request. A reminder may be saved while
notifications are off, but task details state that no browser is subscribed
and link to Account.

Opening a notification resolves the task's current canonical route. If the
task is completed or in Trash, show its readable current state rather than
reviving it. Delivery is a brief notification, not a persistent alarm. A
delivered in-app reminder offers Dismiss plus bounded 10-minute, 1-hour, and
tomorrow-morning Snooze choices. Dismiss records acknowledgement without a new
schedule. Snooze creates a new exact, versioned schedule and delivery key.
Location, email, SMS, automatic repeated nagging, and unbounded snooze are out
of scope.

Step counts:

| Journey                             | Before | After | Delta |
| ----------------------------------- | -----: | ----: | ----: |
| Standard task capture               |      2 |     2 |     0 |
| Set due date from an open inspector |      2 |     2 |     0 |
| Add reminder from an open inspector |    N/A |     2 |   new |
| Pick custom reminder date/time      |    N/A |     4 |   new |
| Remove reminder from open inspector |    N/A |     2 |   new |
| Set reminder relative to due time   |    N/A |     2 |   new |
| Snooze or dismiss after delivery    |    N/A |     1 |   new |
| Enable notifications from Account   |    N/A |     2 |   new |
| Open delivered reminder             |    N/A |     1 |   new |

Escape closes date/time selection and returns focus to Reminder. Save commits
immediately. Failure retains attempted date/time with Retry and does not change
due, planned date, or an existing server reminder.

## State, responsive, accessibility, and data contract

| Concern            | Required behavior                                                                                                                                                                                                                                          |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading            | Keep task details stable; load reminder and browser-subscription state independently with a text skeleton.                                                                                                                                                 |
| Empty              | Unset reads `Add reminder`; due-relative choices stay disabled with a concise due-time requirement; notification-off copy explains that saving alone cannot deliver push.                                                                                  |
| Error              | Separate save, schedule, subscription, and delivery errors. Preserve the last server rule and attempted input for retry.                                                                                                                                   |
| Permission denied  | Do not reprompt automatically. Explain how browser settings control permission and keep reminder data readable.                                                                                                                                            |
| Unsupported        | Allow reminder data only with clear `Push unavailable on this browser`; never imply background delivery.                                                                                                                                                   |
| Disabled/read-only | Display reminder and delivery state. Disable edits and suspend future delivery while entitlement is read-only.                                                                                                                                             |
| Rollback           | Failed reminder, due-relative reschedule, snooze, or dismiss restores only reminder state. A due edit and its linked reminder reschedule commit atomically. Completion rollback reinstates a canceled schedule only through the authoritative task result. |
| Destructive        | Removing a reminder is direct with Undo. Unsubscribing a browser does not delete reminder data.                                                                                                                                                            |
| Desktop            | Use the existing inspector and anchored picker. Account owns permission controls; no new destination.                                                                                                                                                      |
| Mobile/touch       | Use task details, shared date/time controls, 44 px targets, safe-area spacing, and concise permission status.                                                                                                                                              |
| Keyboard/focus     | Full labels, logical field order, Calendar keyboard behavior, Escape return, and no focus move when a push arrives.                                                                                                                                        |
| Reduced motion     | No ringing, pulse, countdown, or movement; use text and platform notification behavior.                                                                                                                                                                    |
| Offline            | Existing reminders are readable. Creating or changing them is disabled; a browser cannot authoritatively schedule while offline.                                                                                                                           |

Store local `reminder_date`, local `reminder_time`, saved-zone semantics,
resolved UTC instant, exact or due-relative schedule kind, optional bounded
minutes-before-due, rule version, task or occurrence ID, and delivery state.
On a confirmed timezone change, keep the local values and recompute the
instant. A spring-forward gap moves to the first valid instant after the gap;
an ambiguous fall-back time uses the earlier occurrence. Tests use an IANA
timezone implementation, never numeric-offset arithmetic.

Changing the saved timezone remains an Account preference while entitlement is
read-only because Today, due grouping, and readable reminder times must remain
accurate. Recomputing reminder and recurrence instants is a transactional
consistency side effect; it does not reactivate mutation entitlement or
delivery. The server rate-limits changes and treats a request for the current
canonical timezone as a no-op so repeated requests cannot churn rule versions.

On the first authenticated request after write entitlement returns, an
owner-locked idempotent reconciliation resumes read-only-suspended reminders
that are still in the future and marks due or past reminders expired. Recovery
never replays a missed reminder. Each request reconciles at most 25 reminders
in deterministic due order and reports whether work remains; later
authenticated requests continue the checkpoint instead of holding every
suspended reminder in one request transaction.

The server scheduler claims due rows with a lock, rechecks owner, task state,
entitlement, rule version, and delivery status, then records per-subscription
delivery receipts. A push-service topic and bounded service-worker receipt
store suppress normal retry duplicates. A process failure after a push service
accepts the request but before the receipt commits can still cause another
handoff, and platforms do not guarantee exactly-once display; the rollout test
must cover this residual failure window.

Snooze and Dismiss operate only on the current accepted-delivery version.
Dismiss stores a terminal acknowledged state and cannot be replayed as a
pending schedule. Snooze advances the version, clears the prior accepted
delivery timestamp from the active schedule, and uses the same claim, receipt,
retry, privacy, and kill-switch path as an exact reminder. Neither action
enables delivery when `UREDAN_WEB_PUSH_ENABLED` or
`UREDAN_REMINDER_DELIVERY_SCHEDULED` is false.
Completion, Trash, reminder edit, series skip, and series stop invalidate the
old version transactionally. Past reminders are not replayed after entitlement
or permission returns. Undo Stop restores a cancelled reminder only when its
latest cancellation reason is `series_stopped` and its resolved instant is
still in the future. Reattachment and restoration are atomic; delivered,
expired, removed, rescheduled, completed, trashed, and skip-cancelled states
are preserved.

Notification payloads contain the minimum task reference and privacy-safe
generic copy by default; titles require an explicit Account preference. Push
endpoints and keys are secrets, never logs. Expired subscriptions are removed
without deleting the task reminder.

If delivery is disabled during an incident or VAPID rotation, Account still
discovers an existing local browser subscription and offers removal. The kill
switch blocks creation and delivery but never strands the user's unsubscribe
control.

Provider-neutral capabilities create, update, remove, and read reminder state.
Push subscription and browser permission are presentation adapters; scheduling
and timezone rules are shared application behavior.

## Delivery activation extension

### User outcome and frequency

An authenticated user can explicitly enable browser notifications once per
browser and then receive privacy-safe reminder delivery without keeping Uredan
open. The existing reminder field remains occasional task metadata; delivery
adds no step to task capture, planning, due-date editing, or ordinary Settings
visits. Success means Production claims due reminders once per minute without
one owner's backlog consuming the complete batch, while Preview supports an
isolated, explicitly manual delivery smoke without claiming background
scheduling that the platform does not provide.

### Existing journey and regression surface

The existing journey is unchanged: Account -> Enable notifications -> browser
permission -> subscribed state, and task details -> Reminder -> saved schedule.
The standard-flow step delta remains zero. Enabling delivery changes the
deployment state behind those existing controls; it does not add a prompt,
modal, destination, setting, or task action.

The adjacent regression surface remains permission denial and recovery,
unsupported or insecure browser contexts, service-worker readiness, multiple
browser subscriptions, read-only entitlement, offline Settings, reminder
edit/cancel/snooze/dismiss transitions, timezone changes, provider retry and
deduplication, account deletion, and notification click-through to current
task state. Production currently renders the unavailable deployment state.
The local mock-auth adapter deliberately keeps Web Push unavailable, and no
authenticated live browser session was available to this implementation
worktree before activation; existing component, route, service-worker, and
browser tests therefore supply the pre-change interaction baseline.

### Current pattern evidence

The accepted Account opt-in and task-detail reminder patterns above remain
applicable, so additional competitor research would not change the interaction
choice. The repository already implements the required Settings states,
privacy-safe service-worker notification, owner-scoped subscription routes,
and server-authoritative reminder delivery.

Vercel's Cron documentation was revalidated on 2026-08-09. Pro supports a
one-minute schedule, but Vercel invokes Cron Jobs only for Production
deployments. Production therefore uses the checked-in one-minute schedule.
Preview uses separate credentials and a manual authorized invocation for QA;
its Settings copy must name that limitation, and the ordinary `available`
state must never imply an automatic Preview scheduler.

### Options and rejected alternatives

1. Enable both rollout flags without a scheduler, query index, or capacity
   evidence. Rejected because Settings would promise a channel that can strand
   due reminders.
2. Reuse Production VAPID, rate-limit, or cron secrets in Preview. Rejected
   because Preview must not inherit Production authority or credentials.
3. Add a browser timer or open-tab heartbeat for Preview. Rejected because it
   contradicts the accepted server-authoritative delivery model.
4. Use the existing Account opt-in, add an owner-fair server claim and global
   due-scan index, schedule Production every minute, and expose Preview as an
   isolated manual-delivery test mode. Selected because it enables the
   production outcome without adding a user step or misrepresenting platform
   behavior.

### Recommended integration and before/after steps

Before, both environments return deployment unavailable and the Account action
is disabled. After, Production returns scheduled availability and the existing
Enable notifications action registers the current browser. Preview returns
manual-test availability, keeps the same explicit permission action, and
states that delivery occurs only when the authorized preview endpoint is
invoked. A Preview subscription and reminder can then be exercised end to end
with a synthetic task and a manual cron request.

The Production claim gives each eligible owner one oldest due reminder before
using spare batch capacity for the remaining oldest rows. The query continues
to lock and skip already claimed rows and rechecks schedule version before
delivery. A reviewed global schedule index supports the cross-owner due scan.
No reminder, subscription, or task schema value changes.

### State, responsive, accessibility, and data contract

- Loading, unsupported, worker-unavailable, permission-denied, offline,
  read-only, enabled, cleanup-retry, and deployment-paused behavior retain the
  existing control, adjacent explanation, focus, and 44 px touch target.
- Preview manual mode uses visible text, not color, tooltip-only disclosure, or
  a disabled control. Desktop, 375 px, keyboard, touch, reduced-motion, and
  screen-reader behavior otherwise remain unchanged.
- Permission is still requested only from the user's Enable action. Setting a
  reminder never prompts or silently subscribes a browser.
- Production and Preview use separate VAPID key pairs and cron/rate-limit
  secrets. Private keys, endpoints, task content, and raw payloads stay out of
  source control and logs.
- The server remains authoritative for ownership, entitlement, scheduling,
  retry, deduplication, snooze, dismiss, and current-state click-through.
- Rollback sets the applicable mode to disabled and redeploys. Existing
  reminder rows and browser subscriptions remain removable; a later forward
  fix may resume only future eligible reminders and never replay missed ones.
- There is no new destructive operation. Disabling a browser remains direct
  and does not delete saved reminder data.

### Verification plan

- Unit-test disabled, manual Preview, and scheduled Production availability,
  including complete environment validation and mismatched VAPID keys.
- Integration-test one-per-owner first-pass fairness, spare-capacity fill,
  overlapping `SKIP LOCKED` claims, retry eligibility, and the global due-scan
  query/index on a disposable database with a top-of-hour synthetic backlog.
- Retain route tests for authorization, rate limiting, subscription ownership,
  read-only rejection, privacy-safe payloads, terminal subscription cleanup,
  and duplicate suppression.
- Exercise Account at desktop and 375 px for loading, manual Preview copy,
  scheduled opt-in, denied permission, enabled, offline, read-only, and cleanup
  recovery. Re-run task reminder add/edit/remove and current-state deep-link
  coverage.
- In Preview, use separate credentials, create a synthetic reminder, invoke
  the authorized endpoint manually, and verify browser display and
  click-through. Do not treat this as background scheduling evidence.
- In Production, verify the exact released SHA, registered one-minute cron,
  environment names without exposing values, successful content-free cron
  summaries, background delivery with the app closed, permission recovery,
  click-through, duplicate suppression, expiry cleanup, and service-worker
  update behavior on supported desktop and installed mobile PWA surfaces.

## Verification plan

- Unit-test exact and due-relative validation, due changes and removal of
  either due field,
  snooze/dismiss state transitions, timezone changes, spring gaps, fall
  ambiguity, rule versions, completion/Trash cancellation, recurring
  occurrence copies, eligible Undo Stop restoration, preservation of
  delivered/expired/other-reason reminders, entitlement suspension, and due
  independence.
- Integration-test owner isolation, scheduler locking, retry/deduplication,
  multiple subscriptions, expired endpoints, permission-independent saves,
  stale jobs, and privacy-safe payloads.
- Add Storybook interaction and accessibility coverage for unset, scheduled,
  notifications off, permission denied, unsupported, pending, error,
  delivered, read-only, narrow viewport, keyboard, and reduced motion.
- End-to-end test reminder add/change/remove, notification opt-in, denial,
  deep-link current state, completion and Trash cancellation, recurring
  occurrence, timezone travel, DST, offline/read-only, and focus preservation.
- Run supported-browser background delivery on desktop and installed mobile
  PWA where practical; record unsupported platforms rather than substituting
  an open-tab timer.
- Re-run capture, planned/due edits, Today/Upcoming/Overdue grouping, Account,
  service-worker update, subscription, and task-projection journeys.

## Background scheduling

Reviewed: 2026-12-07

The existing task reminder control, Account notification opt-in, service
worker, and notification click-through are the accepted patterns in ADR 0014
and ADR 0025. Calendar selection, manual retry, last-confirmed stale events,
and validated push hints follow ADR 0027 and the existing Calendar research.
Both flows have a zero-step delta. The scheduling decision happens after a
server-authoritative write or automatically in the background. There is no
change to focus, pointer or touch behavior, narrow viewports, reduced motion,
loading, empty, error, disabled, read-only, undo, or destructive states.

The reminder delivery tests exercise the worker's schedule-version check,
retries, Web Push receipts, and expiration. The Calendar service tests cover
selection, hint validation, leases, incremental reconciliation, watch renewal,
provider failures, and stale observations. Browser fixtures exercise the
reminder editor and Calendar Settings while using mock auth and providers.
Preview and the mock browser cannot prove automatic Production cron or
physical-device delivery.

Use the existing private Vercel Blob store for one wakeup record per job.
Vercel still invokes each job every minute. A current record with a future
deadline allows the authenticated invocation to finish before Postgres. Due
records, missing or unreadable records, and explicit key retirement continue
to the existing workers. Postgres owns due work, cancellation, retries, and
leases. Normal reminders and valid Calendar hints stay at minute cadence.
The owner accepted Postgres repair within ten minutes of the previous
snapshot when a wake signal is lost. A storage read outage falls back to one
ordinary sweep per cron invocation.

A database-only preflight still prevents suspension. Slowing all sweeps would
delay healthy minute-level reminders and Calendar recovery. A newly provisioned
queue would duplicate scheduling state and still require cross-store repair.

Compare database-path minutes and idle batches, first reminder claim and
push-service handoff lateness, and Calendar p95 freshness against the direct
sweep. Exercise overlapping workers, schedule changes, rollback, expired
leases, stale or lost wakeup signals, Calendar notification validation,
provider recovery, and retention. Use the existing browser, MCP, and worker
entrypoints.
