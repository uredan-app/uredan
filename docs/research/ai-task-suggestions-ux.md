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
