# ADR 0023: AI-assisted task suggestions

- Status: Accepted
- Date: 2026-08-08
- Amended: 2026-08-16, 2026-08-20, 2026-08-29, 2026-09-01, and 2026-09-22
- Partially supersedes:
  [ADR 0013](./0013-personal-task-system-and-navigation.md) and
  [ADR 0014](./0014-advanced-personal-task-workflows.md)
- Extends:
  [ADR 0006](./0006-postgres-backed-rate-limits.md),
  [ADR 0012](./0012-mcp-first-application-access.md),
  [ADR 0017](./0017-expanded-completion-and-inline-task-properties.md), and
  [ADR 0021](./0021-compact-task-label-actions-and-color-cues.md)

## Context

Uredan already asks the user to estimate planned time, choose from their active
labels, and name the parent created when selected tasks are converted into a
checklist. These are small but repeated classification decisions. The confirmed
product direction is to offer bounded AI help for those decisions through
Vercel AI Gateway and OpenAI GPT-5.6 Luna while retaining the existing manual
flows.

The existing product contract excludes general AI features. A planner-wide
assistant, chat destination, automatic property mutation, or hidden background
classification would add a new mental model, expand the privacy surface, and
compete with the day-first Planner. The feature therefore requires a narrow
accepted exception with explicit authority, privacy, parity, failure, cost, and
rollback boundaries.

The interaction evidence and whole-journey regression plan are recorded in
[AI task suggestions UX](../research/ai-task-suggestions-ux.md).

## Decision

Uredan accepts one optional, owner-scoped `tasks.suggest` application
capability with three versioned suggestion kinds:

- **duration** reads one current task and proposes one bounded planned-minute
  value;
- **labels** reads one current task and the owner's active label catalog and
  proposes at most three existing label IDs; and
- **grouping title** reads an ordered selection of two to 100 current tasks and
  proposes one parent title.

Suggestions are advisory. A response never updates a task, creates a label,
groups tasks, or moves a source task to Trash. The user still activates the
existing save, label toggle, or grouping submit action. A stale or failed
suggestion leaves the current server-authoritative task state and every manual
control unchanged.

### Interaction boundary

Duration and label suggestions live inside their existing anchored property
surfaces. They do not add another compact task-card control. Duration fills the
existing Hours and Minutes draft and requires Save. Labels identify existing
choices in the current searchable picker and require the user to toggle each
choice. No active labels means there is nothing to suggest.

Opening the already accepted Group as checklist dialog requests a title in the
background and may prefill its required input. The input remains editable and
available immediately; a late response never overwrites user-entered text.
Grouping still requires the explicit Create parent task submit that states the
recoverable Trash consequence.

No chat UI, planner header action, top-level destination, recurring prompt, or
provider-branded visual treatment is added. Apart from the bounded automatic
duration amendment below, suggestions remain user-requested and advisory.
Suggestions remain absent while offline, read-only, or disabled by rollout
configuration.

#### Automatic new-task duration amendment (2026-08-16)

When the owner-level **Set duration automatically for new tasks** preference is
enabled, ordinary task creation may fill one otherwise-null planned duration as
part of the authoritative create result. The preference defaults to enabled and
lives in existing Planning settings with browser and MCP read/update parity. An
explicit duration always wins, and disabling the preference prevents inference
for subsequent tasks without changing existing tasks.

Automatic duration uses the new task's bounded title and notes plus at most four
locally selected examples from the owner's recent non-trashed tasks that already
have planned durations. The application selects examples by title similarity;
the model receives only each bounded example title and planned-minute value. It
does not receive IDs, dates, completion state, Lists, labels, or unrelated task
fields. If no useful lexical match exists, the request uses the new task text
without history examples.

The duration request uses the existing reviewed Luna model and dedicated key,
but has a smaller request budget: no reasoning, no retry, a 24-token structured
output ceiling, a short timeout, and a bounded prompt context. Provider failure,
timeout, missing configuration, invalid output, or an update conflict never
fails task creation; the new task remains valid with no planned duration and the
manual duration control remains complete. Offline creation keeps the local
duration unset until server acknowledgement; successful reconciliation may add
the server-authoritative estimate. No label, grouping, existing-task, recurring-
task, calendar-created-task, duplicate, or imported-task duration is changed by
this amendment.

#### Guaranteed duration and visible progress amendment (2026-08-20)

The 2026-08-16 amendment left a new task without a planned duration whenever
inference failed, so a card could appear with no duration, briefly gain one, or
never gain one. The product owner accepted one narrower rule instead: while the
preference is enabled and the suggestion adapter is configured, ordinary task
creation always resolves to a planned duration. A validated estimate wins;
provider failure, timeout, or invalid output falls back to
`AUTOMATIC_DURATION_FALLBACK_MINUTES` (60). An update conflict still leaves the
created task untouched, and an unconfigured adapter or disabled preference keeps
the previous no-inference behavior with no duration and no progress indicator.

Because the outcome is now guaranteed, the new card shows its duration control
immediately in the leading timing row with one quiet, reduced-motion-safe
progress indicator instead of appearing without a duration and shifting when one
arrives. The indicator is a shared presentation primitive reserved for bounded
reasoning that Uredan performs on the user's behalf, so later automatic
properties reuse it rather than adding a second visual language. It carries no
provider branding, no percentage, and no new action. The control remains
operable throughout: a duration the user picks while the estimate is running
wins and ends the indicator. Progress is browser-local presentation state, ends
when the authoritative task carries a duration, and expires after a bounded wait
so a dropped response cannot leave a card spinning. It never appears while
offline, read-only, in mock mode, or when the rollout or preference is off.

### Application and transport boundary

`@uredan/application` owns validation, owner-scoped reads, prompt-ready bounded
context, result validation, and stable errors. Browser and MCP adapters expose
the same capability and schema in the same change. Inputs contain only a
suggestion kind plus task IDs and current versions; no client supplies titles,
notes, label names, owner IDs, prompts, model settings, or arbitrary output
schemas.

The application calls an injected task-suggestion port. The production adapter
uses Vercel AI Gateway with the exact reviewed model ID
`openai/gpt-6-luna`; deterministic mock adapters serve tests. The model ID,
system instruction, schemas, output bounds, provider route, and timeouts are
server-owned. Changing to another model family or using general chat requires a
separate reviewed configuration and, when behavior changes materially, a new
decision.

The MCP tool uses `tasks:read` because it only reads owner data and returns a
proposal. It does not inherit mutation authority. Read-only entitlement may
request suggestions; offline browser state may not, because Gateway inference
is server-only.

#### GPT-6 Luna model amendment (2026-09-22)

The product owner chose to move the reviewed model from `openai/gpt-5.6-luna`
to its GPT-6 successor, `openai/gpt-6-luna`. It is the same efficient Luna tier
from the same provider, so the Gateway-to-OpenAI-only route, system
instructions, structured-output schemas, output bounds, timeouts, dedicated key,
budgets, tags, and pseudonymous user remain unchanged. On 2026-09-22 the public
Gateway model catalog listed `openai/gpt-6-luna` with one `openai` endpoint that
supports `response_format` and `structured_outputs`. Its listed base price of
USD 0.10 input and USD 0.50 output per million tokens is below the previous
USD 0.20 and USD 1.20, so the existing budget ceiling remains conservative.

No interaction, capability, schema, MCP, or data-minimization behavior changes.
The privacy notice names the new model ID. The rollout gate below still
applies: before or immediately after enabling the new model in Production, run
the structured-output smoke with synthetic task text only. If the OpenAI-only
GPT-6 Luna route fails, leave the flag off or revert this model ID; the manual
flows remain complete.

### Privacy, security, and cost controls

#### No-training policy amendment (2026-08-08)

The accepted production policy relies on the OpenAI API Platform default that
inputs and outputs are not used to train or improve models unless the customer
explicitly opts in. The Gateway request restricts routing to OpenAI but does
not set either `zeroDataRetention` or `disallowPromptTraining`. Production
canaries proved that Luna had no usable route when either additional Gateway
filter was enforced: ZDR returned no eligible provider, and the follow-up
no-training-only canary returned two `GatewayInternalServerError` failures.
Both canaries were rolled back before normal availability.

The product owner explicitly chose to keep Luna and restore the feature under
the provider's default API no-training policy instead of leaving suggestions
disabled or changing model families. This permits task-suggestion context to
be retained under the provider's standard abuse-monitoring terms, currently up
to 30 days unless longer retention is legally required. It does not permit an
opt-in to training, application prompt-content logging, broader task context,
or content-bearing telemetry. Vercel AI Gateway does not store prompt content
in the team's request-detail logs; those logs retain only content-free routing,
usage, latency, tag, and pseudonymous-user metadata. Adding a verified Gateway
no-training or ZDR route later remains a compatible privacy hardening change.

#### Google-derived task-data amendment (2026-08-29)

A Google OAuth verification audit established that an explicitly created
Calendar task can carry a copied event title and derived planned-duration
minutes into the suggestion surface. Its title may be sent in a later manual
duration, label, or grouping-title request, and its title and planned-minute
value may be selected as one of the bounded recent-duration examples for a
later manual or automatic duration request. The current Calendar origin is not
a durable classification because unlinking deliberately clears it.

The built-in provider chain is Vercel AI Gateway to OpenAI only, using
`openai/gpt-6-luna`. No other gateway, downstream model provider,
self-hosted model, or offline model is part of this capability. The no-training
and retention boundary remains the one above: Uredan's team data-sharing
preference is off, Vercel AI Gateway request-detail logs do not store prompt
content, OpenAI's default API policy does not use inputs or outputs for training
unless the API customer explicitly opts in, and standard OpenAI abuse-monitoring
retention of up to 30 days may apply. This amendment does not claim Zero Data
Retention or either unavailable Gateway privacy filter.

Google approved the OAuth app verification request for project number
`988200095692` (project ID `uredan`) on 2026-08-31 for
`https://www.googleapis.com/auth/calendar.events.readonly`. The approved public
notice names this provider chain, purpose, fields, exclusions, retention, and
no-training position. That approval satisfies the external-review condition
for this bounded path; it does not prove that task suggestions are configured,
deployed, or enabled in Production. Production remains eligible for a separate
fail-closed rollout only after the release and readback gates below pass. Any
new Google scope or OAuth consent-screen change requires a fresh verification
decision before the affected data path is enabled.

The model receives only the minimum context for the selected kind:

- duration and labels receive the task title plus a bounded prefix of notes;
- every duration request, manual or automatic, may additionally receive at most
  four bounded titles and planned-minute values selected from the owner's recent
  non-trashed task history as described above;
- labels additionally receive active label names represented by request-local
  opaque references rather than database IDs; and
- grouping receives only the ordered source titles.

Email, owner ID, task IDs, label IDs, dates, Lists, reminders, recurrence,
comments, attachments, completion state, and unrelated tasks are excluded.
Application and Gateway logs must not contain prompt or completion content.
Uredan sends only a one-way owner pseudonym for abuse controls and content-free
tags for environment, feature, and suggestion kind.

The production adapter uses a dedicated AI Gateway project key stored in the
server-only `UREDAN_TASK_SUGGESTIONS_AI_GATEWAY_API_KEY` environment variable.
It must not reuse a future chat key. Development, Preview, and Production
credentials remain independently scoped, and the key is never exposed through
`NEXT_PUBLIC_`, logs, API responses, source, or MCP output. Gateway account
request-detail readback must contain no prompt or response content and only
content-free operational metadata. Each request restricts providers to OpenAI
for this model, and the dedicated Gateway key has a bounded budget.

Existing Postgres-backed owner rate limiting runs before Gateway work. Inputs,
outputs, and generations are bounded; calls time out; HTTP 402, 429, provider
failure, invalid structured output, and missing configuration become one stable
temporarily-unavailable result. If operational usage records are enabled, they
retain only request ID, suggestion kind, model identifier, token counts,
latency, outcome, and a one-way owner pseudonym. They contain no task or label
content.

### Rollout and rollback

`UREDAN_AI_TASK_SUGGESTIONS_ENABLED` gates browser entry points and the
production adapter. The MCP capability remains schema-registered for parity
and returns the same stable unavailable result while the adapter is disabled.
Partial configuration fails closed. The initial rollout remains off until the
dedicated Gateway key, content-free request-detail readback, provider
restriction, budget, preview smoke, rate-limit behavior, and production
environment isolation are verified.

Google's 2026-08-31 approval removes the verification-only prohibition on a
Production `true` value. It does not change the hosted value or count as
release evidence. Before Production is reported enabled, operators must:

1. revalidate the approved public disclosure, exact Google scope, OpenAI-only
   route, no-training account setting, bounded budget, and content-free
   synthetic Gateway request-detail readback;
2. configure the dedicated Production key and flag without printing either
   value, then create a fresh staged deployment of the exact reviewed `main`
   SHA so the protected environment audit and release gates evaluate that
   configuration;
3. verify the promoted deployment and canonical alias resolve to that SHA,
   then read the authenticated Production payload as
   `aiTaskSuggestionsEnabled: true` and exercise duration, labels, grouping,
   automatic-duration bypass, manual fallback, read-only/offline absence, and
   provider-failure behavior with synthetic task text; and
4. read back content-free application telemetry and Gateway request details
   without prompt or response content.

Until every item passes, Production enablement remains unconfirmed. A hosted
configuration edit or approval email alone must never be described as a live
release.

Rollback removes the flag or sets it to `false`, creates and promotes a fresh
exact-SHA deployment under the same protected workflow, and reads back
`aiTaskSuggestionsEnabled: false` plus absent suggestion controls and progress.
That rollback also removes the fallback duration and progress indicator while
Calendar and manual duration, label, and grouping flows remain complete.
Owners may independently disable automatic new-task duration in Planning
settings. The preference adds one backward-compatible profile column whose
default is enabled; rollback may leave that inert value in place. Content-free
usage records may remain for operational accounting.

## Consequences

- Three small decisions gain optional assistance without introducing a general
  assistant or changing the day-first information architecture.
- New tasks without an explicit duration always receive one editable duration
  while the rollout and preference are enabled, and the card shows that work in
  place instead of shifting when the value arrives. An owner-level preference
  restores the prior no-inference behavior.
- Users review every proposal before any canonical mutation.
- Task titles, bounded notes, and active label names become a new explicitly
  limited external-processing surface.
- Browser/MCP parity, stable schemas, rate limiting, configuration isolation,
  and content-free observability add implementation and release gates.
- General chat, autonomous planning, new-label creation, background
  classification, and provider switching remain outside the accepted scope.
