# AI task suggestions UX impact

Status: Accepted implementation brief

Reviewed: 2026-08-08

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
   in, retain no-content logging and bounded context, and omit both Gateway
   privacy filters. Chosen by the product owner as the least disruptive option.

The before/after step count remains zero for users who ignore suggestions and
unchanged for grouping. No visual, keyboard, touch, loading, empty, error,
read-only, destructive, or focus state changes. The data contract now states
explicitly that bounded task context may follow the provider's standard abuse-
monitoring retention terms, currently up to 30 days unless legally required
longer, but is not used for training by default. The relevant provider account
must not opt in to data sharing. Gateway and application prompt-content logging
remain disabled, telemetry remains content-free, and the rollout flag remains
the immediate rollback.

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
  `openai/gpt-5.6-luna`, the dedicated key and budgets are isolated, prompt
  content logging is disabled, the provider remains under its default API
  no-training policy without a data-sharing opt-in, and deployment scopes do
  not cross Production, Preview, and Development. Before enabling Production,
  run a structured-output smoke with synthetic task text only; if the OpenAI-
  only Luna route is unavailable, leave the flag off.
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
