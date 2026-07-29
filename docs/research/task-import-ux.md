# Task import UX impact

Status: implementation gate

Reviewed: 2026-07-29

Decision: [ADR 0014](../adr/0014-advanced-personal-task-workflows.md)

## User outcome and frequency

The user can migrate a bounded task collection into Uredan, inspect exactly how
it will map, correct blocking problems, and commit once without duplicate or
partial data. Import is a rare onboarding or migration action, not a routine
task workflow.

Entry is a secondary **Import** action inside Tasks. Success means the user
chooses a generic CSV, documented Uredan CSV, or Todoist export file, reviews any
generic column mapping, receives a complete preview before any task is visible,
commits one owner-scoped batch idempotently, and can undo the batch without
affecting pre-existing content.

## Existing journey and regression surface

Uredan has no import route, upload boundary, staging records, source mapping,
preview, import history, or batch rollback. Tasks can be created one at a time
through server-validated, owner-scoped flows. Lists, due dates, recurrence,
checklists, labels, Trash, and idempotent create each have independent
contracts that import must not bypass.

Import adds no step to Planner, Tasks browsing, or Quick Add. Adjacent
regressions include authentication and entitlement, file privacy, rate and
size limits, timezone/date parsing, List/label uniqueness, task ordering,
completed history, recurrence/reminders, checklist limits, Trash, search
indexes, pagination, concurrent retry, logs, and MCP parity.

Expiry cleanup is a system-owned extension of the existing staging contract.
It adds no route, control, dialog, focus stop, touch target, keyboard command,
or recurring user step. The least disruptive integration is a bounded daily
cleanup plus owner-scoped cleanup when a later import preview or status read
observes expired staging. An expired preview is no longer committable and its
batch history remains readable as cancelled after cleanup.

The current task-library and mutation guidance supplied the Uredan baseline.
There is no live importer to inspect. Implementation must test realistic
synthetic exports; production Todoist credentials or user files are neither
needed nor permitted in previews or tests.

The recurrence and reminder rollback extension was revalidated on 2026-07-29
against this accepted Preview-and-Undo pattern and the one-active-occurrence
contract in the recurrence brief. No additional product research would change
the integration: a completed row with a recurrence rule is an ambiguous source
state that belongs in the existing row-level Preview validation, while Undo
must use the existing transactional recurrence and reminder lifecycle rules
before moving the imported task to Trash. This adds no route, control, dialog,
focus stop, touch target, keyboard command, or standard-flow step.

## Current pattern evidence

[Todoist's CSV import/export guide](https://www.todoist.com/help/articles/import-or-export-a-project-as-a-csv-file-in-todoist-YC8YvN)
was reviewed on 2026-07-29. It documents a defined file shape and maps task
attributes, but imports immediately and states that there is no direct Undo.
Uredan should accept the useful portable export while improving preview and
rollback.

[Things' migration guide](https://culturedcode.com/things/support/articles/2803555/)
was reviewed on 2026-07-29. It separates full migration from individual
capture, offers a Todoist-specific importer, and warns users to consider a
smaller clean start before bringing in a whole database.

[TickTick's backup and import guide](https://help.ticktick.com/articles/7055781405648748544)
was reviewed on 2026-07-29. It places third-party file import in settings and
supports source-specific migration rather than pretending every format has the
same semantics.

[ClickUp's Spreadsheet Importer guide](https://help.clickup.com/hc/en-us/articles/6310834724247-Use-the-Spreadsheets-Importer)
was reviewed on 2026-07-29. It requires a task-name mapping, shows source
samples beside field choices, permits ignored columns, and asks the user to
review automatic matches before continuing.
[Asana's advanced CSV import guide](https://help.asana.com/s/article/advanced-csv-import-options)
was reviewed on 2026-07-29. It exposes field mapping and ignored columns before
records are created, while keeping a preview available for correction.

Uredan adopts explicit source selection, bounded generic field mapping with one
required Title column, and a rare secondary route. It adds mandatory preview,
stable warnings for populated ignored columns, idempotent commit, and batch
Undo. It does not add Todoist OAuth, ongoing sync, calendar import, arbitrary
archive formats, custom fields, or AI-inferred mappings.

## Options and rejected alternatives

1. **Import immediately after file selection.** Rejected because ambiguous
   dates, hierarchy, duplicates, and unsupported fields would become product
   data before review.
2. **Connect to Todoist and continuously sync.** Rejected because credentials,
   bidirectional conflicts, provider availability, and integration semantics
   are outside the accepted one-time migration.
3. **Parse entirely in the browser and send normal create requests.** Rejected
   because boundary validation, atomicity, ownership, rate limits, and retry
   would diverge from other adapters.
4. **Stage server-side, preview a normalized batch, then commit once.**
   Selected. It makes mapping reviewable and allows atomic visibility,
   idempotency, and rollback.
5. **Accept generic CSV only when its headings match Uredan's template.**
   Rejected because that is a fixed schema, not the confirmed column-mapping
   workflow, and it forces users to edit source files before review.
6. **Inspect one generic CSV locally, suggest deterministic heading matches,
   and require the user to review a unique source-column-to-Uredan-field map.**
   Selected. Title is the only required destination field. Every populated
   ignored column remains visible as a row warning, and the reviewed mapping
   participates in the source fingerprint.
7. **Attach an active recurrence series to an imported completed task.**
   Rejected because the series would claim that a completed task is its one
   active occurrence, and generating a replacement during import would invent
   work the user did not preview.
8. **Block completed recurring rows in Preview and unwind task-owned lifecycle
   state during Undo.** Selected. The existing row error explains the source
   conflict before commit; rollback stops and detaches recurrence, cancels a
   pending reminder, and then trashes the task in the same owner transaction.
9. **Reuse the same idempotency key before and after edited-task
   confirmation.** Rejected because confirmation changes the destructive
   request and the provider-neutral mutation receipt correctly rejects one key
   used for two payloads.
10. **Keep one stable probe key and mint one stable confirmed-rollback key.**
    Selected. A retry of either request reuses its own key; advancing
    `confirmEditedTasks` from false to true requires the new key in browser and
    MCP adapters.

## Recommended integration and before/after steps

Tasks local navigation exposes **Import tasks** as a secondary action. It opens
a dedicated route with three labelled stages: Choose file, Review, Result.
This rare bounded workflow may prevent progression on invalid data, but it does
not use a recurring standard-flow modal or add top-level navigation.

Choose file accepts one generic CSV, one documented Uredan CSV, or one or more
Todoist project CSV exports, up to 10 MiB and 5,000 task rows per batch.
Generic CSV adds an in-page **Map CSV columns** step: Uredan suggests only
deterministic allowlisted heading aliases, shows one source example beside
every choice, requires one unique Title mapping, and lets the user ignore other
columns. Ignored populated values become Preview warnings rather than
disappearing. The normalized preview request is additionally capped at 4 MiB
so it remains below the production function payload boundary; a larger mapped
preview fails locally and asks the user to split the import before any network
request. The route links a downloadable Uredan template and field documentation.
Drag and drop is optional; a native file input is always present for keyboard
and assistive technology.

Preview is generated by the authoritative application service and shows:

- source row, title, target List/Braindump, planned/Backlog placement, due
  values, completion, priority, duration, labels, and checklist count;
- each new or matched List and label;
- supported recurrence mapped to a Uredan rule;
- a blocking row error when a source marks the same task completed and
  recurring, because Uredan cannot preserve both states without inventing a next
  occurrence;
- blocking errors, non-blocking warnings, and unsupported fields;
- exact totals and an optional filter for rows needing attention.

Todoist projects map to one-level Uredan Lists. Sections do not create hierarchy;
they are preserved as a source heading in Notes when useful. Direct child tasks
may preview as checklist items; deeper hierarchy is flattened into explicit
note text or rejected when mapping would be ambiguous. Dates and recurrence are
accepted only when deterministic for the chosen source locale and saved Uredan
timezone. Reminders, attachments, comments, collaborators, and unsupported
rules are never silently invented or dropped; Preview names their outcome.
Assignees and source owners are never mapped. HTML, source URLs, and attachment
content remain ignored source fields unless a future accepted contract adds
dedicated validation; ordinary text fields are stored and rendered as escaped
text, not trusted markup or links.

Commit requires one **Import _n_ tasks** action after zero blocking errors.
Result links to an import-filtered Tasks view and offers **Undo import**.

Step counts:

| Journey                            | Before | After |    Delta |
| ---------------------------------- | -----: | ----: | -------: |
| Standard task capture              |      2 |     2 |        0 |
| Open Import from Tasks             |    N/A |     2 |      new |
| Choose file and reach Preview      |    N/A |     1 |      new |
| Map generic CSV and reach Preview  |    N/A |     2 |      new |
| Commit a valid reviewed batch      |    N/A |     1 |      new |
| Correct one mapping in Preview     |    N/A |     2 | optional |
| Undo unchanged imported batch      |    N/A |     1 |      new |
| Undo batch containing edited tasks |    N/A |     2 |      new |

Cancel before commit discards staging and returns to the prior Tasks view with
focus on Import tasks. Browser Back restores the last safe stage but never
replays commit. After success, refresh or Back shows the same batch result
instead of submitting again.

## State, responsive, accessibility, and data contract

| Concern            | Required behavior                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Loading/parsing    | Show stage, filename, bounded progress, and Cancel. Never display an indeterminate full-app spinner or expose partial product records.                                                                                                                                                                                                                                                           |
| Empty              | Choose file explains accepted sources, limits, and template. A zero-task file is a blocking error, not a successful empty import.                                                                                                                                                                                                                                                                |
| Validation         | Row errors name source row, field, value category, and correction. A completed recurring row is blocking rather than becoming an invalid active occurrence. Preserve all safe mappings while a blocking row is fixed or excluded.                                                                                                                                                                |
| Error              | Upload, parse, preview, commit, and rollback errors are distinct. A commit failure summarizes the publish phase, source, and bounded task count without task content, states that partial publication is impossible, and offers status refresh plus Retry. Keep the staged batch for Retry when safe; never retry commit with a new key.                                                         |
| Duplicate/retry    | Re-upload identifies a prior file fingerprint and result. Commit is disabled while a request is pending; a restored server-held `committing` batch exposes status refresh and Retry with its original batch and idempotency key, including after reload. Undo probe retries reuse their probe key; confirming edited-task deletion mints a distinct key and reuses it for every confirmed retry. |
| Disabled/read-only | Import remains discoverable but cannot upload or commit without write entitlement. Existing result history remains readable.                                                                                                                                                                                                                                                                     |
| Rollback           | Failed commit exposes no partial records. Undo first stops/detaches recurrence and cancels pending reminders, then moves batch tasks to Trash in the same owner transaction; it archives only unused batch-created metadata, and edited tasks are previewed.                                                                                                                                     |
| Destructive        | Cancel before commit is direct. Excluding rows is reversible in Preview. Undo with post-import edits requires one named scope confirmation.                                                                                                                                                                                                                                                      |
| Desktop            | Use a readable dedicated route, sticky stage actions, and a labelled scroll region for wide preview data.                                                                                                                                                                                                                                                                                        |
| Mobile/touch       | Replace wide table with expandable row summaries, 44 px controls, safe-area actions, and no horizontal page overflow.                                                                                                                                                                                                                                                                            |
| Keyboard/focus     | Native file input; labelled native mapping selects; logical stage headings; page status focus after pagination; error-summary links to rows; focus on first blocking error; and result focus on View imported tasks.                                                                                                                                                                             |
| Reduced motion     | Progress and stage changes use text/value updates without decorative transitions.                                                                                                                                                                                                                                                                                                                |
| Offline            | Import is unavailable offline because parsing, ownership, preview authority, and atomic commit require the server.                                                                                                                                                                                                                                                                               |

Staging is owner-scoped, encrypted at rest through existing database controls,
and bounded by file size/row count. Commit eligibility ends at the stored
expiry, currently 23 hours after staging. Uploaded bytes and normalized rows
are deleted on cancellation, successful commit, or after an expired preview is
observed by a later owner-scoped import operation or the protected once-daily
cleanup. Physical deletion is therefore not an exact wall-clock 24-hour
guarantee: it normally occurs by the next successful daily run, but scheduler
delay, an unsuccessful invocation, or a bounded backlog can extend that
interval. Filenames are sanitized for display. Titles, Notes, labels,
checklist text, uploaded rows, and source identifiers never enter logs or
analytics.

Every batch stores source type, normalized fingerprint, mapping version, saved
timezone, row identities, owner, status, and idempotency key. A generic
fingerprint binds the file digest to the stable reviewed column map, so the
same bytes with a different mapping form a different explicit preview. A
unique owner, source fingerprint, and mapping-version key detects replay
without treating same-title tasks as duplicates. Preview and commit share the
same immutable normalized rows; editing a mapping creates a new preview.

Commit validates entitlement and every target again. Imported records remain
hidden by batch status until all bounded writes succeed, then publish together.
On failure, the transaction or compensating cleanup removes every staged
record before returning an error. Search and smart-view indexes cannot reveal a
partial batch.

Undo records imported IDs and initial versions. Unchanged tasks move to Trash;
tasks edited after import are listed before confirmation. Lists and labels
created by the batch are archived only when no non-batch task uses them.
Pre-existing matched entities are never archived or renamed.

Import is intentionally not a round-trip format. Uredan does not export Todoist
files, preserve unsupported provider fields, recreate source hierarchy or
collaboration, or promise that a later Uredan export can reconstruct the original
CSV. Portable export remains owned by issue #23; Import documents every lossy
or unsupported field before commit instead of treating it as export state.

Label usage is owner-scoped and counts assignments joined to tasks that are not
in Trash. Assignments retained on imported tasks just moved to Trash do not
keep a batch-created label active; a completed but non-trashed task still
counts as use. The usage check and versioned archive share the rollback
transaction.

Task version is not the sole lifecycle authority: recurrence and reminder
records have independent versions. During Undo, the server locks the owner,
loads those current records, applies the canonical stop/detach and cancellation
transitions, and trashes the task in the same transaction. A failure rolls back
all three effects. The stopped series preserves history but can no longer
materialize work; a pending reminder cannot remain scheduled for the trashed
task. Replaying the import rollback returns the stored batch result and does not
repeat lifecycle effects.

Provider-neutral capabilities expose import preview, mapping update, commit,
status, and rollback over the same normalized source contract. Browser file
selection and CSV parsing are adapter details; MCP provides the same bounded
normalized candidate rows and cannot bypass Preview or commit idempotency. A
caller that receives `needs_confirmation` must send `confirmEditedTasks: true`
with a new idempotency key and then reuse that confirmed key for timeouts or
retries; reusing the probe key with the changed payload is a replay conflict.

## Verification plan

- Unit-test CSV quoting/encoding, generic inspection and unique column mapping,
  required Title, populated ignored-column warnings, Uredan and Todoist
  detection, limits, locale dates, timezone mapping, List/label matching,
  hierarchy/checklist mapping, recurrence rules, completed-recurrence
  rejection, mapping-bound fingerprints, preview versions, and Undo scope.
- Integration-test owner isolation, malformed and hostile files, entitlement,
  staging expiry, bounded oldest-first cleanup, expired versus unexpired
  previews, repeat cleanup, commit-versus-cleanup state/version races, atomic
  visibility, timeout retry, concurrent duplicate commit, rollback cleanup,
  recurrence stop/detach and reminder cancellation in the rollback transaction,
  unused-label archival versus active-task retention, edited-task Undo,
  probe-to-confirmed idempotency-key advancement, replay, and log redaction.
- Route-test missing, incorrect, and valid `CRON_SECRET` authorization. Return
  content-free counts only and keep import payloads, source identifiers, and
  owner identifiers out of cleanup logs and responses.

The 4 MiB normalized-request and mapped-response limits leave headroom beneath
Vercel Functions' 4.5 MB request and response payload limits for command
metadata and JSON encoding. They do not reduce the 10 MiB selected-source limit
when unsupported source columns normalize to a smaller preview. Browser and MCP
adapters enforce the same normalized request bound, and the authoritative
preview builder rejects an expanded response before application persistence.

- Add Storybook interaction and accessibility coverage for choose, parsing,
  valid preview, row errors/warnings, filters, duplicate file, commit pending,
  commit failure, result, rollback exceptions, read-only, narrow mobile,
  keyboard, and reduced motion.
- End-to-end test desktop and 375 px generic mapping, Uredan CSV, and synthetic
  Todoist files, error correction/exclusion, Back/refresh, idempotent retry,
  result filters, Undo, Lists/labels/checklists/recurrence mapping, and exact
  focus.
- Re-run normal capture, task-library search/filter/pagination, smart views,
  Lists, labels, recurring tasks, reminders, Trash/Restore, entitlement,
  offline state, and owner-security journeys after a large successful import.

## Narrow extension: stage focus and semantic appearance

### User outcome and frequency

Each rare Import transition should announce the new local context without
returning keyboard focus to the generic page title. Preview pagination should
announce the selected page, and a successful commit should leave focus on
**View tasks**, the safe continuation action. Every stage must remain legible
in the saved light or dark appearance.

### Existing journey and regression surface

The accepted Import journey already defines stage headings, exact row-error
focus, paginated preview, and result focus. The implementation previously
focused the page title for every stage and every page change, while fixed
light-only colors bypassed ADR 0011. This correction adds no step, control,
request, or server state. It affects choose/review/result transitions,
blocking-error focus, preview filtering and pagination, restored batch status,
read-only/offline messages, and rollback results.

### Current pattern evidence

The existing Import brief and Uredan semantic-token contract exactly specify the
desired behavior. Additional external research would not change this
accessibility and theme-compliance repair.

### Options and rejected alternatives

1. **Keep focus on the page title.** Rejected because it does not identify the
   changed stage and makes pagination return users to unrelated content.
2. **Move focus to the first control on every transition.** Rejected because it
   skips context and may invite an action before its result is announced.
3. **Focus the stage heading, exact blocking row, page status, or successful
   continuation according to the transition.** Chosen.

### Recommended integration and before/after steps

Choose focuses its stage heading. A valid Preview focuses the Review heading;
an invalid Preview keeps the existing first-blocking-row behavior. Previous or
Next focuses the new page status. Commit success focuses **View tasks** once
the authoritative result renders. Other Result states focus their result
heading. Cards, progress, messages, preview rows, and sticky actions use
semantic surface, foreground, border, warning, error, and success tokens.

### State, responsive, accessibility, and data contract

Desktop, mobile, keyboard, touch, read-only, offline, loading, error,
destructive, rollback, and reduced-motion flows keep their existing controls
and data authority. Programmatic focus uses visible, labelled targets with the
shared focus treatment and never initiates a mutation. Appearance changes are
presentation-only and do not alter staged or imported data.

### Verification plan

- End-to-end test valid Review heading focus, Preview page-status focus, and
  post-commit **View tasks** focus.
- Verify blocking-error focus remains exact and restored result states focus
  their own heading.
- Check Import in semantic dark mode at 375 px and desktop, then re-run
  overflow, accessibility, retry, commit, and rollback coverage.
