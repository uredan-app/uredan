# AI task suggestions UX impact

Status: Accepted implementation brief

Reviewed: 2026-09-01

Decision: [ADR 0023](../adr/0023-ai-assisted-task-suggestions.md)

## User outcome and frequency

A signed-in user can ask for a plausible planned duration or matching existing
labels without leaving the property they are editing, and can start a
multi-task grouping flow with a concise editable parent title. Duration and
label help may be used several times a week; grouping-title help is occasional.

Entry remains the existing Planned time popover, Labels popover, and Group as
checklist dialog. Success means the proposal is understandable and editable,
the user deliberately applies or saves it, and the same manual flow remains
available when inference is slow, unavailable, disabled, or unwanted.

## Existing journey and regression surface

Today, a compact task row opens an anchored Planned time editor with presets
plus separate Hours and Minutes fields. The user enters a value and saves. The
existing Labels action opens an anchored searchable multi-select over the
active owner label catalog; each checkbox mutation saves immediately. Desktop
multi-selection exposes Group as checklist in the Base UI context menu, which
opens one focused dialog, requires a parent title, and then atomically creates
the parent/checklist while moving sources to recoverable Trash.

The standard manual flows are respectively two actions after opening a picker,
one action per label, and one title-plus-submit step after selecting Group as
checklist. Suggestions add no step unless invoked. The grouping dialog performs
one background suggestion while preserving the same required explicit submit.
Cancellation remains Escape or popover/dialog dismissal, and focus returns to
the existing trigger or selected task instance.

The adjacent regression surface is compact action-row width, picker focus,
custom duration validation, label search and individual rollback, long or
archived labels, grouping title validation, selection order, Trash disclosure,
offline and read-only state, duplicated task projections, owner/version
authority, request privacy, rate limits, MCP parity, mobile swipe/drag
exclusion, and provider failure.

The running authenticated Planner was available in Microsoft Edge on
2026-08-08 and confirmed the desktop compact Clock and Labels entry points plus
the existing task context menu. The provided 1280 px Planner capture also
confirmed that another card-level AI action would compete with the already
dense property row. Authenticated competitor workspaces were not available;
current official product documentation supplied the comparison evidence.

## Current pattern evidence

[Notion AI database Autofill](https://www.notion.com/help/autofill) was reviewed
on 2026-08-08. Its basic mode works from the current row/page, can tag or
categorize into Select or Multi-select properties, and may run manually. Notion
also recommends checking generated results for accuracy. Uredan adopts the
local-property insertion point and explicit review, but rejects automatic
create/edit triggers and workspace/web search.

[ClickUp AI Fields](https://help.clickup.com/hc/en-us/articles/18450100382871-What-are-AI-Fields)
was reviewed on 2026-08-08. It can estimate task size, categorize into existing
dropdown choices, and lets a user edit or regenerate generated results at the
field. Uredan adopts bounded field-specific output and editable results, but
rejects persistent AI fields, automatic refresh, bulk background generation,
and new task metadata.

[Microsoft Planner Agent](https://support.microsoft.com/en-us/planner/what-can-you-do-with-planner-agent-in-copilot)
was reviewed on 2026-08-08. It can draft tasks and expose interactive task
cards for review before creation, but routes the work through a separate agent
surface. Uredan adopts preview before mutation while rejecting a chat panel or
assistant destination for three narrow property decisions.

The accepted Uredan
[compact property](../adr/0017-expanded-completion-and-inline-task-properties.md),
[label action](../adr/0021-compact-task-label-actions-and-color-cues.md), and
[grouping](./task-consolidation-backlog-rollover-and-completion-history-ux.md)
research remains authoritative for picker placement, focus return, individual
label saves, and the final recoverable-destructive confirmation.

## Options and rejected alternatives

1. Add a planner header AI button or chat panel. Rejected because it introduces
   a destination and prompt-writing workflow for three field-sized decisions.
2. Add a Sparkles action to every task card. Rejected because it duplicates
   existing property entry points, adds action-row width, and does not reveal
   which property will change.
3. Automatically set time, labels, or the grouped parent without review.
   Rejected because estimates can be wrong, labels carry personal meaning, and
   grouping moves source tasks to Trash.
4. Put optional suggestions inside the existing duration and label pickers and
   prefill an editable grouping title without auto-submitting. Chosen because
   it preserves context, manual fallback, focus, and server-authoritative
   mutations.

### Production privacy amendment (2026-08-08)

The interaction, responsive, focus, manual-fallback, and mutation journeys
above remain unchanged. Production did reveal one narrower external-processing
choice: enforcing request-level Zero Data Retention left Luna with no eligible
provider route, and a follow-up canary with only the Gateway
`disallowPromptTraining` filter still returned two 503
`GatewayInternalServerError` responses. Both releases were rolled back before
normal availability.

Three integration options were reconsidered:

1. Keep either Gateway privacy filter and leave suggestions disabled. Rejected
   because both filters make the accepted Luna feature unavailable.
2. Keep the filters and change model families. Rejected because the accepted
   feature specifically selected Luna and a model change would require a new
   quality, latency, cost, and output-contract review.
3. Keep Luna and OpenAI-only routing, rely on the OpenAI API Platform default
   that inputs and outputs are not used for training unless explicitly opted
   in, retain content-free application and Gateway request-detail logging and
   bounded context, and omit both Gateway privacy filters. Chosen by the product
   owner as the least disruptive option.

The before/after step count remains zero for users who ignore suggestions and
unchanged for grouping. No visual, keyboard, touch, loading, empty, error,
read-only, destructive, or focus state changes. The data contract now states
explicitly that bounded task context may follow the provider's standard abuse-
monitoring retention terms, currently up to 30 days unless legally required
longer, but is not used for training by default. The relevant provider account
and the Uredan team must not opt in to data sharing. Application logs remain
content-free, and Gateway request-detail logs must continue to omit prompt and
response content while retaining only content-free operational metadata. The
rollout flag remains the immediate rollback.

### Google-origin disclosure and verification pause follow-up (2026-08-29)

Google's OAuth review required a second data-flow audit after the public notice
was expanded to identify recipients of Google user data. That audit found a
narrow but real derived-data path: an owner may explicitly create a Uredan task
from a Calendar event, copying the event title and planned date and, for a timed
event, planned start and duration. A later manual task suggestion can include
that title, and a later manual or automatic duration request can include the
copied title and planned-minute value, when present, among at most four relevant
history examples. Unlinking clears the current origin/source/event association
without clearing copied fields; disconnecting Calendar leaves the task and its
origin/source link intact; and duplicating it retains ordinary copied
title/date/duration fields while dropping origin and planned start. Checking
only a task's present origin would therefore not be a durable exclusion.

The user outcome is an accurate privacy boundary with no hidden transfer while
Google reviews it. Built-in task suggestions are therefore paused in
Production. This removes Suggest time, Suggest labels, grouping-title prefill,
automatic new-task duration, and its progress indicator through the existing
rollout-disabled state. Manual duration, label, and grouping flows remain
complete; Calendar read-only projections and explicit event-to-task capture
remain available. MCP is separately limited to the protected ChatGPT/Codex
owner cohort with the approved host account's model-improvement control off;
that narrow validation does not re-enable built-in suggestions. **Copy for
assistant**, **Open in Codex**, and their
device-local Settings controls are paused too because they can prepare the same
Google-derived task fields for a user-selected provider whose data-use settings
Uredan cannot enforce. Ordinary provider-neutral copy remains available. The
ordinary manual journey gains no step before or after these pauses.

The accepted Uredan research above was revalidated because this is an exact
rollback and disclosure extension of the existing property-level suggestion
pattern, not a materially new workflow. Its anchored controls, manual fallback,
absence while disabled, browser/MCP parity, and flag rollback behavior remain
the applicable current-product evidence. No recurring step, modal, destination,
command, or relocated capability is introduced.

Three options were reconsidered:

1. Tell the reviewer that Google-derived data does not reach AI providers.
   Rejected because the current manual and duration-history paths do not prove
   that claim.
2. Add a guard for tasks whose current origin is Google Calendar. Rejected as
   incomplete because unlinking clears that marker and copied or derived tasks
   would require a durable lineage rule.
3. Publish the bounded Vercel AI Gateway and OpenAI processing disclosure, keep
   the shared Production flag off, and fail closed every explicit external AI
   handoff during review. Chosen as the only immediately truthful, reversible
   option. Re-enabling requires either an accepted reviewer-visible disclosure
   and consent boundary for this bounded processing or a separately designed,
   fail-closed lineage exclusion that survives unlinking and propagation.

The pause adds no UI state. At 375 px through desktop widths, suggestion actions
and progress remain absent under the existing disabled state while the same
manual controls, touch targets, keyboard order, focus return, reduced-motion
behavior, empty/error handling, and read-only/offline behavior continue to
apply. No data is deleted and rollback is the same reversible environment flag.
The privacy notice names the gateway, sole downstream provider and model,
bounded fields and purposes, no-training position, logging boundary, and
possible abuse-monitoring retention without claiming Zero Data Retention.

Whole-journey verification for this follow-up must:

- test the public notice's named recipients, purposes, model, exclusions,
  no-training statement, and retention language;
- run the web format, type, test, and production-build gates plus architecture
  and MCP registry checks;
- release through the protected workflow and prove the exact deployed commit;
- verify the live privacy page and authenticated Production payload report
  `aiTaskSuggestionsEnabled: false` while Calendar remains enabled;
- verify production MCP and Settings authorize only the protected owner cohort,
  while public setup and every other host remain unavailable;
- verify task menus and task details omit **Copy for assistant** and **Open in
  Codex**, their side-effect helpers fail before preparation or transfer, the
  assistant-copy Settings controls are absent, and ordinary provider-neutral
  copy remains usable;
- confirm suggestion controls and automatic-duration progress are absent and
  ordinary manual task properties remain usable at narrow and desktop widths;
  and
- hold the Google reviewer reply until the public notice and disabled live
  state have both been read back from Production.

### Google approval and bounded restoration follow-up (2026-09-01)

Google approved OAuth app verification for project number `988200095692`
(project ID `uredan`) on 2026-08-31 for the read-only Calendar events scope.
This completes the external review condition recorded above, but it does not
show that task suggestions are configured, deployed, or enabled in Production.
The user outcome of the next rollout is only to restore the already accepted
optional suggestions after their independent operational gates pass.

This is an exact restoration of the existing Uredan pattern revalidated above,
not a materially new workflow. Placement remains inside Planned time and
Labels, with grouping-title prefill inside the existing dialog and automatic
duration inside canonical task creation. Users who ignore suggestions gain no
step, manual duration and label flows stay unchanged, grouping keeps the same
review-and-submit step, and automatic duration adds no capture step. No modal,
destination, command, recurring prompt, or card-level action is added.

Three options were reconsidered:

1. Keep suggestions disabled after approval. Rejected as a permanent outcome
   because it withholds an accepted capability after its disclosure gate has
   passed, while remaining the correct fail-closed state until rollout proof is
   complete.
2. Restore the existing controls behind their shared flag and dedicated key.
   Chosen because it preserves the researched insertion points, manual fallback,
   bounded provider contract, and one-step rollback.
3. Restore public MCP setup or explicit assistant handoffs at the same time.
   Rejected because those paths have separate consent, provider-setting,
   lineage, and rollout gates that Google approval does not satisfy.

The applicable states remain the accepted ones in this brief: at 375 px through
desktop widths, controls stay within their existing bounded surfaces and keep
44 px effective touch targets; grouping remains desktop-only. Keyboard order,
Escape behavior, focus return, grouping autofocus, and user-input-wins behavior
do not change. Loading disables only a duplicate suggestion request, keeps
manual fields and label choices usable, uses a polite live status, and avoids
motion-only feedback. Empty-label, unavailable-provider, validation, and
version-conflict results preserve the draft and complete manual fallback.
Suggestions remain absent while disabled, read-only, or offline. No suggestion
is destructive; applying one still uses the existing explicit, versioned
mutation. Rollback removes the flag or sets it to `false`, then verifies the
controls and automatic-duration progress are absent without deleting tasks,
preferences, Calendar data, or content-free accounting records.

Whole-journey verification for restoration must:

- revalidate the live privacy notice, approved Google project and exact scope,
  OpenAI-only route, no-training account setting, bounded budget, and a
  content-free synthetic Gateway request-detail readback;
- run the environment contract, architecture, MCP parity, format, lint,
  typecheck, focused unit and interaction tests, production builds, and narrow
  plus desktop browser checks on the exact reviewed commit;
- release a fresh staged deployment through the protected workflow and prove
  the promoted deployment and canonical alias use that exact commit;
- read the authenticated Production payload as
  `aiTaskSuggestionsEnabled: true`, then verify duration review-and-save,
  automatic duration and its bypasses, label application, grouping edit
  protection, manual fallback, read-only/offline absence, provider failure,
  keyboard/focus, touch, loading, and error behavior with synthetic task text;
- verify application telemetry and Gateway request details remain
  content-free; and
- exercise rollback through a fresh protected deployment and read back
  `aiTaskSuggestionsEnabled: false`, absent controls and progress, complete
  manual task properties, and unaffected Calendar behavior.

Production must not be described as enabled until the release and all live
readbacks above pass.

## Recommended integration and before/after steps

### Duration

Before: open Planned time -> choose a preset or enter Hours/Minutes -> Save.

After manual: unchanged. After suggestion: open Planned time -> Suggest time ->
review/edit the filled Hours/Minutes -> Save. Suggestion therefore adds one
optional action and performs no mutation by itself.

Place a quiet, borderless Sparkles icon action after the existing presets and
before the custom fields in both compact task controls and task details. Its
accessible name and tooltip are **Suggest time**; no visible AI text, border,
glow, or provider treatment is added. While loading, keep every manual field
enabled, swap only to the reduced-motion-safe progress icon, and update the
accessible name to **Suggesting time...**. A valid value fills the existing
draft and a polite status states the suggestion. Saving and clearing retain
their current paths.

### Labels

Before: open Labels -> search if needed -> toggle each label.

After manual: unchanged. After suggestion: open Labels -> Suggest labels ->
review the highlighted existing matches -> toggle any desired label. The model
cannot create, archive, recolor, or apply a label. Suggested labels stay in the
same searchable list and remain named; no color-only or second picker is added.

Use the same borderless Sparkles icon action in the compact Labels picker and
task details. Its accessible name and tooltip are **Suggest labels**; loading
uses **Suggesting labels...** without replacing, disabling, or shifting the
search, Create action, or label choices.

### Grouping title

Before: select tasks -> Group as checklist -> type parent title -> Create parent
task.

After: select tasks -> Group as checklist -> review/edit the suggested parent
title -> Create parent task. The step count is unchanged. The field receives
focus immediately and never becomes disabled while a title is requested. If
the user types first, a late suggestion is ignored. Failure leaves the empty or
user-entered title intact and does not add an error that blocks grouping.

## State, responsive, accessibility, and data contract

- **Desktop and mobile:** duration and labels reuse their current anchored,
  width-bounded surfaces and 44 px effective touch targets. Their shared
  borderless icon affordance appears inside both compact controls and task
  details, without adding a card action or changing page width. Grouping
  remains the existing bounded desktop/Tasks dialog; no mobile long-press menu
  is added.
- **Keyboard and focus:** suggestion actions follow the popover heading and
  existing presets/search in logical order. Status uses a polite live region
  without moving focus. Escape closes the existing surface and returns focus.
  The grouping input retains autofocus and user text always wins over a late
  response.
- **Touch and drag:** suggestion controls are ordinary no-drag/no-swipe form
  controls inside existing overlays. They add no task-card gesture target.
- **Reduced motion:** no special animation, shimmer, glow, or streaming text is
  introduced. Loading is a text/icon state using existing reduced-motion
  behavior.
- **Loading:** manual duration fields and label choices remain usable. A second
  suggestion request is disabled until the first settles. Closing a surface
  cancels or ignores the result.
- **Empty:** duration may be suggested from a non-empty canonical title. Labels
  offers no suggestion action when there are no active labels. Grouping already
  requires two loaded tasks.
- **Error:** use one quiet inline message such as **Suggestions are unavailable
  right now. You can still choose manually.** Keep the current draft and
  server-authoritative values. A grouping-title failure is non-blocking and
  leaves normal required-field validation.
- **Disabled/read-only/offline:** suggestions are absent when the rollout is
  disabled, the user cannot write, or the browser is offline. MCP read-only
  clients may request the read-only suggestion capability; browser UI does not
  imply a writable result when task mutation is unavailable.
- **Rollback and conflict:** suggestion has no optimistic layer to roll back.
  Applying a result uses existing versioned mutations and their isolated
  rollback. The server rejects stale task versions before sending content to
  the model.
- **Destructive:** no suggestion is destructive. Grouping remains one explicit
  submit after the dialog explains that sources move to recoverable Trash.
- **Privacy:** the browser sends task IDs and versions, never task content or a
  prompt. The owner-scoped server sends only the bounded fields defined in ADR
  0023 to the configured model. UI and API errors reveal no provider, key,
  prompt, completion, token count, or internal identifier.
- **Authority:** the server session derives owner, the application reads current
  owned tasks/labels, structured output is validated against exact bounds, and
  the user-approved existing mutation remains authoritative.

## Verification plan

- Unit-test structured duration bounds, existing-label-only results, grouping
  title length, stale/foreign IDs, duplicate task IDs, minimum and maximum
  grouping counts, prompt-context bounds, output rejection, rate limits,
  timeout, missing configuration, and content-free telemetry.
- Add application schema, manifest, browser route, MCP tool, and mock-adapter
  contract coverage for all three suggestion kinds.
- Add shared duration, label, and grouping Storybook interaction coverage for
  success, edit-before-response, user-input-wins, loading, unavailable,
  disabled, keyboard, reduced-motion, and narrow states.
- End-to-end test suggestion review and explicit application in Planner and
  Tasks, grouping submit/cancel, failure with complete manual fallback, focus
  return, read-only/offline absence, and no duplicate card-level control at 375,
  768, 1280, and 1440 px.
- Verify the current Gateway model list still contains
  `openai/gpt-6-luna`, the dedicated key and budgets are isolated, prompt
  and response content are absent from synthetic request-detail readback, the
  provider remains under its default API no-training policy without a
  data-sharing opt-in, and deployment scopes do not cross Production, Preview,
  and Development. Before enabling Production, run a structured-output smoke
  with synthetic task text only; if the OpenAI-only Luna route is unavailable,
  leave the flag off.
- Re-run existing duration, label, grouping, selection, task-details,
  drag/swipe, Trash, offline, Tasks, Planner, MCP parity, accessibility,
  architecture, format, lint, typecheck, unit, Storybook, build, and critical
  browser smoke gates.

## Available-label context clarification

Reviewed: 2026-08-08

Label suggestions must receive the owner's current bounded active-label
catalog in the model context so the model can choose useful existing values.
The application already owns the label read and opaque reference mapping; this
follow-up makes the adapter contract and prompt name the collection explicitly
as `availableLabels` and regression-tests the serialized Gateway prompt.

The entry point, step count, manual checkbox review, focus, responsive states,
loading, empty-label result, unavailable fallback, read-only/offline gating,
rollback, and explicit application remain unchanged. Database label IDs remain
outside the model context: only request-local opaque refs and bounded active
names are sent. No new capability, mutation, owner input, provider, retention,
or destructive behavior is introduced. Verification asserts exact active names
and opaque refs reach generation, archived labels and database IDs do not, and
provider output still resolves only to existing owner label IDs.

## Automatic new-task duration follow-up

Reviewed: 2026-08-16

### User outcome and frequency

Every ordinary new task that omits planned time can receive one useful estimate
without another capture action. The estimate uses the task text and, when
available, a few similar durations from the same owner's history. Success means
the created task appears through the existing flow with an editable duration,
an explicit duration is never replaced, and the owner can restore the prior
behavior from Planning settings.

### Existing journey and regression surface

The standard journey remains focus a contextual or global composer -> enter a
title and optional properties -> submit -> continue capture. The step-count
delta is zero and successful submission returns focus exactly as before. The
new server work is bounded inside the authoritative create request. Failure,
timeout, disabled rollout, or unavailable history still creates the task with
no duration.

The adjacent regression surface is contextual and global Quick Add, task-system
and legacy creation, MCP creation, offline outbox reconciliation, explicit
duration entry, duplicate/import/calendar/recurrence creation, idempotent
retries, task versions and sync revisions, rate limits, owner scoping, Settings
rollback, and provider latency. No new card, popover, modal, navigation item,
focus stop, gesture, or recurring prompt is introduced.

### Current pattern evidence

[Notion AI Autofill](https://www.notion.com/help/autofill) was revalidated on
2026-08-16. Basic Autofill can run on page creation or edits, uses the current
row/page rather than browsing the workspace, and supports leaving a property
alone when it is already filled. Uredan adopts the create trigger, blank-only
guard, and bounded local context while rejecting a configurable prompt,
workspace search, and automatic refresh after later edits.

[ClickUp AI Fields](https://help.clickup.com/hc/en-us/articles/18450100382871-What-are-AI-Fields)
was revalidated on 2026-08-16. Its AI fields can run automatically when tasks
are created, use task data and List context for sizing, and keep generated
results editable or regenerable. Uredan adopts automatic blank-field creation
and editable output while rejecting a persistent AI field, bulk generation,
periodic refresh, broad List context, and prompt customization.

The original Uredan suggestion research remains applicable for local property
ownership, provider-neutral treatment, manual duration editing, bounded errors,
and rollback. This follow-up intentionally changes its rejected automatic-
mutation option only for one nullable new-task duration under the explicit
product direction recorded in ADR 0023.

### Options and rejected alternatives

1. Keep duration suggestions only behind **Suggest time**. Rejected because it
   does not satisfy automatic estimation and adds an action to every use.
2. Infer duration in the browser after creation. Rejected because offline,
   browser, and MCP paths could diverge and provider secrets would not remain at
   the server boundary.
3. Run broad semantic search or send a large task-history window. Rejected
   because it increases latency, token cost, and privacy exposure for a small
   numeric decision.
4. Add one owner-level preference, select recent candidates locally by title
   similarity, send at most four bounded examples to the existing low-reasoning
   duration adapter, and fall back to an unset duration without failing create.
   Chosen because it preserves one canonical create path and keeps the request
   small and reversible.

### Recommended integration and before/after steps

Before: type a title -> optionally set duration -> submit.

After with an explicit duration or the preference disabled: unchanged. After
with no duration and the preference enabled: type a title -> submit -> receive
the created task with a server-selected duration when inference succeeds. The
user can open the existing duration picker to edit or clear it; there is no AI
badge or separate approval step.

Place **Set duration automatically for new tasks** in the existing Planning
settings card after planning increment. Describe that task text and a few
similar past estimates may be used and that the value remains editable. The
checkbox saves immediately. Pending disables only that checkbox; failure
restores its last confirmed value, keeps focus, and reports one adjacent error.

### State, responsive, accessibility, and data contract

- Desktop, 375 px mobile, touch, keyboard, focus, and reduced-motion behavior
  of every composer remains unchanged. The Settings row wraps, retains a 44 px
  effective checkbox target, and has a programmatically associated description.
- Loading uses the composer's existing submission state. A short server timeout
  bounds added latency; no AI-specific spinner, progress copy, or focus movement
  is introduced.
- Empty title remains invalid. No matching history is a valid empty-history
  state and lets the model use bounded current text only.
- Provider, configuration, history-read, output-validation, or conflict failure
  creates the task with no duration. The manual duration path remains complete;
  there is no destructive or optimistic rollback state.
- An explicit `plannedMinutes` value, including one staged offline, always wins.
  Duplicate, import, calendar-created, recurrence-materialized, and existing
  tasks are excluded. Offline null-duration creation may gain the authoritative
  value only when its queued create reaches the server.
- The preference is owner-scoped, defaults enabled, and has browser/MCP
  read-update parity under preference scopes. The server session derives the
  owner; clients never supply an owner or history examples.
- Candidate selection reads recent non-trashed owner tasks with durations,
  ranks title overlap locally, and includes at most four bounded title/minute
  pairs. The prompt excludes IDs, dates, Lists, labels, completion state,
  attachments, reminders, recurrence, comments, and unrelated task fields.
- The duration request uses no reasoning, no retry, at most 24 output tokens,
  and a bounded current-text/history payload. Application and Gateway logging
  stays content-free. The shared rollout flag and the owner preference are
  independent rollback controls.

### Verification plan

- Unit-test title-similarity ranking, history caps and bounds, explicit-duration
  bypass, disabled preference, no-history inference, structured-output limits,
  timeout/failure fallback, idempotent replay, and versioned sync output.
- Cover the additive profile migration, default-enabled preference, owner-
  scoped read/update, invalid input, Settings pending/success/failure rollback,
  and browser/MCP schema parity.
- Exercise contextual creation, Quick Add, MCP creation, and queued offline
  creation with and without an explicit duration; verify duplicate, import,
  calendar, recurrence, existing-task update, and manual **Suggest time** paths
  remain unchanged.
- Verify Planning settings at 375 px and 1280 px with pointer and keyboard,
  followed by format, architecture, MCP, database, lint, typecheck, unit,
  Storybook, build, and focused browser gates.

## Automatic duration progress follow-up

Reviewed: 2026-08-20

### User outcome and frequency

Every ordinary new task created while automatic duration is enabled now shows,
at the moment its card appears, that a planned time is being decided and where
that value will land. The outcome is a card whose leading timing row is stable
from the first frame instead of one that appears without a duration and reflows
a second later. This is seen on every ordinary capture, so it is the most
frequent surface touched by AI work in the product.

Success means the user can read the card immediately, can still choose a
duration manually while the estimate runs, and never sees a card that promises a
duration it does not get.

### Existing journey and regression surface

The current journey is unchanged: focus a composer, type a title, submit,
continue capturing. The step-count delta is zero and focus returns exactly as
before. The accepted 2026-08-16 follow-up deliberately added no loading
treatment because inference could legitimately produce nothing. Production use
showed the resulting card movement: the compact card renders with the duration
control collapsed into the hover-revealed action row, then re-renders with a
duration in the leading timing row once the authoritative task arrives, so the
title shifts down on the busiest surface in the product.

The adjacent regression surface is the compact timing row and its date, start
time, and checklist-total members; the collapsed action row that still owns a
truly unset duration; task-card geometry at 375 px; the duration popover and its
manual entry, presets, and **Suggest time** action; optimistic create rollback;
offline capture and queued replica creation; Tasks library cards; read-only and
mock previews; and the owner preference in Planning settings.

### Current pattern evidence

[Notion AI Autofill](https://www.notion.com/help/autofill) was revalidated on
2026-08-20. An autofilled property shows its generation state in the property's
own cell rather than in a separate panel, and the property remains editable.
Uredan adopts in-place progress at the exact property and rejects a separate
status surface.

[ClickUp AI Fields](https://help.clickup.com/hc/en-us/articles/18450100382871-What-are-AI-Fields)
was revalidated on 2026-08-20. A generating AI field shows a small progress
state in the field itself, keeps the field editable, and leaves the surrounding
task row unchanged. Uredan adopts the field-local indicator and editable
control, and continues to reject a persistent AI field, provider branding, and
bulk regeneration.

The accepted Uredan compact-property research remains authoritative for the
timing row, unset-control collapsing, and 44 px effective touch targets. This
follow-up is a narrow extension of that accepted pattern, so it updates this
document rather than adding a separate research file.

### Options and rejected alternatives

1. Keep the current behavior and let the duration appear when it arrives.
   Rejected because the card reflows on the most frequent surface and the user
   cannot tell whether a duration is coming.
2. Show a skeleton placeholder for the whole card until the duration resolves.
   Rejected because it hides the title the user just typed and makes the card
   unusable during the wait.
3. Optimistically render the fallback duration immediately and silently replace
   it with the estimate. Rejected because it shows a value the user did not
   choose as though it were settled, and a later replacement looks like data
   loss.
4. Render the real duration control immediately in the leading timing row with
   one quiet progress indicator, keep it operable, and resolve it from the
   authoritative task. Chosen because it keeps the card geometry stable, states
   what is happening at the exact property, and preserves the manual path.

Because option 4 promises a duration, the server no longer leaves the duration
unset when inference fails: it falls back to one hour. That guarantee is the
condition for showing the control at all, and is recorded in ADR 0023.

### Recommended integration and before/after steps

Before: submit a task -> card appears with no duration -> a duration may appear
in the timing row and shift the title.

After: submit a task -> card appears with the duration control already in the
timing row showing progress -> the control resolves in place to the estimate,
or to one hour when inference is unavailable. The step count is unchanged and
no new action, confirmation, or announcement interrupts capture.

The indicator is the shared `AiProgressIndicator` primitive in `@uredan/ui`: a
small reduced-motion-safe glyph with an accessible label and no provider
branding, reserved for bounded reasoning Uredan performs on the user's behalf so
later automatic properties reuse one visual language. The duration trigger keeps
its accessible name pattern and reports **Planned time for <task>: Estimating**
with `aria-busy`. Opening the picker during the wait shows one quiet status line
that choosing a value now keeps it.

### State, responsive, accessibility, and data contract

- **Desktop and mobile:** the duration control occupies its ordinary timing-row
  slot, so the card keeps the same height and the title never shifts when the
  value arrives. The trigger keeps a 44 px effective target at 375 px and 32 px
  on desktop, and the row still wraps without horizontal overflow.
- **Keyboard and touch:** the control stays focusable and operable during the
  wait; it is an ordinary popover trigger and adds no gesture target.
- **Reduced motion:** the shared glyph stops animating under
  `prefers-reduced-motion` and remains a static, labelled state.
- **Loading:** progress is browser-local presentation state. It starts only for
  an optimistic create with no supplied duration while the rollout, the owner
  preference, live mode, and the online transport all hold.
- **Resolution:** progress ends when the authoritative task carries a planned
  duration, when the user picks one manually, when creation fails and the
  optimistic card rolls back, or after a bounded 20-second wait so a dropped
  response cannot leave a card spinning.
- **Empty, error, disabled, read-only, offline, mock:** no indicator appears.
  An unset duration keeps its existing collapsed action-row affordance, and the
  manual path is unchanged in every one of these states.
- **Rollback:** the indicator has no optimistic value to roll back. A failed
  create removes both the card and its progress.
- **Data contract:** the browser receives only the owner preference flag with
  the authenticated planner payload. The duration itself is produced and stored
  by the server; no client supplies, requests, or caches the estimate.

### Verification plan

- Unit-test progress start, single-start idempotence, resolution from an
  authoritative duration, manual cancellation, missing-task tolerance, and
  bounded expiry.
- Unit-test the guaranteed server duration: validated estimate, provider
  failure fallback to one hour, and an update conflict that leaves creation
  untouched.
- Cover the owner preference in the authenticated planner payload, including
  the enabled default for an unset column.
- Add Storybook coverage for the pending duration trigger, the operable manual
  path during the wait, reduced motion, the shared indicator itself, and the
  card keeping one duration control in the timing row at 1280 px and 375 px.
- Re-run planner, Tasks, offline, and accessibility gates plus format,
  architecture, MCP, lint, typecheck, unit, and Storybook checks.

## 2026-10-03 remove the suggestion rollout switch

The product owner's restoration request removes the shared disabling flag.
Production's existing **Suggest time** control was observed live before the
change; this is availability simplification of the accepted pattern. The dedicated
server-only Gateway credential now determines adapter availability. Missing
credentials remain unavailable, while legacy false flag values are ignored.
Owner-scoped automatic-duration opt-out, offline/read-only absence, advisory
review, manual fallback, loading, focus, input-wins, and all bounded provider
controls remain as specified above. Standard-flow step delta is zero. Removing
the dedicated credential and releasing the reviewed SHA is the operational
rollback; the owner preference remains the personal rollback.

The complete restoration brief, rejected alternatives, affected states, and
whole-journey verification are recorded in
[Task AI action restoration](./task-context-menu-multi-select-ux.md#2026-10-03-restore-existing-task-ai-actions).
