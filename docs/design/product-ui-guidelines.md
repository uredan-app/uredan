# Uredan product UI guidelines

Status: product design gate

Last updated: 2026-10-09

## Product principle

The planner should make the current day feel finite and understandable. It is
quiet infrastructure for decisions, not a dashboard competing for attention.
Use whitespace and alignment before color or decoration. The flat day surface
may use restrained elevation to distinguish individual task actions without
turning the planner into a stack of ornamental cards.

## Product feedback

The authenticated profile dropdown places **Give feedback** after Settings and
before the separated Sign out action. Reuse the ordinary neutral menu item and
Lucide message icon. Close the menu before opening UIER's in-page toolbar/form;
do not navigate away or add a planning step. Both app and public website load
their own UIER review script after hydration. UIER owns review permissions,
submission, and toolbar close controls. See the
[UX impact brief](../research/uier-feedback-ux.md) for state and regression checks.

## Daily capacity and optional guided planning

Daily capacity is a saved owner preference in Settings -> Planning and a calm
boundary for task estimates, not working hours, actual time, a productivity
score, or a target to maximize. Keep every existing planned-time total. Inside
the current/future day breakdown, describe the planned estimate, saved
capacity, and time remaining, matching, or beyond capacity in factual neutral
text. Do not add a percentage, gauge, warning color, streak, celebration, or
comparative language.

Only saved-local Today's existing breakdown may expose **Plan today**,
**Resume planning**, or **Review today's plan**. The user-invoked full-screen
flow reviews rolled work, chooses from Braindump, adds estimates, makes room,
orders the day, and finishes. It never opens automatically, replaces **Plan**
or Timeline, adds navigation or header chrome, or blocks continuation while
the day is beyond capacity. Skip, Back, Exit, Escape, resume, focus return,
online/read-only behavior, owner/date state, and browser/MCP authority follow
[ADR 0041](../adr/0041-daily-capacity-and-guided-planning.md) and the complete
[UX impact brief](../research/daily-capacity-planning-ritual-ux.md).

## Repeated-rollover coaching

Rollover stays automatic and silent. Saved-local Today's column may show one
quiet `RolloverCoachingNotice` region per local day. It sits below the composer,
for the visible, incomplete task with the most carry-overs, once that task has
carried forward at least three times. The notice offers **Keep today**,
**Reschedule**, **Complete**, and **Move to Braindump**. Each choice uses the
existing day picker, completion, or move path, and the notice never changes a
task by itself. Do not show a count, warning color, streak, or words such as
"overdue", "late", or "again". Do not show it while access is read-only.
Acknowledgement is device-local presentation state: the same task returns only
after three more carry-overs. Threshold, focus return, failure, and responsive
rules are recorded in the
[UX impact brief](../research/repeated-rollover-coaching-ux.md).

## Task capture, detail actions, and Today recovery UX impact

### User outcome and frequency

People can add checklist tasks without first revealing a form, find task
splitting beside the duration it acts on, and recover Today at the leading edge
of an otherwise empty current-week rail. Checklist capture and Today recovery
are frequent; duration splitting is occasional. Success means the checklist
always begins with **Add a task**, the split action is an icon in the **Planned
time** label row, and **Return to Today** aligns the current Backlog first only
when it has incomplete tasks, or Today itself when it has none.

### Existing journey and regression surface

Checklist creation currently requires **Add item** -> focus a revealed field ->
enter content -> submit. The standard Planner composer already keeps its title
field present, submits on Enter, and restores focus for continued capture. The
split action currently sits below the duration field even though it changes
that field. Desktop week entry currently shares one Backlog-or-Monday anchor
between initial entry, week arrows, and Today recovery, leaving Today off-screen
after an explicit recovery when the Backlog is empty.

The checklist flow changes from reveal -> type -> submit to type -> submit, a
one-step reduction. Splitting and Today recovery retain one activation, so
their step-count delta is zero. Adjacent regressions are checklist Copy,
multiline paste, the 100-item limit, canonical child creation, deletion focus,
read-only/offline states, inspector grid alignment, split-dialog focus and
disabled rules, initial/week-arrow alignment, Backlog loading and expansion,
desktop virtualization, pinned Braindump widths, mobile date selection, and
keyboard focus.

### Current pattern evidence

The accepted Uredan title-first composer already establishes a persistent
**Add a task** field with Enter submission and continued focus. The accepted
checklist-task contract keeps canonical one-level children and task-field
rollback, so only the entry control changes. Label rows already place bounded
icon actions at their trailing edge. The continuous Planner already aligns an
available Backlog group or a dated group through the same scroll helper. These
are exact extensions of accepted local patterns; additional external-product
research would not change their insertion points or information hierarchy.

### Options and rejected alternatives

1. Keep **Add item** and only rename it. Rejected because capture still starts
   with an unnecessary reveal step.
2. Reuse the complete Planner composer inside a checklist. Rejected because it
   would expose properties the checklist add capability cannot apply and
   duplicate child-detail controls.
3. Move Split into an overflow menu. Rejected because it hides an action whose
   scope is exactly the adjacent duration field.
4. Apply Today alignment to initial entry and week arrows too. Rejected because
   the request concerns explicit Today recovery and week entry still benefits
   from its accepted Backlog-or-Monday overview.
5. Keep a lightweight persistent checklist composer, put an icon-only Split
   action in the Planned time label row, and give Return to Today its own
   Backlog-or-Today anchor. Selected because each action stays at its point of
   use without adding a destination, overlay, or recurring step.

### Recommended integration and before/after steps

Render one always-present **Add a task** textarea immediately below the
Checklist heading and above existing children. Enter submits all non-empty
lines and keeps focus in the cleared field for the next task; multiline paste
remains one bounded submission. Escape clears the draft but does not hide the
composer. Copy remains the only header action. At the 100-item limit the field
is disabled and the existing explanation remains adjacent.

Place the existing Split dialog trigger at the top-right of the **Planned
time** label row. Render only the Scissors icon, with the accessible name and
hover title **Split task**. Preserve the dialog, values, confirmation,
cancellation, focus return, and eligibility rules.

On desktop, **Return to Today** keeps Today selected. If the current week's
Backlog has incomplete tasks, align that Backlog at the existing 12 px inset;
otherwise align Today at that inset. Initial Planner entry and previous/next
week arrows continue to align a destination Backlog with incomplete tasks or
that week's Monday. A Backlog containing only completed tasks remains available
through its completed disclosure but does not anchor or auto-expand the rail.
Mobile continues to bring Today into the selected-date strip.

### State, responsive, accessibility, and data contract

- The checklist composer uses the ordinary 44 px title-input target, wraps on
  narrow screens without horizontal overflow, and stays visible but disabled
  in pending, read-only, offline, or limit states. Pointer, touch, keyboard,
  focus ring, error preservation, multiline paste, and reduced-motion behavior
  reuse the existing checklist and composer contracts.
- Failed checklist creation preserves the attempted draft. Successful creation
  clears it only after authority confirms success and does not steal focus if
  the user moved elsewhere. Deletion focuses the next item, previous item, then
  the persistent checklist composer. Delete and Undo remain unchanged.
- The icon-only Split action retains a 32 px desktop control and at least a
  44 px coarse-pointer target through the shared responsive button tier. Its
  accessible name, tooltip, focus ring, disabled state, and dialog focus return
  do not depend on the icon.
- Today alignment moves only the desktop scroll position. Loading waits for the
  existing entry data boundary; completed task visibility, errors, read-only,
  offline, Backlog expansion, reduced motion, and task placement do not change.
  No focus is moved.
- No task schema, ownership, entitlement, application capability, browser
  route, or MCP contract changes. Checklist creation and duration splitting
  still use their existing server-authoritative capabilities.

### Verification plan

- In shared checklist stories, type and press Enter without a reveal action,
  assert continued focus, multiline submission, failure preservation,
  read-only disabling, limit behavior, Copy, and deletion fallback.
- In task-inspector tests and desktop/375 px browser coverage, assert the Split
  icon is in the Planned time label row, keeps its accessible name, opens the
  unchanged dialog, and respects disabled rules.
- Unit-test empty, completed-only, and incomplete Today anchors separately from
  ordinary week entry. In desktop browser coverage, horizontally displace the
  rail, activate Return to Today, and assert Backlog-first with incomplete work
  and Today-first with only completed work; retain mobile Today selection and
  initial/week-arrow coverage.
- Run shared UI, Storybook accessibility, focused Planner browser tests,
  formatting, architecture, MCP, lint, typecheck, tests, and relevant builds.

## Foundation

Uredan uses shadcn source components backed by Base UI (`@base-ui/react`).
Radix packages and imports are not allowed. Figtree is the product typeface,
Lucide supplies icons, and Stone is the neutral scale.

Use the shared tokens in `@uredan/brand` for color, spacing, type, radius, motion,
and elevation. Product code must not introduce a second neutral palette or
recreate brand gradients.

## Task Markdown and smart capture directives

Task titles keep card density and support only inline Markdown emphasis, code,
strikethrough, links, and bare autolinks. Task notes use portable
GitHub-flavored Markdown source with a shared, direct-formatting BlockNote
editor. Present the toolbar and editable content as one bordered field with one
shared focus treatment; do not add an inner editor outline or a dividing border
that makes them read as separate fields. Keep its Markdown-safe formatting
toolbar visible above the editable surface so controls remain discoverable
before text selection, use one 16 px icon box and consistent 2 px stroke weight,
and let it wrap without horizontal overflow on narrow screens. Start the
editable body at 4.5rem, let it grow with content up to 18rem, then keep the
toolbar visible while the body scrolls internally. Every blank point inside the
editable body is a text-entry target and focuses the document; do not leave
decorative space inside the field that cannot place or focus the caret. The
visible Notes label supplies the empty-field context, so the task-details editor
does not repeat it with placeholder copy. Constrain its block menu and formatting
controls to Markdown-representable headings, paragraphs, emphasis, strike,
code, links, images, quotes, ordered, unordered, and task lists, tables, and
horizontal rules. Do not expose editor-only colors, alignment, underline,
toggles, files, audio, or video that would be lost when the canonical value is
serialized to Markdown.
Raw HTML is escaped. Rendered links are visibly interactive, expose their full
destination accessibly, and do not trigger the surrounding task-details action.

Existing title composers may offer anchored property matches while the user
types `@` for Labels, `#` for Lists, or `!` for priority. A directive changes a
draft only after explicit keyboard, pointer, or touch selection; otherwise the
source remains ordinary task text. Manual property controls remain complete,
and canonical server validation remains authoritative. Keep title-only capture
at its current step count, let Escape close the suggestion list before the
composer, and suppress metadata suggestions when their online/catalog state is
unavailable. The complete responsive, state, accessibility, security, and
regression contract is recorded in
[`task-markdown-smart-directives-ux.md`](../research/task-markdown-smart-directives-ux.md).

## Authenticated control and navigation consistency UX impact

### User outcome and frequency

People should read equal-sized controls as one control tier and scan the
authenticated header without one navigation icon appearing smaller, quieter,
or farther away than its peers. This affects every Planner or Tasks visit and
every use of the Files view. Success means the Photos/Files category control
matches the adjacent Filters control's rendered height, the Braindump, Planner,
and Tasks controls use one icon geometry and spacing rhythm, and app identities
do not carry an Alpha flag.

### Existing journey and regression surface

The existing journeys remain Tasks -> Files -> Photos or Files -> optionally
open Filters, and logo/Braindump/Planner/Tasks -> chosen destination. The
standard-flow step delta is zero. The regression surface is the authenticated
Planner, Tasks, and sign-in identity; desktop header disclosure and navigation;
mobile navigation; Files category selection; Filters disclosure; alpha-notice
dismissal and focus return; touch target sizing; and narrow-layout wrapping.

### Current pattern evidence

The shared small Button already defines a fixed 32 px desktop height and a
44 px effective mobile touch height. Before this correction, the Files category
wrapper added its own padding around controls of that size. The accepted task-attachments
brief keeps Photos and Files as inline filters inside one secondary Files view,
and ADR 0013 keeps exactly Braindump, Planner, and Tasks as the mobile primary
destinations. The Planner and Tasks headers used the same Lucide icon family,
but the Braindump control added a larger outer button, a nested muted icon
surface, and a wider inter-control gap. These are narrow corrections to
accepted patterns, so external workflow research would not change the
information hierarchy or interaction choice.

### Options and rejected alternatives

1. Increase Filters to the category wrapper's accidental outer height.
   Rejected because it would create another compact-control size and make the
   Tasks header less dense.
2. Remove icons or replace the three navigation symbols. Rejected because the
   existing Lucide symbols and labels are understood and the problem is their
   container treatment, not their meaning.
3. Keep the shared `sm`/`icon-sm` geometry, make grouped controls own that same
   outer height, align the Braindump control with adjacent navigation, and
   remove only the app identity's Alpha overlay. Selected because it preserves
   every action and state without adding a surface or step.

### Recommended integration and before/after steps

Photos and Files remain one two-button category group beside Filters. The group
owns the same 44 px mobile and 32 px desktop outer height as `sm`; its children
fill that height without padding increasing it. Icons never change a control's
declared size. In the desktop header, Braindump, Planner, and Tasks use 32 px
controls, 16 px Lucide glyphs, the same foreground treatment, and a 4 px gap.
Braindump keeps its expanded state through `aria-expanded` and the standard
selected surface. The app logo remains the same 30 px time-adaptive mark, but
Planner, Tasks, and sign-in omit the Alpha flag. The explanatory Alpha access
notice and its dismissal behavior remain unchanged.

### State, responsive, accessibility, and data contract

- Desktop and 375 px layouts retain their current wrapping and safe-area
  behavior. Mobile controls keep at least 44 px targets; desktop compact
  controls remain 32 px.
- Pointer, touch, keyboard, focus, loading, empty, error, disabled, read-only,
  rollback, destructive, and reduced-motion behavior does not change. The
  category buttons retain `aria-pressed`; Filters retains `aria-expanded` and
  focus return; Braindump retains its labelled disclosure state.
- Alpha-notice dismissal still returns focus to the app's local identity
  target even though that target no longer renders the status flag. The public
  website may retain its separate Alpha flag.
- No task, attachment, ownership, entitlement, billing, persistence, browser
  route, or MCP contract changes.

### Verification plan

- Render Files at desktop and 375 px and assert the category group, both
  category buttons, and Filters share the intended size-tier height without
  horizontal overflow.
- Render Planner and Tasks headers and assert the Braindump, Planner, and Tasks
  glyphs share 16 px bounds, the controls share 32 px height, and adjacent
  controls use the same 4 px gap and foreground color.
- Assert Planner, Tasks, and sign-in contain no Alpha flag while the Alpha
  notice still dismisses, persists, and returns focus; retain website flag
  coverage.
- Re-run focused Tasks/layout coverage at desktop and 375 px, shared component
  tests and stories, accessibility checks, and the repository's required
  formatting, architecture, MCP, lint, type, and relevant build gates.

## Planner label and control simplification UX impact

### User outcome and frequency

People can scan and navigate the Planner with less repeated instructional text
and less horizontal pressure in its most frequent controls. Success means an
unassigned task's compact Status action is icon-only, the Braindump header says
only **Braindump**, and the centered week control is a small circle that always
returns the Planner to the current week with Today selected. ADR 0038 later made
the assigned Status action icon-only on task cards as well; its name remains in
the accessible name, hover title, and task details.

### Existing journey and regression surface

The current task-card Status action opens one anchored picker, the Braindump
header precedes the same composer and task list, and the centered range label
returns to the current week with Today selected between the existing previous-
and next-week actions. All
three journeys retain the same activation and completion steps, so the
standard-flow step delta is zero. The regression surface is compact task-card
wrapping, Status accessible names and focus return, assigned and unassigned
Status recognition, Braindump header height and panel states, centered week
navigation, desktop week-first alignment, mobile date selection, keyboard focus,
touch targets, and narrow authenticated-header layout.

### Current pattern evidence

The shared task-property row already permits truly unset actions to remain
icon-only while keeping complete accessible names, and at the time of this brief
assigned values remained visible rather than hover-only. The accepted compact authenticated-control
guidance uses 32 px desktop controls with 44 px coarse-pointer targets. The
Braindump panel already has a dedicated Inbox glyph and heading, while its
composer, empty state, and completed disclosure communicate the useful local
context. The centered range control already performs the Today reset; changing
its visible label does not change date ownership or week navigation. These are
narrow refinements of accepted Uredan patterns, so external workflow research
would not change their insertion points or behavior.

### Options and rejected alternatives

1. Keep **Add status** visible on every unassigned compact card. Rejected
   because it repeats the property name on dense cards; task details may retain
   the visible field value where the label supplies form context.
2. Keep the Braindump count and planning instruction in the header. Rejected
   because the task stack, empty state, and completed disclosure already expose
   the changing state without repeating guidance on every visit.
3. Keep a dynamic relative-week label or replace it with visible **Today**.
   Rejected because either retains avoidable horizontal width in the centered
   week picker.
4. Use an icon-only circle with a stable **Return to Today** name while keeping
   the surrounding week arrows. Selected because it preserves the direct reset
   action and centered control tier with the smallest visual footprint. Today
   remains selected while desktop restores the complete week from Backlog.

### Recommended integration and before/after steps

An unassigned compact Status trigger renders only its existing Status icon;
its accessible name still includes the task and unassigned state, and opening
and choosing a status remains two actions. Assigned compact triggers continue
to show their color dot and status name. The labelled task-details field keeps
**Add status** when unassigned.

The Braindump panel header keeps its Inbox glyph, **Braindump** heading, and
Collapse action but removes the active-task count and **plan them when ready**
description. The composer, tasks, empty state, completed disclosure, loading,
retry, and footer behavior are unchanged.

The week picker remains previous week -> Today reset -> next week. Its middle
control renders one circle, is named and titled **Return to Today**, and returns
to the saved-timezone current week from every loaded week or horizontal rail
position. Today remains selected; desktop aligns a non-empty current-week
Backlog first and otherwise aligns Today, while mobile brings Today into view.
The visible day and date labels continue to provide range context.

### State, responsive, accessibility, and data contract

- Desktop controls retain the shared 32 px tier; coarse-pointer and mobile
  controls retain at least 44 x 44 px effective targets. The circle does not
  reserve the former range-label width, and the authenticated header remains
  centered without horizontal overflow.
- Pointer, touch, keyboard, focus ring, popover dismissal, and focus-return
  behavior remain unchanged. Icon-only actions retain concise accessible names
  and matching hover titles; assigned Status meaning remains visible in text
  and never depends on color alone.
- Loading, empty, error, disabled, read-only, offline, rollback, destructive,
  and reduced-motion behavior is unchanged. The Status loading state may retain
  its explicit text, while only the ordinary unassigned compact state loses
  visible copy.
- No task, Status, placement, timezone, ownership, entitlement, persistence,
  browser route, application capability, or MCP contract changes.

### Verification plan

- In the shared Status picker story, assert the unassigned compact trigger has
  no visible **Add status** text but retains its accessible name, opens the
  grouped picker, and keeps the field variant visibly labelled.
- In the Braindump story and component test, assert the panel header omits the
  count and planning instruction while the heading, composer, empty/completed,
  and Collapse journeys remain intact.
- At 1280 px and 375 px, verify the circle is centered between the week arrows,
  retains the shared control size, exposes **Return to Today**, and restores
  the current week from another week and from a horizontally scrolled rail.
  Desktop starts at Backlog before Monday; mobile brings Today into view.
- Re-run focused Planner, layout, shared UI, Storybook accessibility, format,
  architecture, MCP, lint, typecheck, and app build gates.

## Braindump composer alignment UX impact

### User outcome and frequency

People should scan the desktop Braindump and the first visible planning column
as one aligned capture row. This affects every Planner visit with Braindump
expanded. Success means **Add a thought** and the adjacent **Add a task**
composer begin on the same horizontal line while the Braindump identity and
collapse action remain clear and reachable.

### Existing journey and regression surface

The journey remains read the Braindump heading, capture a thought, or move to
the adjacent Backlog/day composer. Entry, submission, cancellation, collapse,
focus return, and the standard-flow step count do not change. The regression
surface is the responsive Braindump panel, desktop Planner and Tasks rails,
the collapse control, mobile flat-surface treatment, empty/loading/error/
read-only states, keyboard focus, touch targets, and dense scrolling.

### Current pattern evidence

The accepted compact composer uses one 44 px title row in both Braindump and
planning columns. The adjacent planning-column heading uses a compact two-line
region, while the generic side-panel header reserves 64 px even when
Braindump has no description or secondary action. The resulting extra header
height pushes **Add a thought** below **Add a task**. Existing Uredan guidance
already prefers the 4/8 px rhythm, compact 32 px desktop controls, and
alignment before decoration. This is a narrow geometry correction inside an
accepted workflow, so external workflow research would not change the
insertion point or behavior.

### Options and rejected alternatives

1. Add top padding to every planning column. Rejected because it would reduce
   the usable height of every day and Backlog to match one oversized header.
2. Move the Braindump composer into its header. Rejected because it would mix
   capture with panel identity and change content, focus, and scrolling
   ownership.
3. Keep the generic side-panel default and give only Braindump a compact 44 px
   header with 6 px vertical padding. Selected because it aligns the existing
   44 px composers while preserving the 32 px collapse control and every
   interaction.

### Recommended integration and before/after steps

Keep the shared side-panel's 64 px default for panels that may have a
description or multiple header actions. Allow a consumer-specific header
class, and set Braindump to a 44 px minimum height with 6 px vertical padding.
Keep its current horizontal padding, icon, heading, and divider when the
ordinary heading fallback is used, plus the content padding, composer, and task
stack. The later contextual source row replaces that fallback with a flat 44 px
row and no divider. Before and after, capture is one focus and one Enter
submission; the step-count delta is zero.

### State, responsive, accessibility, and data contract

- Desktop Planner and Tasks use the compact Braindump header. The dedicated
  mobile destination keeps its flat outer surface and gains no new control or
  fixed height.
- The collapse action remains a 32 px desktop control with its existing
  accessible name, focus ring, and focus return. Pointer, touch, keyboard,
  disabled, read-only, loading, empty, error, rollback, destructive, and
  reduced-motion behavior does not change.
- Composer expansion still grows below the aligned title row, and dense lists
  retain their existing bounded scrolling.
- No task, placement, ownership, entitlement, persistence, browser route,
  application capability, or MCP contract changes.

### Verification plan

- In the Braindump story, assert the header uses the compact height/padding
  while the collapse action, composer, responsive surface, and read-only/
  completed states remain intact.
- At 1280 px, measure the Braindump header at 44 px and assert the **Add a
  thought** composer starts within 1 px of the expanded weekly Backlog's **Add
  a task** composer.
- At 375 px, verify the flat Braindump destination, 44 px composer and touch
  behavior, keyboard focus, no horizontal overflow, and unchanged loading,
  empty, error, and read-only presentation.
- Run focused shared UI, Storybook, and Planner layout coverage followed by
  format, architecture, MCP, lint, typecheck, tests, and the relevant build.

## Tasks Braindump padding, navbar count, and assistant copy UX impact

Superseded in part by [Copied attachment links
UX](#copied-attachment-links-ux-impact): saved attachments now copy as absolute
authenticated Markdown links instead of bare filenames. The padding, navbar
count, and prefix/suffix decisions below still stand.

### User outcome and frequency

People scanning Tasks should see the Braindump rail, local navigation, and
result pane as aligned sibling cards. The header Inbox control and mobile
Braindump destination should stay quiet identity actions rather than unread
badges. Copying a task as Markdown or for an assistant should include saved
attachment filenames, and an owner may optionally wrap each assistant or Codex
handoff with a short prefix or suffix. These are frequent layout and occasional
copy/setup actions. Success means the three Tasks cards share 12 px inner
padding, Planner **Add a thought** stays aligned with day **Add a task**,
Braindump toggles show no count, and copy includes filenames without attachment
bodies.

### Existing journey and regression surface

Tasks already renders Braindump, local navigation, and results as sibling
rounded surfaces with 12 px gutters. Braindump content currently uses 10 px
padding (`p-2.5`) while the Tasks navigation card uses 12 px (`p-3`), so the
composer and first list items sit 2 px inside the sibling panels. The desktop
Inbox toggle and mobile Braindump destination still render a count badge. Copy
as Markdown and Copy for assistant already load nested checklists and exclude
attachment bodies. Appearance already owns device-local presentation
preferences beside theme controls.

Standard capture, rail toggle, and copy remain one activation. Step-count
delta is zero. Adjacent regressions are Planner composer vertical alignment,
Available work padding, mobile Braindump destination, accessible Inbox names,
checklist copy, Codex deep links, read-only copy, Settings Appearance, and
clipboard failure recovery.

### Current pattern evidence

Accepted Tasks canvas guidance already requires aligned sibling surfaces and
12 px gutters. The compact Braindump header brief already requires Planner
**Add a thought** to start within 1 px of the Backlog/day **Add a task**
composer, so Tasks-only padding must not change Planner vertical rhythm. The
Inbox toggle already has a complete accessible name without instructional
count text. Copy for assistant already shares canonical Markdown with Copy as
Markdown and Open in Codex, and the work-session brief already excludes
attachment bodies while including user-visible task content. Appearance already
stores device-local presentation preferences such as confetti and sound.
Linear, GitHub, and Things keep capture-inbox counts out of persistent app
navigation; Things Inbox, Todoist, and Notion export named files in Markdown
without embedding private bytes. Additional live-product research would not
change these insertion points.

### Options and rejected alternatives

1. Change Braindump padding globally, including Planner. Rejected because it
   would move **Add a thought** relative to day composers.
2. Keep the navbar count and only restyle it. Rejected because the requested
   outcome is to stop displaying the count on desktop and mobile.
3. Embed attachment bytes or authenticated content URLs in the copied prompt.
   Rejected because those are private, credential-adjacent, and unused by
   disconnected assistants; filenames plus the existing task ID are enough for
   an MCP-connected client to list attachments.
4. Persist assistant prefix/suffix as a new owner-scoped application
   capability. Rejected for this slice because the wrapping is presentation of
   the existing copy action, Appearance already owns device-local copy-adjacent
   preferences, and default MCP access is off so AI access is often hidden.
5. Match Tasks Braindump content padding to the 12 px navigation card while
   keeping Planner Braindump at 10 px vertical padding; remove navbar counts;
   include attachment filenames in Markdown and assistant/Codex copy; add
   optional prefix and suffix fields in Appearance. Selected.

### Recommended integration and before/after steps

- Tasks Braindump content uses the same 12 px padding as the Tasks navigation
  card. Planner Braindump keeps `p-2.5` so **Add a thought** stays aligned with
  day inputs.
- Desktop Inbox and mobile Braindump destination show only the Inbox glyph.
  Accessible names remain **Show Braindump** / **Hide Braindump** without a
  count.
- Copy as Markdown, Copy for assistant, and Open in Codex load saved
  attachment filenames after notes and checklists. Missing attachments stay
  omitted. Load failure is retryable and does not claim a copy.
- Appearance adds **Assistant copy** with optional **Before each task** and
  **After each task** fields. Empty values keep the current prompt. Saved
  values wrap only assistant and Codex messages, not bulk Markdown copy.

### State, responsive, accessibility, and data contract

- Desktop, 375 px, keyboard, touch, and reduced motion reuse the current rail,
  copy, and Settings controls. No new destination, modal, or recurring step.
- Loading/empty/error: attachment preparation can pending the invoked copy
  action; failure returns focus and keeps the prior clipboard. Empty prefix and
  suffix are valid. Read-only copy remains available. No destructive path.
- Device-local assistant messages never enter logs, telemetry, MCP tools, or
  task records. Attachment copy includes filenames only, never bytes, preview
  URLs, or storage pathnames.

### Verification plan

- Compare Tasks Braindump and local-navigation content padding at 1280 px, then
  re-check Planner composer Y alignment within 1 px.
- Assert desktop and 375 px Braindump controls have no count badge and keep
  their existing accessible names.
- Unit-test Markdown and assistant copy with notes, checklists, and
  attachments, plus prefix/suffix wrapping and clipboard/load failure.
- In Appearance, save prefix/suffix, reload, and confirm Copy for assistant
  includes them.

## Copied attachment links UX impact

### User outcome and frequency

An owner who copies a task as Markdown, copies it for an assistant, or opens it
in Codex should be able to reach the actual attached file from the copied text,
not only read its filename. This is an occasional action attached to an existing
one-activation copy. Success means every saved attachment appears as one
Markdown link to its absolute authenticated Uredan content route, images use
image-link syntax so a Markdown preview renders them, and no other copied
content changes.

This brief records the explicit owner decision that supersedes rejected option 3
of [Tasks Braindump padding, navbar count, and assistant copy
UX](#tasks-braindump-padding-navbar-count-and-assistant-copy-ux-impact). That
option rejected authenticated content URLs as unusable by disconnected
assistants. The owner's outcome is the opposite one: the copied text is most
often pasted where the owner's own Uredan session or an owner-authenticated
client can follow the link, and a bare filename cannot be previewed or opened at
all. Attachment bytes, storage pathnames, and any pre-authenticated link stay
excluded.

### Existing journey and regression surface

**Copy as Markdown**, **Copy for assistant**, and **Open in Codex** already load
saved attachments for the copied task and nest their filenames under
`Attachments` after notes and checklist items. The attachment list route already
returns `contentUrl`, the same authenticated route the task-details dialog and
Files library use for previews and downloads, and it is relative to the app
origin. Missing attachments are already omitted and a load failure already
refuses to claim a copy.

Step count is unchanged; no control, destination, or setting moves. Adjacent
regressions are Markdown copy for tasks without attachments, plain-text copy,
checklist copy, the Codex deep link, Appearance prefix/suffix wrapping,
read-only copy, and clipboard/load failure recovery.

### Current pattern evidence

The accepted attachments decision in [ADR
0024](../adr/0024-task-attachments-and-private-files.md) already makes the
authenticated Uredan content route the only way to read an attachment, so
linking it adds no new access path and no new capability. The accepted handoff
in [ADR 0033](../adr/0033-codex-task-handoff.md) already crosses user-visible
task content into a reviewed prompt, and [Task integration work sessions
UX](../research/task-integration-work-sessions-ux.md) already scopes that
content to what the owner can see. This is an exact extension of those accepted
patterns rather than a new workflow.

Documented behavior in comparable products points the same way: GitHub renders
an uploaded issue attachment as `![name](url)` Markdown whose asset URL is still
authorized per viewer for a private repository, and Linear's copied Markdown
links attachments to workspace URLs that require the reader's own session.
Neither product embeds file bytes in copied text.

### Options and rejected alternatives

1. Keep filenames only. Rejected because it is the behavior the owner asked to
   change; a filename cannot be previewed or opened from the paste target.
2. Embed attachment bytes as data URLs. Rejected because it copies private file
   contents into arbitrary paste targets, breaks the 25 MB attachment ceiling
   against clipboard limits, and is what ADR 0033 continues to exclude.
3. Mint a signed or public attachment link so a disconnected assistant can
   fetch the file. Rejected here because it would be a new unauthenticated
   access path to private files and needs its own product and security decision,
   not a formatting change.
4. Copy the relative `contentUrl` unchanged. Rejected because a relative path is
   meaningless outside the app; the copied text must carry the absolute origin.
5. Write each saved attachment as one absolute authenticated Markdown link,
   using image syntax for image content types and plain link syntax otherwise,
   and keep the bare filename when no content URL is known. Selected.

### Recommended integration and before/after steps

- The `Attachments` block keeps its position after notes and checklist items and
  its one-line-per-attachment shape. Each line becomes
  `- [filename](https://<app origin>/api/task-attachments/<id>/content)`, or
  `- ![filename](...)` when the attachment content type is an image.
- The absolute origin comes from the running app origin. When no origin is
  available, the line falls back to the current bare filename rather than
  copying an unusable relative path.
- Filenames stay one line and escape Markdown link brackets, so a bracketed or
  parenthesized filename cannot break the link.
- Assistant and Codex handoffs inherit the same lines through the shared
  formatter. Prefix and suffix wrapping, the bounded instruction, and the task
  ID are unchanged.

### State, responsive, accessibility, and data contract

- Desktop, 375 px, keyboard, touch, and reduced motion reuse the existing copy
  actions. No new destination, modal, control, or recurring step, so responsive
  and input-mode behavior is unchanged by construction.
- Loading/empty/error: attachment preparation still makes only the invoked copy
  pending, a load failure still refuses to claim a copy and returns focus, and a
  task with no attachments still copies no `Attachments` block. Read-only copy
  remains available. There is no destructive path and nothing to roll back
  because the action only writes the clipboard.
- The copied link is owner-scoped: `/api/task-attachments/<id>/content` verifies
  the session owner before streaming bytes, so the link grants no access on its
  own. Only `http:` and `https:` links are written, so no other scheme can reach
  a paste target through the copied text. Copy still excludes attachment bytes, storage pathnames, preview blob
  URLs, owner IDs, and credentials, and the prompt is still never logged.

### Verification plan

- Unit-test Markdown, assistant, and Codex copy for an image attachment, a
  non-image attachment, a bracketed filename, a task with no attachments, an
  unknown app origin, and attachment load failure.
- Confirm plain-text copy, checklist copy, and prefix/suffix wrapping are
  unchanged.
- Access limitation: local mock mode seeds no attachment and private uploads
  need a Vercel Blob token, so an attachment cannot be created in a local run.
  The running-app check therefore stays a preview/production step: copy a task
  holding one image and one PDF, paste it into a Markdown preview, and confirm
  the image renders and the PDF link opens the authenticated content route while
  a signed-out browser is refused.

## Settings route hierarchy and shared shell

Settings uses the same authenticated navigation shell as Planner and Tasks;
never copy the product header or mobile navigation into a Settings page. The
shared identity omits the Alpha flag, and the desktop header retains a
Braindump action. Because Settings mounts no Braindump panel, that action opens
the Planner Braindump destination instead of claiming disclosure state.

Use canonical routes for Profile, Planning, Statuses, Appearance, Notifications,
Integrations, optional AI access, and Account. Place Integrations
after Notifications. `/settings` redirects to Profile.
At wide widths, the shadcn/Base UI Settings sidebar links between those routes
and marks the current page. At narrower widths, use the compact labelled
Settings selector for the same route navigation. A shared `/settings` route
layout owns the Settings heading, selector, and sidebar so they remain mounted
while only the selected section content and its loading state change. Do not
repeat a `Settings` group label inside the desktop sidebar when the persistent
page heading already names the surface. Render only the selected page's content
so each settings area has room to expand. Keep Settings out of the three-item
Braindump, Planner, Tasks mobile navigation; Account remains the Settings entry
in authenticated header actions.

Settings -> Account orders its blocks Sign out, **Export your data**, then the
destructive Delete account zone. Export is one outline **Download data export**
button with a download icon: no dialog, because it is read-only and reversible.
While the request runs the button stays focusable (`focusableWhenDisabled`),
reads "Preparing export…", and ignores repeat activation. Success announces
"Export downloaded." through a polite status line; failures and rate limits use
`InlineError` and re-enable the button. Export remains available for read-only
owners. See `docs/research/account-data-export-ux.md`.

## Task status workflows

Status is opt-in separately for tasks without a List and for tasks assigned to
each enabled List. Both scopes start disabled. Braindump and other global tasks
expose Status only when global-task statuses are enabled; tasks on a List expose
it only when that List enables Status. The default global workflow is **New** in blue,
**To Do** in Stone, **Doing** in amber, and **Done** in green. Keep every name
visible beside its small color dot; color is recognition metadata and never the
only progress cue. The anchored picker groups options under **Not started**,
**In progress**, and **Complete**, returns focus to its trigger, and uses the
existing field-scoped pending, failure, read-only, and rollback behavior.
When a choice needs a connection, the picker's trigger stays focusable and
operable instead of disabling: its accessible description is "Connect to the
internet to change status.", and it opens to the full workflow with every
choice disabled and the same note as the popover's description, announced on
open. Offline alone does not mean a choice needs a connection: while the
offline replica can save a Status choice, the picker stays fully available.
Read-only, loading, and pending pickers still disable the trigger and give no
connection reason.
The desktop single-task and multi-task context menus and the visible mobile
ellipsis menu repeat Status as a nested property submenu with the same category
grouping, named color cues, lifecycle mutation, read-only and needs-connection
disabling, and focus-return behavior; a multi-selection's submenu needs a
connection when any selected task's choice does. A multi-selection uses the intersection of each task's
effective catalog, matching named values across List-specific identities, and
disables Status when any selected task has no catalog or the catalogs share no
named values. Mobile retains visible card and details pickers and uses the
ellipsis for the same applicable single-task actions; it does not gain a
long-press context menu.
Automatic default assignment is a separate per-List option and remains off
until the owner enables it; otherwise the property reads **Add status** until a
value is chosen. Apply task choices optimistically and reconcile in the
background without blocking the picker on network latency.

Status and completion are one lifecycle truth. Choosing a Complete status uses
the canonical completion path; choosing a non-complete status reopens the task.
Complete/Reopen remains a direct one-action control and resolves to the
effective catalog's defaults without adding a capture or confirmation step.
Recurring tasks continue through their recurrence-aware completion transition.

Global status configuration lives in canonical `/settings/statuses` after
Planning. The page edits the ordered global vocabulary, lets the owner enable
it for tasks without a List with separate optional default assignment, then
lets an active List enable Status and either inherit it or use a custom copy. The
Status-set selector labels its List group and shows each List's normal color
and icon. Drag reorders values; the trailing ellipsis menu contains Move up,
Move down, and Delete. List customization stays on that Settings page; do not
add a status destination, board, setup wizard, or List-creation step. Resetting
a List to global inheritance preserves its private workflow for reversible
restoration. The complete responsive, accessibility, state, authority, and
regression contract is recorded in
[`task-statuses-ux.md`](../research/task-statuses-ux.md) and
[ADR 0032](../adr/0032-task-status-workflows.md).

## Integration work sessions

The authenticated owner remains every task's accountable assignee. Connected
AI clients, reviewers, and verification systems appear beneath that ownership
as separate integration work sessions; they never replace the owner or create a
second completion truth.

Show active sessions in the existing task-card property row as compact named
chips. A client-supplied safe backlink makes its name interactive; without one,
render an honest non-interactive identity rather than deriving a provider URL.
ChatGPT, Codex, Claude, and Cursor labels are client-reported display metadata
selected only from explicit host execution context. They are not authentication
claims. Missing, unsupported, ambiguous, or user-authored identity uses
**External client**, never a guessed named host.
Task details show **You** as Owner plus current and recent sessions, their roles
and lifecycle, and an online action to cancel active work without erasing
history. Several concurrent sessions may coexist and overflow into a named
summary instead of widening the card.

Session state never silently completes, reopens, assigns, or changes Status on
its own. A client workflow may separately choose the single unambiguous
in-progress Status already enabled by the owner. The complete responsive,
accessibility, state, data, and regression contract is recorded in
[`task-integration-work-sessions-ux.md`](../research/task-integration-work-sessions-ux.md)
and ADR 0037.

## Rich selection controls UX impact

### User outcome and frequency

Every bounded choice communicates what its options mean before selection. A
List choice retains its color and icon, a Status color shows its dot, and
related choices use visible groups. Selects occur throughout frequent task
editing and occasional Settings/import configuration; this refinement adds no
step to any journey.

### Existing journey and regression surface

The repository had nine native `<select>` elements across authenticated
Settings, CSV import, and public appearance controls even though the shared
Base UI Select already owns keyboard, touch, focus, portal, and theme behavior.
The regression surface is selected-value rendering, form labels, keyboard
navigation, mobile portal placement, disabled state, dark mode, and CSV mapping
semantics.

### Current pattern evidence

Uredan already uses rich anchored List, Label, Priority, and Status pickers and
the shared `@uredan/ui` Select primitive. Reusing that primitive preserves the
accepted Base UI system and keeps color and icons as supplemental recognition
cues. The current Status research also confirms visible progress groups and
named color cues; no new destination or workflow is introduced.

### Options and rejected alternatives

1. Style native selects. Rejected because native option rows cannot reliably
   render the product's List icons, color cues, and labelled groups.
2. Build feature-specific popovers. Rejected because that duplicates keyboard,
   focus, portal, and disabled-state ownership.
3. Compose rich option content through the shared Select. Selected because it
   preserves one control contract while allowing domain-specific meaning.

### Recommended integration and before/after steps

Replace product native selects with shared Select composition. The trigger
shows the current option's meaningful icon and text. Content groups options
only when the grouping explains the domain—for example **Global** and
**Lists**, or **Not imported** and **Task fields**—and otherwise stays flat.
The before/after action count remains open then choose.

### State, responsive, accessibility, and data contract

Labels remain programmatically associated, disabled/loading states retain
visible text, and option names always accompany color or icons. Arrow keys,
Home/End, typeahead, Enter, Escape, outside dismissal, and focus return use the
shared Base UI behavior. Triggers keep 44 px coarse-pointer targets, content is
viewport-bounded, long names truncate without hiding the selected meaning, and
reduced motion relies on the shared primitive. Selection changes preserve the
same validated values and server boundaries.

### Verification plan

Source checks reject remaining product `<select>` elements. Shared stories
cover grouped rich options and selected rendering. Focused Settings, import,
and public appearance tests exercise pointer and keyboard selection at desktop
and 375 px, followed by Storybook accessibility, lint, type, and build gates.

## Compact menu and picker density UX impact

### User outcome and frequency

People can scan and choose from dropdown menus, Select lists, and frequent task
property pickers without desktop rows consuming touch-sized space. These choices
appear throughout Planner, Tasks, task details, Settings, and contextual work
capture. Success means actionable choice rows use the accepted 32 px compact
desktop tier while touch layouts retain at least 44 px targets.

### Existing journey and regression surface

The journey remains activate the existing trigger, scan the same choices, make
one selection, or press Escape to cancel and return focus. The standard-flow
step delta is zero. The affected shared surfaces are DropdownMenu, ContextMenu,
Select, planned-date choices, Status choices, smart-title suggestions, and the
searchable Labels picker. Adjacent regressions are grouped labels, icons and
checkmarks, long-name truncation, loading and disabled rows, nested menus,
scrollable lists, keyboard roving focus, pointer highlighting, outside
dismissal, mobile task actions, 375 px touch targets, and reduced motion.

### Current pattern evidence

The accepted authenticated-control, compact task-card, and Available work
guidance already defines 32 px desktop controls and at least 44 px touch
targets. The supplied production Planner capture reviewed on 2026-08-25 shows
the current desktop density mismatch. Code and shared stories confirm that menu
and Select rows render around 36 px, planned-date and Status rows render at
40 px, and Labels rows remain 44 px at desktop. This is a narrow correction to
an exact accepted Uredan pattern, so additional external-product research would
not change the interaction, insertion point, or hierarchy.

### Options and rejected alternatives

1. Shrink every row at every viewport. Rejected because mobile and coarse
   pointers still require at least 44 px effective targets.
2. Add compact classes only to the Labels picker. Rejected because the same
   density drift would remain across shared menus, Select lists, and adjacent
   task-property pickers.
3. Reduce type size below the established 14/20 control scale. Rejected because
   spacing, not legibility, causes the mismatch.
4. Keep 44 px rows below 768 px and use one 32 px desktop choice-row tier with
   tighter vertical padding across shared primitives and exact picker lists.
   Selected because it restores the existing responsive control contract
   without adding a variant or changing any journey.

### Recommended integration and before/after steps

Keep popup surfaces, triggers, labels, icons, check indicators, separators,
grouping, and option order unchanged. Actionable menu, Select, date, Status,
smart-title, and Labels rows retain a 44 px minimum below 768 px and use a 32 px
minimum at desktop. Reduce desktop vertical item padding to fit that tier;
retain the existing compact horizontal inset unless a picker already uses a
smaller one. Opening and choosing remain two activations before and after;
selection still closes or stays open according to the existing component.

### State, responsive, accessibility, and data contract

- At 375 px and below 768 px, actionable rows remain at least 44 px tall. At
  768, 1280, and 1440 px they use the 32 px visual tier and allow wrapped
  content to grow beyond that minimum when necessary.
- Pointer highlighting, touch selection, arrow keys, Home/End, typeahead,
  Enter, Escape, outside dismissal, focus return, focus rings, and reduced
  motion remain owned by the existing Base UI primitives and picker controls.
- Loading, empty, error, disabled, read-only, offline, pending, rollback, and
  destructive behavior keeps the same content and authority. Compact geometry
  never hides a reason, icon, check state, suggestion marker, or recovery
  action.
- No task data, ownership, entitlement, persistence, browser route,
  application capability, or MCP contract changes.

### Verification plan

- Extend shared DropdownMenu, ContextMenu, Select, planned-date, Status,
  smart-title, and Labels stories or source checks to assert the 44 px mobile
  and 32 px desktop class contract while retaining existing interaction tests.
- Visually inspect representative open menu, Select, and Labels surfaces at
  375 px and 1280 px in light and dark appearance; verify long names, grouped
  choices, keyboard focus, selected checks, and no horizontal overflow.
- Run shared UI tests, Storybook accessibility and build, focused Planner and
  Tasks coverage, formatting, architecture, MCP, lint, typecheck, tests, and
  relevant builds.

## Scroll and feedback state refinement UX impact

### User outcome and frequency

People can immediately tell when more task content exists above or below a
bounded list, see only the scrollbar for the list they are using, distinguish
notification status without a washed-out surface, and identify the highlighted
context-menu action in dark mode. These states occur throughout desktop
planning and whenever action feedback or a task menu appears. Success means the
visual state belongs to the exact active surface and stays clear in every saved
appearance.

### Existing journey and regression surface

The existing Planner, Braindump, Timeline, task-menu, and notification journeys
do not gain a control, destination, modal, focus transition, or step. The
standard-flow step delta is zero. The regression surface is bounded vertical
task scrolling, the continuous horizontal Planner rail, touch-native scrolling,
pointer and keyboard scrollbar access, Base UI context-menu highlighting and
submenus, Sonner action/error notifications, dark mode, reduced motion, and
semantic contrast.

### Current pattern evidence

The current shadcn `scroll-fade` utility was reviewed on 2026-08-09. It applies
a scroll-aware mask to the scrolling element: the bottom edge fades only while
content remains below, the top edge fades only after content moves above, and
no-overflow lists stay crisp. This is more accurate than a permanent gradient
overlay and adapts to every semantic surface without choosing a background
color. The current shadcn menu pattern uses the semantic `accent` surface for a
highlighted item. Uredan already applies `data-[highlighted]:bg-accent`, but its
dark `accent` resolved to the same color as the menu surface, making the state
invisible. Existing action-notification and context-menu research already
covers placement, focus, keyboard, touch, and reduced-motion behavior, so
another product comparison would not change this narrow visual correction.

### Options and rejected alternatives

1. Add fixed top and bottom gradient overlays to every list. Rejected because
   they remain visible without overflow, need surface-specific colors, and can
   cover controls or pointer targets.
2. Keep one application-wide scrollbar activity flag. Rejected because moving
   the pointer anywhere reveals unrelated nested scrollbars at once.
3. Add component-specific dark hover colors or arbitrary toast palette values.
   Rejected because shared semantic tokens already own these states and should
   remain consistent across themes.
4. Apply shadcn's scroll-aware fade to bounded task scrollers, track scrollbar
   activity on the nearest scrolling element, map `accent` to the distinct
   muted semantic surface, and strengthen toast fills from existing semantic
   status tokens. Chosen because it corrects each state without changing its
   interaction contract.

### Recommended integration and before/after steps

Task-list and Timeline scrollers use `scroll-fade` on the element that owns
vertical overflow. A list at its start shows only a bottom fade when more
content remains; mid-scroll shows both; the end shows only the top fade. On a
fine-pointer desktop, hovering a scrollable list reveals only that list's
scrollbar. Direct scrolling or a scroll key temporarily reveals the same owning
scroller. The continuous Planner rail retains its independent horizontal
scrollbar.

Context-menu items and submenu triggers retain their current shadcn
`data-[highlighted]:bg-accent` composition; `accent` now resolves to a surface
that is visibly different from the raised menu in dark and light modes.
Notifications retain their current placement, duration, actions, dismissal,
and status text while using stronger, fully opaque error, warning, success, and
information fills derived from the existing semantic pairs.

### State, responsive, accessibility, and data contract

- Desktop fine pointers get per-scroller hover and activity visibility. Touch
  and coarse pointers retain native scrollbar behavior and do not gain hover
  requirements.
- Keyboard scrolling reveals the nearest owning scroller; focus, menu roving
  navigation, Escape, submenu traversal, toast hotkeys, and focus return do not
  change. Menu highlight continues to include foreground contrast and does not
  communicate meaning by color alone.
- Fades appear only for real overflow and track the available content above and
  below. Loading, empty, error, disabled, and read-only lists use the same
  geometry; a non-overflowing state has no fade.
- Reduced motion removes scrollbar-color transitions. The CSS mask tracks
  scroll position without adding transform motion or a JavaScript scroll
  listener.
- Toast status remains visible through icon, title, and text in addition to
  color. Destructive, optimistic rollback, and dismissal semantics do not
  change.
- No task, ownership, entitlement, persistence, browser route, application
  capability, or MCP contract changes.

### Verification plan

- At 1280 px, hover and scroll two separate Planner task lists and assert only
  the owning list exposes its thumb; verify the horizontal rail stays
  independent. At 375 px, confirm native scrollbar styling remains untouched.
- Render dense task/Braindump and Timeline scrollers and verify no-overflow,
  start, middle, and end fade states without blocking content or controls.
- In light and dark Storybook states, verify context-menu item and submenu
  highlights use a different computed background from the popup and preserve
  pointer/keyboard activation.
- Verify error, warning, success, information, and action notifications use
  opaque semantic surfaces with readable text, retain dismissal/action focus,
  fit at 375 px, and remove transitions under reduced motion.
- Run format, architecture, MCP, lint, typecheck, shared UI tests and Storybook,
  focused Planner/theme Playwright coverage, and the app build.

## Layout and spacing

### Compact authenticated chrome UX impact

#### User outcome and frequency

People should reach Planner content sooner on every device and keep more of the
selected day visible on a phone. This affects every authenticated visit and
every mobile day change. Success means the shared header uses a 48 px content
height, the mobile planning strip fits its existing two-line information into
52 px, and the mobile primary navigation becomes a centered floating capsule
without changing any destination or task action.

#### Existing journey and regression surface

The ordinary journey remains header identity and week controls -> mobile
planning list when applicable -> page content -> Braindump, Planner, or Tasks
navigation. Entry, completion, cancellation, route persistence, focus return,
and the standard-flow step count do not change. The regression surface is the
shared Planner, Tasks, and Settings header; sticky mobile and Tasks chrome;
desktop Braindump rails; loading shells; mobile Quick Add, Sort, Plan, read-only,
popup, and notification clearance; safe areas; and active navigation state.

#### Current pattern evidence

The supplied 375 px production capture reviewed on 2026-08-16 shows the 64 px
header and roughly 68 px planning strip consuming substantial space before the
first task surface. The referenced 21st.dev Bottom Nav Bar demonstrates that a
bounded pill can keep persistent destinations reachable without an edge-to-edge
bar, but its inactive-label hiding and Framer Motion dependency are ornamental,
not required interaction. ADR 0013 already fixes Braindump, Planner, and Tasks
as the three mobile destinations, and the accepted local-first shell research
requires that navigation to remain mounted across route changes. This is a
narrow geometry refinement of those accepted patterns, so additional workflow
research would not change the information hierarchy.

#### Options and rejected alternatives

1. Reduce visible height by shrinking mobile targets below 44 px. Rejected
   because it would trade space for touch and keyboard usability.
2. Copy the reference component, hide inactive labels, and add Framer Motion.
   Rejected because Braindump is not self-explanatory as an icon, hidden labels
   reduce discoverability, the license is unspecified, and the existing token
   and transition system can carry the result.
3. Keep all labels and semantics, shorten the shared header and planning strip,
   and place the three destinations in a floating capsule above the safe area.
   Selected because it removes ornamental chrome without moving or hiding a
   capability.

#### Recommended integration and before/after steps

The shared authenticated header changes from 64 px to 48 px excluding the
platform top safe area. Mobile identity and account targets remain 44 px;
tablet and desktop controls retain the accepted 32 px compact tier. Planner
week controls stay centered and route actions stay aligned.

The mobile planning strip changes from its padded roughly 68 px treatment to a
52 px row. Backlog and each day remain one 44 px target. Backlog keeps its label
and remaining-time line. Each dated tile keeps its day label and uses a compact
secondary row with the abbreviated month and day on the left and remaining time
on the right. Selection, scrolling, date progress disclosure, and sticky
behavior do not change.

The bottom navigation remains fixed for reliable reachability but no longer
paints edge to edge. It is a 56 px high, safe-area-aware, centered capsule with
a 48 px target for each visible icon-and-label item. The active item keeps a
contrast-reviewed semantic surface and `aria-current="page"`; Braindump keeps
its count. A shared mobile-navigation clearance value positions route content,
Quick Add and Planner actions, read-only recovery, popups, menus, and
notifications above the capsule.

Before and after both use one activation to change destination or selected
planning list. The step-count delta is zero.

#### State, responsive, accessibility, and data contract

- At 375 px and below 768 px, the compact planning strip and floating
  navigation retain horizontal scrolling only where the existing day rail owns
  it, avoid document overflow, and respect all safe-area insets. At 768, 1280,
  and 1440 px, only the shared header height changes.
- Pointer, touch, keyboard, focus rings, active states, route persistence, and
  focus return remain unchanged. Touch targets are at least 44 px and all three
  navigation labels remain visible. Reduced motion removes the existing color
  transitions without adding positional animation.
- Loading, empty, error, disabled, read-only, rollback, destructive, offline,
  and entitlement behavior is unchanged. Compact chrome never hides recovery
  actions or claims more vertical space when an error appears.
- No task, date, ownership, entitlement, persistence, browser-route,
  application-capability, or MCP contract changes.

#### Verification plan

- At 375 px with deterministic top, side, and bottom safe areas, assert the
  48 px header content, 52 px planning strip, 56 px capsule, inset capsule
  bounds, 44/48 px targets, content/action clearance, no document overflow,
  and the existing Braindump -> Planner -> Tasks order and active semantics.
- Exercise Planner -> Braindump -> Planner -> Tasks and back with touch and
  keyboard; assert the shared shell and navigation remain mounted.
- Verify loading, empty, dense, read-only, Quick Add open, Tasks menus,
  notifications, light/dark themes, reduced motion, 200% zoom, 767 px, 768 px,
  1280 px, and 1440 px behavior.
- Update the mobile and desktop Planner visual references and run focused
  layout, Planner, Tasks, themes, accessibility, format, architecture, MCP,
  lint, typecheck, tests, and app build gates.

Use a 4 px base unit and prefer the 8 px rhythm for visible layout:

- 4 px: close icon/text adjustment only.
- 8 px: compact inline gap.
- 12 px: dense control padding.
- 16 px: default component and card padding.
- 24 px: section gap.
- 32 px: major region gap.
- 48–64 px: marketing and empty-state breathing room.

Desktop planner:

- One horizontally scrollable, continuous day rail supports planning across
  week boundaries. Initial entry aligns a non-empty destination Backlog or an
  empty week's Monday. After activating the centered Today control, a non-empty
  current-week Backlog remains first; otherwise Today is the first visible day,
  with one 12 px inter-column gutter inward from the visible rail edge.
- Keep the task rail as the default Planner view. **Plan** belongs to each
  loaded day header and opens that day's in-context timeline; it is not a
  duplicate global-header action. **Done** lives in the focused Timeline card
  header and returns to the same day in the rail. At wide desktop widths Plan
  keeps the day's canonical, reorderable task cards on the left and a
  vertically scrollable 24-hour scale on the right. It does not add a top-level
  destination or replace the continuous rail.
- On desktop fine pointers, keep each day's **Sort** and **Plan** actions
  visually quiet until its day header is hovered or contains keyboard focus.
  The planned-time total remains visible at the header's trailing edge. Place
  Sort, then Plan, immediately before that total so hiding or revealing the
  actions never offsets the total. Do not remove either action from the tab
  order; focusing one reveals the action group. Coarse pointers keep it visible
  because hover is unavailable.
- Desktop task-list mode may toggle a bounded **Timeline** inspector at the
  right edge without replacing or nesting the continuous planner scroller. It
  follows the leading visible Planner day, using a small inward offset so a
  user does not need pixel-perfect day alignment. Its date header, collapse
  action, zoom controls, and timeline share one rounded semantic card surface
  that floats above the full-width day rail. Its header may expand the current
  day directly into Plan with one labelled icon action immediately before
  Collapse. Day columns continue behind the translucent panel instead of being
  clipped at a separate flex boundary or replaced by another ambient-gradient
  region. It uses the same task blocks and mutations as Plan. Keep this
  inspector absent below 768 px; mobile continues to use Plan/Done for the
  selected day. The authenticated header
  toggle is a quiet, borderless, icon-only control using the Lucide
  `CalendarClock` icon; its accessible name and tooltip remain **Timeline**.
- Desktop non-modal side panels use the shared side-panel shell. Use one
  near-translucent semantic background, restrained backdrop blur, border, and
  overlay shadow; never repaint the ambient gradient inside or around a panel.
  Keep the panel at the shared inspector layer below the authenticated header
  and portalled menus/popovers. Every panel header starts with its Lucide
  feature icon, visible title, and optional quiet description, and ends with a
  labelled collapse control using `PanelLeftClose` for a left panel or the
  mirrored `PanelRightClose` for a right panel. When a panel has one direct
  transition into a fuller contextual view, place that labelled icon action
  immediately before Collapse instead of making its title or feature icon
  interactive. On desktop, opening a panel slides it a short distance inward
  from its owning edge over 200 ms using transform and opacity only; reduced
  motion makes the change immediate. Dedicated mobile destinations remain flat
  and transparent where their existing responsive contract requires it.
- On today's timeline, the current time reads as a single 2 px `destructive`
  red rule across the full scale width with a small filled dot at its leading
  edge, above hour rules, working-hour bounds, and due markers. It stays red in
  light and dark modes so "now" is never mistaken for a neutral grid line or a
  muted due marker, and it is decorative: the scale keeps its existing
  accessible name and the rule stays `aria-hidden`. Other days show no rule.
- Every timeline exposes compact minus and plus controls with a visible scale
  value. Keep the control borderless and transparent so it reads as part of the
  time scale. Zoom changes only pixels per hour in bounded steps, preserves the
  visible time anchor, and leaves planning increments, working hours, task
  duration, due time, and saved placement unchanged.
- Plan lays active tasks out in their effective day order. Flexible tasks keep
  their manual slots and relative order, while the scheduled-task subsequence
  always occupies its existing scheduled slots from earliest to latest. A
  pointer or keyboard reorder may move flexible work or move a scheduled task
  across flexible slots, but it cannot invert two scheduled starts. Equal
  starts retain their prior relative order. The left list reuses the same
  complete task-card controls, context menu, selection, details, and
  pointer/keyboard reorder contract as the day rail. A task card may be dragged
  onto the scale to save a specific start; keyboard users can focus the same
  automatic Timeline block and move it with the existing arrow commands.
  With a mouse or pen, dragging empty scale space creates one new scheduled
  task for the visible day: the drag sets the snapped start and duration, then
  an inline title field in that slot commits or Escape cancels. A stationary
  click does not create. Touch keeps scrolling and uses the existing composer.
  For Today, flexible work begins at the later of working-hours start or now rounded
  up to the saved planning increment; other days begin at working-hours start.
  A deliberately moved block becomes scheduled and retains its exact time even
  when it is earlier than now; flexible tasks flow around scheduled blocks.
  Preserve that effective day sequence while deriving automatic starts: after
  a scheduled task is encountered, the next automatic task begins no earlier
  than that scheduled block's end. A later item must not appear earlier on the
  scale merely because open time exists before the scheduled block.
  When **Move to tomorrow** changes that list order, insert the moved task or
  selected block before the first scheduled boundary where all of its estimated
  durations fit from working-hours start; otherwise continue after that
  boundary. Use the saved increment and 30-minute unset-duration fallback,
  preserve moved-task order, and never persist an inferred start.
  A stationary primary click or tap on a Timeline task block opens the same
  task-details dialog as its canonical card; Enter or Space supplies the same
  keyboard action. Pointer movement that schedules a block must not also open
  details, and the existing Arrow movement, resize, and automatic-placement
  controls keep their independent behavior. Closing details returns focus to
  the exact Timeline block that opened it.
  Scheduled blocks use the selected visual theme's flat planning-accent tint
  plus the visible word **Scheduled**, while automatic blocks remain neutral.
  Put time metadata above
  the block title instead of compressing it beside the title. Show assigned
  priority, List, and at most two Labels in one quiet wrapping metadata row
  below the title; retain names and compact recognition icons rather than
  relying on color alone. Bottom-edge resize changes the existing planned
  duration. Placement and resize use the saved 5/10/15/30/60-minute increment,
  default 5.
- Keep the client DOM and range query bounded to 28 days. Extend and recycle
  the rail in seven-day increments while preserving the visible scroll anchor,
  focus, exact date-only values, and reduced-motion preference.
- Every Monday already mounted in the continuous desktop rail, including the
  range-start Monday, begins with the same compact week-boundary Backlog
  disclosure showing its relative week and remaining planned time. Activating
  it expands that week's canonical Backlog column in place before Monday;
  collapsing returns focus to the same disclosure. On the current Monday only,
  a non-empty Backlog starts expanded by default. Otherwise the compact
  disclosure remains the standard state. Align a non-empty Backlog first on
  explicit week entry and align Monday first when its Backlog is empty. Do not
  duplicate Backlog tasks inside day columns or reserve a special complete
  range-start Backlog. After any week's Backlog loads empty, keep its compact
  `0m` boundary informational and do not render an expansion action. Make the
  disclosure available when that Backlog contains a task; keep loading and
  failed boundaries expandable so their full status and recovery remain
  reachable. Do not force an already expanded Backlog closed when its last task
  leaves, because that would discard focus or an in-progress composer. If the
  user then collapses it, focus the informational boundary programmatically
  without adding an unavailable action to the ordinary tab order.
- Day columns are 288–320 px wide and separated by open gutters rather than
  enclosing borders.
- Each visible desktop column shows the relative day or weekday, then a quiet
  month-and-day label such as `August 1`. The full date remains accessible.
- Show the sum of incomplete planned time at the right edge of every loaded
  desktop Backlog and current or future day header, including `0m` when the
  loaded list is empty. Keep a past day's `0m` total visible when that day has
  task projections so completed-only days remain inspectable; omit it only
  when the past day has no tasks. Keep a positive past-day total visible so
  unfinished planned work is not hidden. Use the same compact
  hours-and-minutes formatting as the mobile planning strip; loading or failed
  lists show a quiet unavailable value instead of a false zero. Hovering or
  activating an available total opens its anchored task-progress breakdown.
  Start with one overall progress bar whose fill is completed task count over
  all task projections. Follow it with Lists, Labels, and Priority sections;
  every row pairs its own completed-over-total count and count-based progress
  bar with remaining planned time. Include completed tasks in each matching
  segment. A task without a duration still contributes to the applicable
  progress counts while adding `0m` rather than a fabricated estimate.
- Braindump is a pinned 320 px left rail on wide viewports and a dedicated
  mobile destination. In the authenticated desktop header, keep the Uredan mark
  as an independent Planner link and place a separate icon-only Inbox toggle
  immediately after it on Planner and Tasks. Do not attach the Alpha flag to
  authenticated app identities. Expose the toggle's Braindump name and
  expanded state without merging either action into the identity. Give
  Braindump, Planner, and Tasks the same 32 px compact control height, 16 px
  Lucide glyph size, foreground treatment, and 4 px inter-control gap; do not
  separate them with an ornamental rule. Collapsing removes the rail and its
  grid column completely; it does not leave a restore strip or empty
  full-height surface. Preserve the state while navigating between Planner and
  Tasks, keep focus on the Inbox toggle, and pin the expanded rail only along
  the horizontal scrolling axis.
- Opening task details uses a centered, bounded modal dialog without changing
  the planner rail geometry or horizontal scroll position. The dialog becomes
  a safe-area-aware full-screen surface below 768 px.
- One full-width planner scroller owns desktop horizontal overflow across the
  rail and weekly columns. Do not add a nested week-only scrollbar beside the
  rail. Keep the desktop planner shell at a definite viewport height that
  subtracts the complete authenticated header, including its divider, so this
  scrollbar stays at the bottom edge without giving the document an idle
  vertical scroll range. When a day is dense, scroll that day's content
  vertically inside its column instead of growing the document.
- On fine-pointer desktops, render themed app scrollbars with a thin neutral
  thumb, transparent track, rounded ends, and the existing paired semantic
  border tokens so they remain quiet in both light and dark modes. Reveal only
  the nearest scroll container while it is hovered, directly scrolled, or
  receives keyboard scroll input; do not reveal every nested application
  scrollbar because the pointer moved elsewhere. Fade an activity-only thumb
  away after scrolling stops, but keep the hovered container available for
  direct pointer navigation. Reduced motion changes visibility immediately.
  Preserve native overlay and auto-hiding behavior on touch devices, native
  scroll mechanics, and each scrollbar gutter as its own pointer-owned
  navigation surface.
- On a desktop fine pointer, primary-button drag on non-interactive Weekly
  Backlog or day background directly pans that scroller. Keep the standard
  cursor at rest and show `grabbing` only after the horizontal threshold turns
  the press into an active pan. Do not start rail panning from task
  cards, controls, editable content, the pinned Braindump, or native scrollbar
  gutters. Keep movement one-to-one with the pointer and stop without inertia
  or snapping; trackpad, wheel, keyboard, and mobile touch navigation remain
  available through their existing paths.
- Sort is a one-shot canonical reorder of one loaded day, not a persistent view
  mode. Its anchored menu offers Priority, Shortest, Longest, Newest, Oldest,
  and List. It sorts only flexible tasks within their active or completed group,
  keeps scheduled tasks in their existing slots, preserves equal-value order,
  and leaves unknown duration or creation metadata last. List sorting follows
  the active List order supplied by Tasks, followed by unassigned or unavailable
  Lists. A failed save restores the complete prior day order, and ordinary drag
  reordering remains available after sorting.
- The header remains visually light and shows the mark-only app identity,
  icon-labelled Planner and Tasks links, seven-day previous/next navigation
  centered around an icon-only **Return to Today** circle, and account controls.
  Do not repeat the Uredan wordmark beside the mark in authenticated navigation.
  Its translucent semantic surface and restrained backdrop blur let the
  ambient canvas remain visible without weakening foreground contrast.
  Activating the circle selects Today and restores the current week with a
  non-empty Backlog left-aligned before Monday or, when that Backlog is empty,
  Today left-aligned. Initial desktop entry and both week arrows keep their
  separate conditional Backlog-or-Monday week anchor.

Mobile planner:

- Under 768 px, show one selected day rather than compressed columns.
- The selected day's contextual **Sort** and **Plan** actions are small circular
  floating controls immediately left of the existing Add circle, ordered Sort,
  Plan, Add. Do not reserve a second header row above the list. Sort and Plan
  are absent for Backlog and Braindump because neither represents a selected
  planned day. **Done** remains inside the focused Timeline card. Plan keeps the
  existing date strip and bottom navigation, owns vertical scrolling for its
  24-hour scale, and introduces no horizontal overflow.
- Keep the visible week's Backlog in a fixed segment beside an independently
  scrollable Monday-Sunday strip. On mobile Planner entry and after date
  navigation, bring the selected date into view without moving focus. Use no
  vertical gutter between the authenticated header and this planning strip.
  Keep the compact 52 px strip sticky immediately below the header, including the device's
  top safe-area inset, and use their shared edge as a single divider. A visible
  dismissible notice may temporarily sit between the two surfaces. Use bottom
  navigation in the fixed order Braindump, Planner, Tasks. Render those
  destinations as one centered 56 px floating capsule above the bottom safe
  area, with three visible icon-and-label targets and a semantic active pill. Planner
  remains the default view when `/planner` opens. Keep Account in the
  authenticated header instead of duplicating it in bottom navigation.
  The planning strip and bottom navigation use the same translucent semantic
  surface and restrained backdrop blur as the authenticated header.
- Mark the active bottom-navigation item with `aria-current="page"` and a
  visible semantic accent surface plus foreground contrast; do not rely on a
  subtle text-color change alone.
- Keep the dedicated Braindump destination on the same flat, borderless outer
  list surface as the selected planner day. Its composer and task rows retain
  their own compact elevation; do not wrap the complete mobile list in another
  rounded card.
- Show remaining planned time for Backlog and each day in the mobile
  planning-list row, including `0m` when a loaded list is empty. Values below
  one hour use minutes; values of one hour or more use compact hours and
  minutes, such as `1h`, `1h 10m`, or `6h 45m`. In every dated tile, place a
  compact date such as `Aug 17` at the left of the secondary row and the planned
  time at its right. Do not repeat the selected date or its total in a second
  header above the task list. Each unselected day is one button that selects
  that date. The selected day's same date-and-total button instead opens its
  anchored task-progress breakdown; do not
  add a second adjacent duration trigger. Tapping an unselected date selects it
  without also opening the breakdown, so every activation has one outcome.
- A horizontal swipe that begins on non-interactive empty day space moves one
  day. Crossing Sunday or Monday loads the adjacent week. Task rows, form
  controls, and popovers never initiate day navigation.
- Task details use the same modal focus boundary as desktop and fill the mobile
  viewport with an explicit Close action.
- A sparse selected day or Braindump fills the available canvas without making
  the document taller than the mobile viewport. Page-level vertical scrolling
  begins only when visible content needs it; fixed bottom navigation and its
  reserved safe-area clearance do not create empty scroll range.
- Avoid page-level horizontal overflow.
- Bottom controls respect safe-area insets.

Authenticated navigation and Tasks:

- Planner remains the default and primary execution view. Keep the bounded
  desktop Braindump rail available on both Planner and Tasks, using one
  canonical no-placement projection and the same capture/card anatomy. Do not
  add another planning rail, task store, or top-level destination.
- Planner may place one 48 px, owner-configured quick-links rail before its
  scrollable work surface on desktop. Keep it flush with the physical left
  content edge with one quiet right divider; the rail and Planner scroller fill
  the remaining shell height, meet without an outer gutter, and let the
  scroller reach the physical right and bottom content edges. Keep spacing
  inside the Planner: its inner work layout uses a 12 px top/bottom inset, and
  an expanded Braindump/work panel also uses a 12 px leading inset plus the
  existing 12 px gap before Backlog/day columns. Remove that horizontal inset
  when the work panel is collapsed so no empty page gutter remains. Do not
  render a heading, outer rounded card, visible item labels, or an inward page
  gutter, including when the quick-links rail is dismissed. Every shortcut,
  `+`, and Dismiss control is a 32 px icon-only button with a complete accessible
  name, shared right-side Tooltip on hover and keyboard focus, and focus ring.
  It curates shortcuts to existing smart
  views, one-property List/priority filters, and configured work-source panels;
  it is not a task library, saved-view editor, provider surface, or top-level
  destination. Task shortcuts filter only the already-loaded Planner range and
  disable ambiguous partial-list drag/reorder, while source shortcuts expand
  and select the canonical Braindump/Available work rail. The configured icons
  reorder directly by pointer or keyboard drag, with named Move up/down item
  actions as the non-drag path. Right-click or Shift+F10 opens per-item options:
  task views may toggle **Display empty days**, every item may add a short
  divider immediately above itself, and order/removal remain available. The
  **Today** shortcut with empty days off is a strict saved-local date scope:
  render only the Today column, keep it mounted while empty or recovering, and
  suppress every weekly Backlog and non-Today column even when it contains
  tasks, repeat projections, Calendar events, loading, or errors. Other task
  filters continue preserving nonempty and recoverable dates. Put the
  quiet `+` after the configured items, reveal it on hover or keyboard focus,
  and use an anchored grouped add popover. Keep a reversible icon-only Dismiss
  action at the bottom and an account-synced recovery toggle in Settings ->
  Appearance. Persist visibility, order, dividers, and per-view empty-day
  behavior as one owner-scoped snapshot. Begin Planner and Settings from the
  server value, refresh it after focus recovery, and use an owner-partitioned
  local copy only for one-time migration and offline viewing. Online edits are
  confirmation-first; keep the last confirmed snapshot when saving fails.
  Offline restore may use configured shortcuts but does not offer configuration
  writes. Below 768 px, do not render the rail or add a fourth destination.
  Instead, place one borderless ghost Views icon in the Planner top-navigation
  action area for both Planner and Braindump. It opens a labelled, swipe-down
  dismissible Base UI Drawer with configured and additional views; a full-height
  Manage state provides visible drag handles, disclosure options, removal, and
  Add. Keep 44 px touch targets, return focus to the trigger after swipe,
  Escape, outside press, activation, or Done, and surface an active-view chip
  in either mobile destination. Right-align the three mobile range controls in
  their available header region immediately before the action cluster; keep
  desktop controls centered. Mobile always renders one selected day, and Today
  selects only the saved-local Today date. An untouched Planner or Braindump
  composer inherits an active List or priority filter, including Important as
  High, while existing drafts and non-writable smart views remain unchanged.
  The desktop rail visibility setting does not hide mobile Views.
  The complete contract is in [the Planner quick links UX impact
  brief](../research/planner-quick-links-sidebar-ux.md).
- Tasks is the single library destination for Today, Upcoming, All, Important,
  Overdue, Completed, saved views, Lists, labels, search, filters, Import,
  task attachments, Archived items, and Trash. Attachments use one secondary
  **Files** view with **Photos** and **Files** filters; neither filter becomes a
  top-level application destination.
- Desktop adds one Tasks link to the light authenticated header. Inside Tasks,
  keep the Braindump work rail first, then the local task-library sidebar and
  one result pane. The Braindump rail is absent below 768 px, where the existing
  dedicated mobile destination owns capture.
- Treat Tasks as the same ambient authenticated canvas as Planner. On desktop,
  render the Braindump rail, local task-library sidebar, and result pane as
  aligned sibling surfaces with rounded borders, near-translucent semantic
  backgrounds, restrained backdrop blur, and open 12 px gutters between them.
  Do not let an opaque full-height sidebar or result wrapper cover the selected
  theme. Below 768 px, keep the task-library view flat and borderless rather
  than wrapping the whole mobile destination in a card.
- Align the expanded Braindump panel's top edge with the Tasks local-navigation
  surface. Its header identity toggle shares the Planner collapse state;
  closing the rail returns the full 320 px plus gutter to the task library
  without hiding or relocating local navigation.
- Mobile exposes Tasks in bottom navigation and uses a compact labelled view
  selector instead of compressing a sidebar.
- Smart and saved views, individual Lists, labels, search, Import, Archived
  items, and Trash are secondary task-library navigation, not top-level app
  destinations.
- Keep **Files** and task selection visible in the task-result action cluster.
  Put **Import tasks** and the selected List or saved-view maintenance actions
  in one labelled overflow menu rendered last. Render the icon-only Filters
  control immediately before that overflow. Both use the quiet borderless
  treatment with complete accessible names, hover labels, and the shared focus
  ring; expanded Filters keeps a selected semantic surface. Preserve the
  existing direct, Undo, or named-confirmation boundary of each action when it
  moves into the menu.
- A predefined smart view may be hidden from navigation through that overflow.
  Store this as a versioned device-local presentation preference, keep direct
  URLs valid, and expose a named restore action for every hidden view in the
  same menu. Never delete or broaden a smart-view query because it is hidden.
- Keep selected task view, search, filters, sort, and pagination in the URL
  where applicable so browser Back restores context.
- Keep Tasks search, filter, and sort controls collapsed by default behind one
  **Filters** disclosure beside the local add/actions cluster. Automatically
  reveal the surface whenever a search, filter, or non-default sort is active;
  closing it returns focus to the disclosure. Compact select triggers use
  sentence case and pair the criterion with its current value, for example
  **Priority: Any** and **Sort: Default**.
- Today shows each active task at most once, grouped in this order: Overdue,
  Due today, Planned today. Upcoming uses the next future due or planned date;
  Important means incomplete high-priority work; Completed is recent-first.
- Search matches titles and notes. Use explicit Load more with stable cursor
  ordering rather than infinite scrolling. Manual order is available only
  where one stable destination owns that order.
- In a complete, unfiltered active List using Default sort, task cards use the
  ordinary card-surface pointer drag contract to change that List's manual
  order. Keep the named Move up/down actions as the keyboard, touch, and
  no-pointer alternative. Moving a List card never changes its planned day,
  Backlog week, completion lane, List membership, due data, or other task
  properties. When reordered List tasks already share one planned day, mirror
  only their new relative order into that day by reusing their existing Planner
  sort slots. Search, filters, saved views, Smart Views, labels, Trash,
  non-default sorts, and incomplete cursor results remain non-draggable.
- Active Lists and global labels are stable owner-managed sidebar orders. On
  desktop, dragging their complete named row reorders them directly without a
  permanent grip. Keep Move up/down in the selected view overflow as the
  keyboard and no-pointer equivalent. Mobile keeps the labelled selector and
  must not depend on drag.

### Compact task-card rhythm UX impact

#### User outcome and frequency

People should scan a planned day as one compact sequence: time, title, then the
task actions and metadata that belong to that title. This affects every Planner
visit and every future planned-repeat projection. Success means timing values,
the title, and the action row read as one unit, while adjacent task surfaces use
one quiet compact gap.

#### Existing journey and regression surface

The journey remains open Planner, read a title, and use the same inline
property, completion, details, drag, or keyboard controls. A planned-repeat
projection remains passive and non-focusable. The standard-flow step delta is
zero. The regression surface is long and attachment-backed titles; duration-only
and scheduled-time rows; wrapped property actions; active, completed, read-only,
and future-repeat surfaces; desktop pointer and keyboard use; 375 px touch use;
and drag insertion spacing.

#### Current pattern evidence

The shared task-card anatomy already places timing above the title and the
completion action first below it. The accepted recurrence pattern requires a
future projection to use the same compact surface and metadata hierarchy while
remaining distinct through a dashed border and repeat glyph. The current
implementation keeps a full control-height pocket around timing and duplicates
the future projection's title, duration, and metadata layout, allowing those
surfaces to drift. A later audit also found that an inactive zero-height Planner
drag insertion target consumed an extra grid gap before the first canonical
card, while a first future-repeat projection had no insertion target and kept
the intended composer-to-list rhythm. These are narrow corrections to the same
accepted pattern, so external workflow research would not change the
information hierarchy or interaction choice.

#### Options and rejected alternatives

1. Keep separate canonical and future-repeat markup and tune both by eye.
   Rejected because spacing and duration placement can diverge again.
2. Render a future projection as a canonical interactive `TaskCard`. Rejected
   because a projection has no task ID, controls, details, focus stop, drag, or
   mutation path.
3. Share the passive card anatomy and timing row while supplying canonical or
   future-repeat actions separately. Selected because both surfaces retain the
   same hierarchy without giving a projection false affordances.

#### Recommended integration and before/after steps

Use one shared card layout for timing, title, and the following action row.
Align the leading scheduled-time or duration text with the title's leading
edge. Remove redundant title-to-row padding while preserving each control's
effective target. Place future-repeat duration in that same leading timing row,
without a clock icon, and keep its repeat glyph and passive metadata in the
shared action row. Use one 4 px inactive gap between every canonical task and
future-repeat surface; drag insertion may expand it only while targeted. No
inactive insertion target may add visible spacing before or between canonical
cards. The composer remains outside the task stack with its separate 8 px gap.
No action, destination, focus transition, or completion step changes.

#### State, responsive, accessibility, and data contract

- At 375 px, interactive timing and task actions retain at least 44 px effective
  targets; compact desktop controls retain their existing 32 px target tier.
- Long titles and action metadata wrap without clipping or horizontal overflow.
  Keyboard order, focus rings, popover focus return, pointer drag boundaries,
  touch movement, reduced motion, and read-only behavior do not change.
- Future-repeat surfaces keep `role="note"`, their complete accessible summary,
  dashed distinction, and no interactive descendant or task identity.
- Loading, empty, error, disabled, optimistic rollback, destructive, ownership,
  persistence, browser route, capability, and MCP behavior do not change.

#### Verification plan

- In shared stories, measure leading timing/title alignment, title-to-action
  rhythm, 44 px mobile targets, 32 px desktop controls, long-title wrapping,
  and a future repeat with duration and complete metadata.
- Assert canonical and future-repeat surfaces share the 4 px `TaskList` rhythm,
  including the boundary between the final canonical task and first preview.
- Measure the composer-to-first-surface boundary for both a canonical card and
  a future-repeat-only day at desktop and 375 px; both retain the 8 px outer
  rhythm while inactive insertion targets consume no additional space.
- Re-run focused Planner browser coverage at 375 px and 1280 px for duration
  editing, scheduled time, action wrapping, passive recurrence projections,
  and horizontal overflow, followed by UI tests, Storybook accessibility,
  formatting, lint, typecheck, and relevant builds.

### Icon-only task-card actions UX impact

#### User outcome and frequency

People can scan a task's title without an action row of value strings competing
for horizontal space, and without that row changing width or wrapping when they
point at a card. This affects every Planner, Braindump, Tasks, Plan, and
expanded checklist-card visit. Success means the action row is one icon strip
in every state, at every pointer type and viewport; checklist progress keeps its
`completed/total` count beside its glyph at all times; and every other action
keeps its value in its accessible name, hover title, and task details.

#### Existing journey and regression surface

The journey remains scan a task, then activate the same completion, Status,
priority, duration, List, due-date, Labels, repeat, checklist, source, or
overflow action in the same DOM and focus order. The standard-flow step delta
is zero. The regression surface is assigned and unset properties; hover,
keyboard, and selection state; checklist progress on passive, popover, and
expandable cards; completed and read-only cards; nested checklist cards; long
List and Label names and wrapping; 375 px touch use; 200% zoom; passive
planned-repeat previews; and card details, selection, and drag activation.

#### Current pattern evidence

The accepted compact-task-card research already keeps truly unset actions
mounted in stable order, collapses them at fine-pointer rest, and reveals them
on card hover, `focus-within`, or selection; coarse pointers keep every writable
icon reachable. ADR 0021 established the bounded Labels presentation: a colored
tag glyph, at most two names, then a count. The earlier value-aware correction
kept every assigned value permanently visible, which restored a dense row of
**High priority**, Status, due, **Repeating**, reminder, checklist, and source
strings beside the List and Label names.
[ADR 0038](../adr/0038-hover-revealed-task-card-action-names.md) removed those
resting strings but kept revealing an assigned List and Labels name on hover,
`focus-within`, or selection, and kept both names visible on coarse pointers.
Using that treatment showed two problems: the hovered card widens its controls
and can wrap while its neighbours stay compact, and the same rule hid checklist
`completed/total` progress, which is a state readout rather than an action name
and cannot be recovered from the checklist glyph. The user supplied the explicit
product decision recorded in
[ADR 0047](../adr/0047-icon-only-task-card-actions.md): every action is
icon-only in every state, and checklist progress is always visible. This tightens
an accepted presentation rather than introducing a control or a step, so
additional workflow research would not change its insertion point or outcome.

#### Options and rejected alternatives

1. Keep every assigned value visible at rest. Rejected because the repeated
   strings crowd 288 px planner columns and outweigh the title.
2. Reveal every assigned value on hover. Rejected because a hovered row would
   then expand into the same crowded field dashboard, and priority, Status,
   due, repeat, reminder, and source already read from their icons, accessible
   names, and task-library grouping.
3. Keep every action icon-only at rest and reveal only assigned List and Labels
   names on card hover, `focus-within`, or selection, keeping both visible on
   coarse pointers. Rejected after use: the reveal widens controls and can wrap
   the row of exactly the card being pointed at, it specifies two divergent
   presentations, and the recognition it buys is already carried by each List
   and Label glyph's chosen color and icon.
4. Hide every action name in every state, and exempt checklist `completed/total`
   progress from the action-text rule because it is a state readout rather than
   an action label. Selected because the row keeps one stable width under the
   pointer, desktop and touch present the same strip, and the one value a glyph
   genuinely cannot carry stays readable without hover.

#### Recommended integration and before/after steps

Canonical task cards render no action name in any state. Completion, Status,
priority, duration, List, due date, Labels, repeat, reminder, work sessions,
and read-only source stay icon-only when the card is at rest, hovered, focused,
selected, touched, or narrow. Labels keep colored tag glyphs for at most two
labels and render neither their names nor the `+n` count. A truly unset Status,
priority, duration, List, due-date, or Labels control still stays collapsed at
desktop fine-pointer rest and reveals only its icon, never **Add** or **No
value** copy.

Checklist progress is the one exception, because it is a state readout rather
than an action label: a card with a checklist always renders `completed/total`
beside its checklist glyph, on the passive indicator, the popover trigger, and
the expandable card's disclosure button alike. The count is `aria-hidden`
because its control already carries the complete accessible name.

Every action remains one activation before and after. Hover, focus, and
selection must not reorder controls, change a control's width, move focus, open
a surface, or shift the timing metadata above the title. Scheduled time, planned
duration, and the checklist duration total remain visible above the title
because they are execution metadata rather than action labels. Passive
planned-repeat previews retain their always-readable metadata because they have
no action row.

#### State, responsive, accessibility, and data contract

- Desktop fine-pointer cards show no action name at rest, on hover, on
  `focus-within`, or when selected; only unset controls change, revealing their
  icons. The existing 120 ms visual feedback applies to that unset reveal;
  reduced motion makes it immediate. Hover reveals only that card's direct
  action row, keeping sibling checklist cards at rest.
- An open property popup keeps every unset control in that card's direct action
  row revealed. Moving into the portalled editor must not collapse siblings,
  rewrap the row or move its anchor during an edit. A nested editor also holds
  its ancestors' direct rows so they cannot move it; sibling cards remain
  independent. Resting density returns after close and focus return.
- At 375 px and on coarse pointers the action row matches desktop: names stay
  hidden, checklist progress stays readable, and every applicable action icon
  keeps at least a 44 px effective target. Icon-only actions keep complete
  accessible names, the visible mobile actions menu, and task details, so touch
  never depends on hover.
- Every icon-only action keeps its complete accessible name and matching hover
  title, because that is now the only textual affordance for Status, priority,
  List, due date, Labels, repeat, reminder, and source. Meaning never depends on
  a revealed string or on color alone.
- Checklist progress stays inside its control's existing target and does not
  push the row into a new line at 288 px or 375 px; long List and Label values
  no longer widen a control at all. Nested cards retain independent direct
  action rows; expansion never reorders child or sibling controls.
- Loading, empty, error, disabled, read-only, offline, rollback, destructive,
  and completed behavior keeps the same icons, accessible names, focus order,
  and mutation authority.
- No task data, ownership, entitlement, persistence, browser route, application
  capability, or MCP contract changes.

#### Verification plan

- Add shared Storybook interaction coverage that keeps priority, Status, List,
  due date, Labels, recurrence, reminder, and source text absent at rest, under
  `focus-within`, and while selected, without empty copy or changed DOM order,
  and confirms Complete or Reopen is icon-only.
- Assert checklist `completed/total` is visible and correct at rest on the
  passive indicator and the expandable card's disclosure button, and that it
  stays visible through focus and blur.
- At 375 px, assert the action names stay hidden, checklist progress stays
  readable, every applicable action remains visible, named, and at least 44 px,
  and the mobile menu still exposes property names.
- Cover completed, read-only, nested checklist, long-name, and reduced-motion
  states. Confirm passive planned-repeat metadata is unchanged and no card or
  document horizontal overflow is introduced at 288 px or 375 px.
- Re-run shared UI and Storybook tests, focused desktop/mobile Planner and
  Tasks browser coverage including real pointer hover, refreshed visual
  baselines, formatting, architecture, MCP, lint, typecheck, and relevant
  builds.

### Task-card note preview UX impact

#### User outcome and frequency

People can read the title and enough of the visible note excerpt to recognize a
task while scanning any card, including narrow Planner columns and mobile
layouts. This is part of every task scan. Success means titles wrap in full,
while notes show at most two wrapped lines with an ellipsis and never overflow
the card.

#### Existing journey and regression surface

The journey remains open Planner or Tasks, scan a card, then use the same
details, completion, property, drag, or keyboard controls. The standard-flow
step delta is zero. The affected shared `TaskCard` also appears in Braindump,
Plan, task-library results, and expanded checklist children; the same passive
layout is used by planned-repeat previews. The regression surface is Markdown
links and long tokens, attachment-backed cards, completed and read-only states,
action-row wrapping, 375 px layouts, 200% zoom, and card-surface activation.

#### Current pattern evidence

The accepted compact task-card guidance already requires long titles and action
metadata to wrap without horizontal overflow, and the shared Markdown renderer
already bounds compact content and breaks long links. The earlier single-line
note treatment clipped useful context, while an unlimited note preview lets a
long note dominate the compact card stack. This is a narrow density decision
inside that existing pattern; external workflow research would not change the
insertion point or information hierarchy.

#### Options and rejected alternatives

1. Keep note excerpts to one line. Rejected because the visible text exposes
   too little context in ordinary task cards.
2. Hide notes from compact cards. Rejected because it removes existing scanning
   context from every projection.
3. Let note content wrap without a line limit. Rejected because long notes can
   dominate a compact day or task list.
4. Clamp note content to two wrapped lines with an ellipsis. Selected because
   it preserves useful scanning context and a predictable card rhythm while
   the existing details action retains the complete note.

#### Recommended integration and before/after steps

Keep the existing title-first card anatomy and note position. Replace only the
note excerpt's single-line or unlimited presentation with a two-line clamp and
word breaking for canonical cards and passive planned-repeat previews. Scanning,
opening details, and every mutation keep the same action count and focus
behavior.

#### State, responsive, accessibility, and data contract

- Desktop, 375 px mobile, touch, keyboard, focus, and reduced-motion behavior
  do not change; the note preview grows to at most two lines at every width.
- Markdown links and unbroken tokens remain contained, ordinary sentence
  whitespace wraps naturally, and overflowing note content ends with an
  ellipsis. Attachment thumbnails and action controls retain their current
  space and effective touch targets. The complete note remains available in
  task details and in the card's existing accessible metadata.
- Loading, empty, error, disabled, read-only, completed, rollback, destructive,
  ownership, entitlement, persistence, browser route, capability, and MCP
  behavior do not change.

#### Verification plan

- Extend the shared narrow-card and planned-repeat stories with two-line clamp,
  hidden-overflow, and host-level horizontal-overflow assertions.
- Retain static component coverage for the clamp and wrapping classes and rerun
  the existing long-title Planner layout check at desktop and 375 px.
- Run focused shared UI and Storybook tests plus formatting, architecture, MCP,
  lint, typecheck, and relevant build gates.

Task stacks:

- Use the shared `TaskList` layout wherever canonical task cards or passive
  future-repeat projections are stacked vertically, including Planner days,
  Braindump, Plan, and Tasks results. Keep one compact 4 px card gap across
  these projections; composers, section headings, empty states, and load/retry
  controls remain outside the task stack and retain the 8 px layout rhythm.
  Drag insertion targets may expand the shared gap but must return to the same
  compact rhythm when inactive.

Week and day labels:

- Weeks start on Monday and end on Sunday in the user's saved timezone.
- Previous- and next-week controls select the destination week's Monday. Day
  navigation may preserve a selected weekday, but a week jump never lands in
  the middle of the destination week.
- Use `This week`, `Last week`, and `Next week` for visible relative-week
  context such as Backlog disclosures, then `2 weeks ago` or `In 2 weeks`.
- Whenever visible, label the current local day `Today` and the following local
  day `Tomorrow`. Use weekday labels for every other column.
- Keep the full weekday, month, day, and year in accessible names even when
  the visible label is relative.

### Start-of-week review

On the first normal Planner entry on Monday in the saved timezone, the product
may present the summary-only weekly review accepted by
[ADR 0021](../adr/0021-start-of-week-review-step.md) as an opaque full-screen
modal above the complete authenticated application. Keep the underlying
Planner header, notices, navigation, Braindump, and day rail mounted in their
normal geometry and make them inert; the review must not replace, hide, or push
application content. Do not add a permanent navigation item, ritual sidebar,
or settings surface.

Label the surface **Weekly review · Step 1** and **Last week in review**. Show
the exact previous Monday-Sunday range, currently completed task count, planned
estimates on that completed work, and a read-only `Worked on` list. Never label
planned estimates as actual or tracked time, and do not add a productivity
score, chart, celebration, objective, reflection field, or backlog mutation.

**Continue to planner** saves the current review week to the authenticated
account before closing, then returns focus to the authenticated header
identity. The completion is shared across devices. **Skip for now**, Escape,
and cancellation close without acknowledgement. Summary errors offer Retry
and Skip; completion errors keep the modal open with retry and Skip. Empty
weeks keep the same factual range and continuation. Read-only access can view
and complete the recap, while offline restore opens the cached Planner
directly. The modal fills the visual viewport, traps focus, uses an opaque
semantic canvas, respects safe areas, retains 44 px targets and wrapped task
titles, and removes transform motion under reduced motion.

Step two is not present until backlog planning receives its own reviewed
interaction and data contract. Do not ship an empty, disabled, or implied next
screen.

## Browser chrome and installed surfaces

The website and app opt into `viewport-fit=cover`. Both resolve browser theme
color to their current neutral light or dark canvas; browser metadata never
uses a gradient. Page backgrounds extend to every device edge while
interactive content, sticky headers, bottom navigation, and legal/footer
content remain inside `env(safe-area-inset-*)`.

Authenticated sticky headers, mobile planning navigation, mobile bottom
navigation, and the desktop Braindump rail use a near-translucent semantic
surface with restrained backdrop blur. This chrome may reveal the low-chroma
ambient canvas, but ordinary task cards, selected navigation items, dialogs,
menus, and semantic messages retain their own contrast-reviewed surfaces.

The public website remains a browser-first marketing surface. The
authenticated planner may run in standalone display mode when installed. An
installed launch starts at `/planner`, uses the static day-phase app icon, and
applies the same saved runtime appearance as the browser after launch. Manifest
splash color remains a deterministic light neutral because a static manifest
cannot reliably encode a per-user preference.

Offline task state follows the durable owner-partitioned replica and semantic
outbox accepted by
[ADR 0010](../adr/0010-offline-first-task-sync.md). Label every local mutation
as saved on this device until server acknowledgement. Browser-only operations
such as notification permission and file selection remain unavailable
offline, and server authority still governs entitlement and reconciliation.

### Alpha access notice

While the unlimited alpha access policy in
[ADR 0053](../adr/0053-defer-payments-and-remove-billing.md) is active, the website and
authenticated product initially show one compact inline notice that names the
alpha state and says access is free without a time limit. Use a quiet Stone surface, a visible `Alpha` label, normal sentence
case, and one labelled Close action. Dismissal persists in device-local storage
for the current origin and never changes entitlement.

While visible, the Close action is the notice's only focus stop, has a 44 px
effective touch target, and returns keyboard focus to the local header identity
after dismissal. The notice is not urgent, modal, an alert, or a live region.
It wraps without horizontal scrolling at 375 px and remains inside safe-area
content gutters.

The primary website may keep one compact neutral `Alpha` status flag over its
header identity whether or not the notice is visible. Authenticated app and
sign-in identities omit the flag; the in-product notice carries the alpha
explanation. Where used, the flag is visible text, not color-only meaning, and
is a non-interactive layer separate from the logo asset and its accessible
name. It must not consume layout width, enlarge the identity hit target, or
obscure the identity's recognition. Do not add it to favicons, installed icons,
social artwork, or offline marks. Do not use the identity gradient, warning
color, motion, or a status flag without the full explanatory sentence being
available before dismissal.

## Surface and elevation

- Page canvas: Stone-50 in light mode and Stone-900 in dark mode, optionally
  with the selected low-chroma ambient gradient.
- Planner day regions: flat and borderless.
- Hover rows use the paired semantic accent surface. Selected task rows use the
  dedicated paired selection surface plus its stronger border and existing
  ring; selected state remains exposed structurally and never relies on color
  alone. Native text selection uses the same stronger paired highlight with a
  contrasting foreground.
- Muted or completed regions: the paired semantic muted surface.
- Task rows: an opaque semantic card surface with one restrained, low soft
  shadow and no strong default outline. Selection and focus may add their
  semantic border or ring. Drag hover uses a quiet insertion gap plus, when
  useful, a one-pixel inset destination boundary rather than a focus ring.
- Planner task rows use an 8 px horizontal inset without redundant exterior
  padding around their title and action rows. Let the title wrap to every line
  it needs without clipping. Keep the same explicit vertical inset above and
  below a one-line or wrapped title instead of relying on a minimum height that
  compresses multi-line padding. Without a persisted Timeline start, keep an
  assigned planned-time control at the title row's top-right edge. When a task
  has a persisted start, show a compact `HH:mm · duration` row above the title:
  scheduled time and planned duration remain separate labelled controls, each
  opens its own anchored editor, and the separator is presentation-only. Every
  value in that leading row shares one optical baseline, so a value that also
  carries an icon shifts the icon with its text instead of leaving the glyph
  centered on the taller control box. In
  read-only or completed state the same values remain visible without mutation
  controls. For an incomplete task on Today,
  change only that text to the semantic warning color after the start passes;
  future starts and completed tasks keep the planning-accent treatment. The completion control is the first item in
  the same wrapping action group as the remaining task actions. It occupies
  only one action-row height, and every wrapped line begins at the action
  group's leading edge rather than after a reserved completion column. Keep effective control targets accessible while avoiding empty
  padding around the compact anatomy.
- A dense day keeps one vertical content scroller. Its terminal reorder target
  may overlap the lower edge of the last active card for hit testing, but must
  not use negative bottom spacing that pulls the Completed disclosure over the
  card. Active tasks, the Completed disclosure, and expanded completed tasks
  remain in normal document order inside that scroller.
- Completed planned-day tasks remain on that day's Timeline as muted blocks
  labelled **Completed**. Before an explicit correction, end the block at the
  saved completion time and derive its start from the task estimate. Let the
  owner drag the block or use Up/Down and Shift+Up/Down to correct its start,
  and expose the same bottom-edge pointer/touch and keyboard duration resize as
  active blocks. Persist the corrected fixed start, duration, and completion
  end atomically within the task's planned local day. Keep the completed
  treatment throughout the interaction and do not expose reset-to-automatic,
  because a history block has no automatic active placement to restore.
- Keep the Completed disclosure on the flat day surface without a separator
  border. Completed Planner cards use the same near-transparent 35% muted
  semantic surface as future planned-repeat projections while their foreground
  content remains fully legible; restore the opaque card surface on hover and
  `focus-within`.
  Earlier-day active task cards and inline composers retain their separate 70%
  reversible opacity treatment without dimming the day header or blocking any
  control. A completed card keeps its completed surface even on an earlier day.
- Overlays only: a soft two-part shadow.

Keep task elevation quieter than dialogs, sheets, popovers, menus, drag
overlays, and toasts. The day remains the flat organizing surface, and task
rows should read as actions in a list rather than ornamental cards nested
inside another elevated container. Ambient gradients stay behind these
surfaces; they never fill ordinary task rows, controls, dialogs, or semantic
messages.

The sign-in panel uses the raised neutral surface over the app canvas and the
shared semantic overlay shadow. Do not derive elevation from foreground or text
color: a light foreground becomes a glow in dark mode and makes the surrounding
canvas appear inconsistent. The panel remains distinct through its surface,
border, and darkening shadow without changing the sign-in journey.

## Task anatomy

A compact task row contains:

1. A flexible title as the first focusable and visual item.
2. Optional notes plus one quiet metadata and property-control region.
3. A second action row with an icon-only checkmark first. Its accessible name
   is **Complete** or **Reopen** plus the task title; completed state uses the
   card's completed state and surrounding Completed grouping where present.
   Reopen renders a filled semantic-success circle with a contrasting
   checkmark so completion is immediately visible without relying on color or
   title decoration alone.
4. Stable clock, priority-flag, List, due-date, and Labels control slots on
   writable rows. On a desktop fine pointer, a truly unset duration, priority,
   List, due date, or Labels action may collapse to zero visual width at rest and be
   revealed by card hover or `focus-within`; its DOM order remains stable so
   keyboard traversal and property order stay predictable without leaving
   unexplained gaps between assigned values. Touch layouts keep every writable action visible. A
   set duration adds a compact planned-time value: minutes below one hour and
   hours plus any remaining minutes from one hour onward. Touch layouts keep
   an unset writable priority action visible. Priority uses the Lucide
   `FlagTriangleRight` icon: assigned values apply their semantic priority
   color to the flag, while no priority uses the neutral foreground. Visible
   picker options and accessible names state priority in text.
   The Labels action shows at most two assigned names with their small colored
   tag glyph on the left plus a count; its anchored picker retains visible
   names and checkbox semantics. An active or paused repeat uses the same
   16 px action icon as the other task properties and opens its anchored repeat
   settings editor; Escape closes the popover and returns focus to the repeat
   trigger. Assigned values and the passive rollover
   counter never become hover-only.
5. A due-date control that shows only its calendar when unset and adds a short
   date when set. It is visually plain text, never a badge or chip.
6. A passive neutral rollover counter as the final standard action. Keep it
   visible without hover or focus and center the count inside the rollover-arrow
   glyph instead of placing a separate number beside the icon.
7. Card-surface pointer drag from the title surface or non-interactive space for
   execution placement and order, plus a card-sized, focus-visible keyboard
   Move control without a persistent glyph. A stationary primary click or tap
   on the title or any non-interactive card space opens details through the
   same action.
8. A mobile ellipsis control for execution placement and other overflow
   actions when needed.

Optional List, repeat, reminder, checklist progress, label, and read-only task
origin metadata share one quiet metadata region. That region is icon-only at
rest under ADR 0038: only an assigned List and an assigned Labels action spell
out a visible name, and on desktop fine-pointer cards that name appears while
the card is hovered, contains keyboard focus, or is selected. Coarse pointers
and viewports below the desktop breakpoint keep those two names visible because
they have no hover. Checklist progress is a
labelled disclosure that expands the parent's one-level canonical checklist
tasks immediately below that card. It starts collapsed, exposes
`aria-expanded` and `aria-controls`, and never opens a second checklist
popover. Scheduled checklist tasks also receive their ordinary Planner
projection. A calendar-created task shows its provider icon, keeps the provider
name in its accessible name and hover title, and links only to its validated
source event; the treatment never implies that task edits synchronize back to
the provider. Planner rows omit label chips but may use the compact
named Labels action accepted by ADR 0021. Task-library rows reveal at most two
neutral label names plus a count. A compact due control may communicate overdue or due-today
state with restrained semantic text color while keeping the full state in its
accessible name, task details, and applicable task-library group heading; do not
repeat visible `Due` or `Overdue` prefixes inside every row. The row's calendar
always means deadline. Execution placement uses drag on desktop and the mobile
ellipsis or labelled task-details field as its non-pointer alternatives.

Every writable Planner row keeps a compact List control in the DOM even when
the task has no List. The unset control may be icon-only and visually quiet at
desktop rest, but keeps a complete **No list** accessible name and reveals on
hover or keyboard focus; an assigned List always shows its icon and reveals its
name with the same hover, focus, or selection state. The anchored choice
calls the field **List**, includes **No list** as the explicit nullable state,
and never changes planning placement or due fields. Task details, Quick Add,
batch assignment, and List-removal feedback use the same terminology rather
than calling nullable membership Braindump or the abstract label
**Organization**.

Braindump is an execution destination and keeps its dedicated Inbox icon in the
panel, navigation, and planning controls. A surface that mixes execution
placements, such as Tasks results, also shows that Inbox icon in the card's
leading placement row above the title, where a planned day would print its
date. It stays passive, keeps **In Braindump** as its accessible name, and
never appears on a surface that is already scoped to Braindump. Braindump is
not a selectable user List.
User-managed Lists may choose one icon from the expanded curated Lucide preset
and one Stone, blue, teal, green, amber, orange, rose, or violet recognition
color in the existing anchored create/edit surface. Both are optional: an
unset icon uses the standard List icon and an unset color uses Stone
everywhere. Color applies to the glyph only and remains subordinate to the
visible List name. The icon appears beside the List name
in navigation, assignment choices, details, Quick Add, Planner controls, and
task-card metadata.

Lists may nest under one parent List in the Tasks sidebar. Depth is at most
four. Child rows indent under their parent and keep the same icon-plus-name
treatment. Desktop drag onto another List nests when the move is legal;
dragging between rows reorders siblings. **Move up** and **Move down** stay
sibling-only. **Nest under previous**, **Move out**, and Edit List **Parent
List** (with **No parent**) are the keyboard and mobile alternatives. Opening
a List still shows that List's tasks; **List scope** offers **This List** or
**This List and sublists** without adding a destination. Nested Lists are not
folders: the parent remains a valid task List. An unassigned task does not inherit the Braindump icon as
List membership. Icon-only controls retain the complete List name or **No
list** in their accessible name, and icons or color never replace visible
option text.

The entire non-control body opens the task-details dialog. Controls remain
independently focusable. A selected task has a quiet border and surface state
that does not depend on color alone. Completed tasks keep the active title's
typography and decoration while the card uses a near-transparent 35% muted
surface at rest. Hover and `focus-within` restore the opaque card surface, and
selection uses its dedicated opaque selection surface.

Every icon-only button exposes a concise accessible name and the same action
as a hover title or tooltip. Keep the label available when the action is
disabled, and describe the action rather than the icon. A visible text label
already supplies the hover explanation and does not need a duplicate tooltip.

On desktop with a fine pointer, right-clicking a task opens a Base UI context
menu at the pointer while every listed action remains available through visible
or keyboard-accessible controls. Command-click on macOS and Ctrl-click on other
platforms toggle non-adjacent task selection; Shift-click extends a contiguous
range in visible order. Once selection is active, Command/Ctrl+A selects only
the rendered task collection and Escape clears it. An ordinary click keeps its
existing meaning: clear any batch selection and open that task's details.

Right-clicking an unselected task selects only it; right-clicking within an
existing selection preserves the group. The context menu may reuse details,
completion, execution-placement, copy, and single-task Duplicate actions.
Duplicate creates an active copy in the same planning and List context, copies
content, estimate, priority, deadline, labels, and incomplete checklist titles,
and clears completion, rollover history, scheduled timeline start, recurrence, and
reminder state. Multiple selected tasks add
Markdown-checklist and plain-text copy actions in visible selection order.
They also expose **List**, **Label**, **Priority**, **Plan**, and **Due date**
as nested submenus rather than expanding every property choice into the root
menu. Each submenu reuses the existing active catalog or date options and the
same owner-scoped mutation path as the corresponding inline or explicit batch
control.
Clipboard actions are presentation-only. Mutating actions remain disabled for
read-only rows and use the existing optimistic, server-authoritative task
paths. Do not enable the context menu's long-press behavior below 768 px. The
visible mobile ellipsis opens an anchored single-task actions menu with the
same root actions and applicable nested properties as the desktop single-task
menu; mobile keeps ordinary tap behavior and does not gain modifier
multi-selection. Context-menu
selection disables inline property editing until selection is cleared, while
keeping the same controls, padding, and control slots rendered. Dragging any
selected Planner card or focusing its card-sized keyboard Move control treats
the selected tasks as one ordered payload: retain their relative visible order,
move them as one contiguous block, and persist every affected source and
destination through the existing atomic reorder. Exact Timeline scheduling
stays single-task-only. A primary click on non-interactive Planner background
clears the current task selection before retaining its normal stationary-click
or drag-pan behavior.

Desktop day labels display the relative day or weekday with a quiet month and
day underneath. On mobile, the weekday strip owns the selected-day context,
compact calendar date, and total remaining planned minutes.
A title-first quick-add composer is the first raised surface in the task list
and uses the same primary and secondary row rhythm as a task card. Its
secondary row is absent from the focus and accessibility order until a
non-whitespace draft exists. The revealed row offers priority, planned time,
List, due date, existing Labels, and submit without requiring those optional
values. When idle, the absent action row must not reserve height. The composer
title is a one-row 44 px textarea whose line and placeholder are vertically
centered at rest. It grows and wraps as the user types, up to a bounded height,
without changing Enter submission. It has no independent visible border;
focus is shown on the outer composer surface with the shared focus treatment.
Planning columns use the placeholder **Add a task** and Braindump uses **Add a
thought**. Braindump uses the same task and composer anatomy and may show
planned or due metadata because organization is independent of those dates.

When a planner day has no tasks, show only its existing date context and inline
composer, leaving the rest of the flat column open. Do not add an empty-state
icon, headline, or instructional copy: capture is already the contextual next
action. The open column remains a valid pointer or keyboard drop target and a
mobile empty-space swipe target. Weekly Backlog may retain its distinct
contextual guidance because its purpose is less evident than a dated day.

Weekly Backlog uses the planner-column anatomy. It is scoped to the visible
Monday–Sunday week and means "intend to place this week, day not chosen."
Braindump is the capture and no-placement queue. Inside Planner, a task appears
in exactly one of Braindump, one weekly Backlog, or one planned day. Planning a
task removes its Braindump view; moving it to Braindump clears its planning
placement. Lists remain independent, so the same task may also appear in its
List or smart views. Do not add Weekly Backlog as a permanent navigation
destination.

Organization, execution placement, deadline, and lifecycle are independent:

- Organization is one optional List; no List means unlisted and is labelled
  **No list** in organization controls.
- Execution placement is one planned day, one weekly Backlog, or neither.
- Due date and optional due time do not move or organize a task.
- Active, completed, and Trash lifecycle preserves the other task fields.

Assigning a List never changes a planned day or Backlog week. Moving among a
day, Backlog, and no placement never changes List membership or due fields.
No placement renders in Braindump. The same canonical task can appear in its
single Planner destination, its optional List, and one or more smart views.

Within each List section, completed tasks are expanded by default behind a
labelled disclosure with a visible count. Planner day columns use a
date-relative default: previous days start expanded so completed work is
visible on review, while Today, future days, and weekly Backlog start
collapsed so remaining work stays in front. Completing a task on a collapsed
day hides that row behind the visible **Completed, _n_** count without adding
a step to the completion action. Braindump remains the history-loading
exception: its completed section starts collapsed and lazily loads completed
history only when opened. A user may expand or collapse any group locally.
Completed minutes are excluded from remaining totals, and direct reopening
uses the same predictable focus fallback as active rows.

## Interaction

Use this escalation order for every user-facing interaction:

1. Direct manipulation or inline control.
2. Anchored popover or menu.
3. Non-modal inspector.
4. Modal dialog only for an irreversible or externally interruptive decision,
   except for the explicitly accepted focused task-details surface in
   [ADR 0018](../adr/0018-task-details-dialog-and-braindump-disclosure.md).

Creating, renaming, completing, reordering, scheduling, unscheduling, changing
a planned day, duration, priority, or notes must not require a blocking dialog.
Centered dialogs remain appropriate for task details, destructive confirmation,
and conflicts that require an explicit decision. Frequent task
properties remain inline or in anchored pickers so details are never a required
step for routine planning.

The first pointer press outside an open anchored popover dismisses only that
popover. It must not also activate, select, drag, or open the task card or
control underneath. Keyboard Escape keeps the existing close-and-focus-return
behavior.

The shared inline composer inherits its destination from the containing day,
weekly Backlog, List, or Braindump. Enter creates a task and keeps capture
available. A created task is inserted first in that destination, immediately
below its top-mounted composer; the optimistic client, offline replica, browser,
and MCP paths preserve the same order after acknowledgement or refresh.
Command/Ctrl + Enter creates the task and opens its details.
Escape clears and leaves the composer. A successful ordinary submit restores
title focus even when its revealed submit control was activated; an async
completion never steals focus after the user moves elsewhere.

The Tasks result pane may reuse that inline composer above a smart, saved,
List, or label result only when the complete current query has one
deterministic task-property assignment. Inherit exact List, Label, priority,
planned-date, and due-date values plus the constructive Today and Important
defaults. Do not guess among OR alternatives, search text, sort order, relative
or ranged dates, an unspecified Backlog week, Overdue, Upcoming, or Completed.
Contradictory, unavailable, Files, Archived-items, and Trash contexts keep the
global Quick Add path instead. Partition the local draft by exact view/filter
identity, keep inherited values visible in the existing property controls once
a title is entered, and ensure a submitted task remains eligible for the view.
The complete responsive, state, accessibility, and regression contract is in
[`tasks-view-action-polish-ux.md`](../research/tasks-view-action-polish-ux.md).

Persist every unfinished inline-composer title and serializable option in the
active owner-and-session-bound browser replica. Braindump shares one draft
between its Planner and Tasks projections; every planned day and Weekly Backlog
keeps an independent destination draft. A same-session reload restores the
draft without changing focus or adding a prompt. Successful creation and
Escape clear it. Unsubmitted local attachment files remain document-scoped and
are not recreated after refresh.

The authenticated shell owns one non-modal global Quick Add surface. The
desktop New task control, app-level `Q` shortcut, and persistent mobile add
action open that same surface without navigating. It always defaults to
Braindump with no execution placement; List, planned date, due date/time,
priority, duration, and existing labels remain progressively disclosed. `Q`
does not fire from an editable control or while another overlay or drag
operation owns input. The first outside pointer press dismisses Quick Add
without activating the control underneath and preserves its draft for the next
open. A portalled List, date, label, duration, or attachment picker counts as
inside Quick Add and unwinds before the shell. Escape unwinds a nested picker
before closing Quick Add and returning focus to the exact invoker. The explicit
Close action also returns focus; outside pointer dismissal leaves pointer focus
with the dismissal gesture. A failed submit preserves the complete draft, and
retry is idempotent.

Quick Add persists its title, serializable optional fields, and retry
idempotency keys in that same validated browser partition. Closing, navigating,
or refreshing preserves it. Authoritative creation, Clear draft, sign-out, and
account deletion clear it. A late storage read never overwrites newer typing.

Offline Quick Add uses the same active owner-partitioned planner replica and
semantic outbox as contextual creation; it must not create a second local
queue. A successful atomic local write announces **Saved on this device** and
remains pending until server acknowledgement. Storage failure keeps the draft
available for copy rather than claiming success.

Every pointer drag action has a keyboard equivalent through the card-level Move
control. On mobile, the task ellipsis exposes the applicable single-task action
menu; **Plan** contains the compact non-drag destination list. On every
viewport the labelled task-details field remains available:

- Move to Today or Tomorrow.
- Move to the visible week's Backlog.
- Move to next week's Backlog.
- Move to the current week's Backlog whenever it differs from the visible
  week; keep `B` assigned to next week.
- Remove from plan.
- Choose any valid calendar date.

The placement control never changes List or Braindump organization. **Remove
from plan** clears day or Backlog placement while preserving that independent
membership.

Dragging among Braindump, a day, and weekly Backlog is the direct-manipulation
equivalent of that placement control. Crossing destinations changes execution
placement and moves the single Planner projection; it never changes List
membership or due fields. Dragging within Braindump changes only its local
no-placement order. The same card surface and keyboard movement contract cover
both outcomes.

Do not show a persistent grip glyph. Pointer drag begins on the title/card
surface or non-interactive card space; a stationary primary click or tap on
either opens details. Completion, property, placement, and other secondary
controls, plus links, fields, editable content, and marked no-drag regions,
retain their own click or touch behavior. Require a brief hold before touch
dragging and retain vertical scrolling before activation. The keyboard Move control follows the
ordinary card controls in focus order, names the task and current destination,
and paints the shared focus ring around the card. Pointer and keyboard
reordering use the same atomic command, including exact placement before or
after another item. Persist only on drop, update optimistically, and remove only
the failed optimistic change if persistence fails; a late response must never
overwrite a newer edit or move. During hover, keep the dragged task as the
moving object, retain a quiet non-interactive ghost at its source, and open only
the destination insertion gap between surrounding rows. The trailing target
after the last task must accept a pointer released in the natural empty space
below that task without reserving idle layout height. Treat the broad empty
destination area as that same terminal index, and expand the visible terminal
gap to at least the compact task-card height only while it is targeted. Do not render the task as
landed in the destination before drop or outline the whole destination with the
shared focus ring.

On mobile, horizontal day swiping is an optional shortcut over the existing
weekday buttons and week arrows. It begins only on empty, non-interactive day
space, requires a clearly horizontal gesture, preserves vertical page
scrolling, and does not animate under reduced motion. A swipe left advances one
day and a swipe right returns one day; week boundaries retain the same selected
weekday context by loading the adjacent calendar week.

Task planning dates and weekly backlog keys are date-only values. The mobile
ellipsis menu's **Plan** submenu exposes the same bounded relative and Backlog
destinations as the desktop single-task menu. The task-details placement field
opens an anchored popover with a short single-line destination list, a divider,
and the explicit shared shadcn Calendar for any valid date. Do not duplicate
the visible week's seven days as verbose action rows above the calendar.
User-facing date inputs must compose that Calendar rather than use a native
`input[type="date"]`, so keyboard, touch, focus, and visual behavior stay
consistent across browsers. Selecting a destination commits immediately,
appends to that destination by default, keeps the user in the current view, and
announces the new destination politely without a success notification. The
same placement control reverses a move. Exact ordering remains a separate drag
or keyboard action.

The task-details dialog saves title, notes, planned minutes, priority, List,
execution placement, scheduled time, due date/time, one reminder, recurrence,
labels, and checklist items as independent field changes. It also groups private task
attachments after Notes: image attachments use a compact preview grid and
other files use filename, type, and size rows with labelled open/download and
remove actions. Title saves on Enter or blur and
reverts on Escape. The title editor wraps long text onto as many lines as it
needs, matching the task-card title rather than clipping or horizontally
scrolling it. Notes and minutes save on blur; discrete choices save
immediately. Due uses a labelled anchored picker with short relative choices
and the shared Calendar. Optional Time appears only after a due date exists.
Planned time and priority reuse the same anchored controls as task cards. The
planned-time editor exposes separate Hours and Minutes fields so multi-hour
estimates never require mental conversion to minutes; it still persists one
bounded total-minute value. When splitting is available, place its icon-only
**Split task** action at the trailing edge of the **Planned time** label row;
it opens the existing focused split dialog and never adds a second field row.
Scheduled time remains visibly labelled directly
after **Plan for** in task details. A planned-day task may set or clear its
local `HH:mm` value on the saved five-minute grid; an unplanned or weekly-Backlog
task keeps the empty control visible but disabled with guidance to choose a day
first. The same owner-scoped Timeline mutation used by pointer and keyboard
planning saves the field, while failure retains the attempted value and reports
inline. The List field needs no explanatory disclaimer.
Keep checklist editing inline, but progressively disclose the less frequent
advanced properties: Labels opens its searchable multi-select in an anchored
popover; Repeat and Reminder show only their current summary plus Add/Edit at
rest, then reveal their editor and helper states after activation. Cancel or
Escape collapses an open editor and returns focus to its Add/Edit trigger.
Loading, saved summaries, errors, Undo, and read-only state remain truthful
without forcing the full editor open. Show saving and inline failure state
inside the dialog without replacing the form.

Existing task title and notes fields accept pasted or dropped images/files and
an exact HTTPS image URL. Inline composers and Quick Add stage the same inputs
inside their existing card before submission. Text-only capture keeps its
current step count; mixed prose and URLs remain text. The first retained image
may render as one compact thumbnail to the left of task-card title and notes,
while the visible title, completion action, metadata, and 44 px touch targets
remain unchanged. Attachment reads always use authenticated application routes;
never render a private Blob URL or third-party pasted image URL directly.

## Task details dialog and Back behavior

Opening a task navigates to one same-document history entry whose existing
Planner or Tasks URL gains the selected `task` query parameter, then opens the
accepted task-details dialog. Browser or system Back, Escape, outside press on
desktop, and the labelled Close action all dismiss the same dialog and restore
the prior URL without changing the planner's horizontal scroll position.
Browser Forward may restore a still-existing task. A directly opened task URL
creates a local base entry before showing details so its first Back dismisses
the dialog instead of leaving Uredan. A stale or deleted task removes both the
query parameter and its history marker.

When external assistant handoffs are available, the task-details header keeps
**Task details** at the leading edge and groups **Copy for assistant** and **Open
in Codex** immediately before Close or Back. Both actions use the same Markdown
task export as **Copy as Markdown**, including saved attachments as absolute
authenticated Markdown links after notes and checklists, and add the explicit
Uredan task ID. Optional Appearance **Assistant copy** prefix and suffix wrap
only these assistant and Codex messages. The neutral action copies a reviewable
prompt for manual submission in a connected client; the Codex action opens the
existing reviewable unsent local composer through the accepted deep-link
handoff in ADR 0033. At narrow widths they may show only labelled copy and
external-link icons with the shared hover explanation while retaining 44 px
touch targets. The same actions are available from the visible mobile task
ellipsis as part of single-task desktop/mobile action parity. Under ADR 0033's
continuing Google-derived-data transfer pause, both actions and their feedback
remain omitted after Google approval from all these locations; Close/Back
becomes the next header action, and
ordinary **Copy as Markdown** and **Copy as plain text** remain available.
Preparing checklist content may make only the invoked action pending; failure
keeps the dialog open, returns focus to that action, and reports one inline
retryable error. **Assistant handoff copied** confirms only the local clipboard
write. Neither action claims submission or work, changes task state, logs the
prompt, or adds a task capability.

At 768 px and wider, keep the dialog centered with a bounded width and height.
Below 768 px, fill the viewport and respect safe-area insets. The background is
inert in both cases. Dismissal returns focus to the exact originating task
projection, then the next row, previous row, or local composer. Details remain
dismissible during saving, error, disabled, read-only, and deletion states.

The complete product evidence, responsive states, lazy Braindump interaction,
and regression plan are recorded in
[Task details and Braindump UX](../research/task-details-and-braindump-ux.md)
and accepted by
[ADR 0018](../adr/0018-task-details-dialog-and-braindump-disclosure.md).

Repeat is an anchored, progressively disclosed rule editor. It materializes one
active task occurrence at a time and requires planned date or due date as its
explicit anchor. An optional occurrence count sits beside the optional end
date. Completing a recurring occurrence stays a one-action task flow. Scope
controls distinguish **This task**, **Future tasks**, and **All tasks** without
a confirmation modal. All means the template plus the current active
occurrence; completed history is never rewritten. Skip, pause, resume, and stop
are direct and offer Undo where applicable.

Reopen remains the direct inverse of completion for the immediately previous
recurring occurrence while its generated following occurrence is still
current and incomplete. The same one-action control reopens the earlier task
and moves the following task to recoverable Trash as a standalone task; no
confirmation or recurrence editor step is added. If the following occurrence
is complete or the series has advanced again, preserve both tasks and report a
conflict instead of reopening older history.

Use sentence-case product labels in every Repeat field and selected value;
never expose storage tokens such as `daily` or `planned_date`. Optional repeat
boundaries must not look like missing form content: show **No limit** for an
unset occurrence count and **No end date** for an unset date, group both under
one quiet ending section, and use the shared Calendar for date selection. Keep
one concise one-task-at-a-time explanation at the start of the expanded editor
instead of repeating equivalent helper copy below its actions. Labels explain
the field, placeholders explain an empty value, and helper text is reserved for
rules that affect the result.

Keep that one-active-occurrence behavior visible without reopening the full
editor. An active collapsed summary pairs the schedule with **One task at a
time**; a paused summary names only its paused state. When the editor is open,
state that the next task is created after the current one is completed,
skipped, or moved to Trash. For an active fixed rule anchored to **Planned
date**, future loaded Planner days may render one bounded planning projection after
their real task stack. Use the same compact surface and metadata hierarchy as
a task row, distinguished by a dashed border, quiet surface, and a repeat glyph
whose hover title and accessible name are **Planned repeat**. Do not repeat
those words visibly beside the glyph. Read the future-task template and show its title,
notes, duration, priority, List, labels, checklist reset to `0 / total`, repeat
state, and rule-based reminder. Include its duration in the desktop day-header
and mobile day-strip planned-time totals, and suppress the empty-day illustration.
It is not a canonical task card: give it no task ID, completion or property
controls, card-level focus stop, drag, selection, context menu, or Timeline
block. Give it one trailing icon-only **Dismiss** action for that exact local
date, with the full task title and date in its accessible name. On desktop fine
pointers, keep that action visually hidden at rest and reveal it on projection
hover or `focus-within`; keep it mounted so keyboard focus reveals it, and keep
it visible on touch and coarse-pointer layouts where hover is unavailable. A
pending dismissal remains visible. Dismissal records a server-authoritative
series exception, removes the projected capacity only after acknowledgement,
and offers Undo without changing the rule or creating occurrence history. It is
online-only; read-only or offline forecasts stay visible with the action
unavailable. Do not infer due date, planned start, completion, attachment, or
rollover.
Omit previews for past or unavailable days and for
paused, stopped, due-date-anchored, or after-completion rules. Do not imply that
a preview is already materialized or that the current one-task-at-a-time rule
has failed.

A planned-date series may store the nullable scheduled time among its future
task defaults. The next canonical occurrence materializes with that exact
five-minute-grid value. Current, Future, and All keep their established scope
meanings; due-date-anchored series store no scheduled time because they do not
materialize a planned day. A non-canonical future preview does not gain a
Timeline block, task-details surface, or property mutation path from this
default. Its one date-exception Dismiss action remains independent of scheduled
time.

Reminder supports an exact local date/time independent of due fields or a
bounded minutes-before-due rule when both due date and time exist. Setting it
never requests browser permission. Account's explicit Enable notifications
action owns that prompt; the server owns schedule, due-linked rescheduling,
delivery, Snooze, and Dismiss. Show Notifications off, Permission denied,
Unsupported, scheduled, delivered, dismissed, snoozed, and suspended read-only
states honestly.

Checklist tasks remain one level deep in details and the expanded parent card.
They are canonical tasks with their own title, notes, completion, status,
priority, planned duration, placement, scheduled time, due date/time, labels,
reminder, and attachments. They inherit the parent's List and applicable
List-scoped label/status catalogs; List is visible but not independently
editable. They cannot repeat or own another checklist. Parent completion never
blocks on child state. Long titles wrap in full. Expanded linked children reuse
the ordinary compact task-card anatomy, direct property controls, details
activation, accessible names, and touch targets. Their explicit Plan control
avoids overloading checklist reorder: pointer, touch, and keyboard reorder use
the labelled handle, while the More menu keeps Open task details, Move up, Move
down, and Delete together as the keyboard/no-drag path. A scheduled projection
elsewhere retains ordinary Planner card-surface drag behavior. Legacy rows
retain their inline editor and Convert to task. Addition, completion, rename,
reorder, delete, and Undo use the same focus and server-authoritative rollback
rules as ordinary task fields. The Checklist header offers Copy, and an
always-present **Add a task** composer sits immediately below it before the
child list. Enter submits and keeps capture focused; Escape clears without
hiding the composer. Task Markdown nests child titles and completion under the parent so
exported context is not lost. The full relationship, projection, recurrence,
lifecycle, and legacy-transition contract is recorded in
[`checklist-task-cards-ux.md`](../research/checklist-task-cards-ux.md) and
[ADR 0034](../adr/0034-canonical-checklist-tasks-and-expandable-cards.md).
When legacy title-only rows remain, show one quiet **Upgrade to task cards**
action for the complete legacy set. Never upgrade on read or expansion. The
owner-triggered batch preserves title, completion, order, and inherited List,
then renders the resulting canonical children with the same compact cards in
both the parent expansion and parent task details.

Labels are flat named metadata independent of List and placement. Each label
may use one curated Stone, blue, teal, green, amber, orange, rose, or violet
token as a subordinate recognition aid; text remains present in every picker,
chip, filter, and management row. Create and assign through a searchable
multi-select; Quick Add reuses that multi-select for optional assignment
without showing label controls in its title-first state. Planner rows do not
show label chips or filters; their compact Labels action may show at most two
assigned names with colored tag glyphs and a count. Saved views store only validated task-library filters and
appear in Tasks local navigation. Every stored search, List, label, placement,
due-state, absolute planned/due date, multi-priority, completion, and sort
criterion is editable through the Tasks filter surface and executed by the
same canonical query capability. Do not add a free-form query language,
arbitrary colors, color-only state, inheritance, or nesting.

Labels may be global or scoped to exactly one user List under
[ADR 0026](../adr/0026-list-scoped-task-labels.md). For a task with an active
List, keep the existing picker and group **Global labels** before the current
List's named labels. A task with no List exposes only global choices. Creating
from task details adds a visible scope choice between **Available everywhere**
and **Only in _List name_**; selecting a List never applies a label
automatically. Moving to another List hides the prior List's assignments rather
than deleting them, so returning restores the prior classification. List-label
catalogs, assignment, rendering, suggestions, and queries remain
server-authoritative and never expose another List's local vocabulary.
When offline, cached applicable List labels may remain visible but their
checkboxes and scoped creation choice are disabled with a concise reconnect
message. Global-label changes retain the existing durable replica behavior.

Archive and restore remain direct and reversible. Permanent label deletion is
available only from Archived labels, names the label in a destructive
confirmation, and returns focus to the next archived item, previous item, then
the section action. Deletion removes assignments without deleting tasks.
Saved views keep a deleted stable label ID as a visible invalid criterion;
never remove that filter or run a broadened result implicitly.

Create saved views, Lists, and labels from quiet actions in their matching
Tasks local-navigation sections. Show the existing colored tag glyph beside
every label name in that navigation. Creation, rename, and recolor use a
contextual non-modal editor anchored to the exact trigger rather than a
viewport corner; it overlays rather than shifts the task results. Escape and
Cancel return focus to the exact trigger. On mobile, put equivalent
actions beside the labelled Tasks selector because the local sidebar is not
rendered. List archive, restore, assignment, and empty-List removal are direct and offer Undo. Removing a non-empty List uses
one named confirmation and returns its tasks to Braindump while preserving
their execution placement and due fields. Archived-List tasks remain eligible
for date- and priority-derived smart views; the List leaves active navigation
and assignment choices. Batch assignment uses an explicit selection mode
instead of persistent row checkboxes. Once selection mode is active, offer
**Select all filtered tasks** for the exact current Tasks query, including
results beyond the loaded cursor window. Keep rendered tasks in place while
that bounded resolution runs; failure preserves the prior selection and
success announces the complete count. Desktop modifier selection remains a
visible-row shortcut and must not unexpectedly intercept browser Select All.

Every writable desktop task-card projection, including the Tasks Braindump,
offers the compact List property control. An unset List control may be hidden
at fine-pointer rest and reveal on card hover or keyboard focus; coarse-pointer
layouts keep an explicit reachable path. Task card order follows the selected
query's deterministic order. Mutation acknowledgements update an existing card
in place, deletion closes the gap, and replica bootstrap, background refresh,
or pagination must not reshuffle surviving task IDs.

Import is an infrequent dedicated Tasks route, not a dialog or integration.
The Choose step accepts a generic CSV, the documented Uredan CSV, or Todoist CSV
exports. A generic CSV adds an in-page **Map CSV columns** step before Preview:
show a source example beside each destination, require one unique Title
mapping, suggest only deterministic approved heading aliases, and identify
every populated ignored column in Preview. File selection and any required
mapping must lead to an owner-scoped Preview before commit. Preview names every
mapped, unsupported, invalid, and duplicate outcome; no task is visible until
the bounded batch commits atomically. Refresh and retry reuse the same
idempotency key and reviewed mapping. Result offers Undo import without
modifying pre-existing matched content.

Ordinary task deletion means Move to Trash. It commits directly, removes all
visible projections, and offers immediate Undo. Restore from Trash is direct
and returns the stored organization and execution placement. Only permanent
deletion requires a destructive confirmation that names the task.
Cancellation returns focus to its invoking Trash row. Success moves focus to
the next row, previous row, or the view's add control, in that order. A failed
Trash, restore, or permanent-delete mutation restores the exact initiating
view instance and announces failure without undoing newer work.
Trash has no automatic time-based purge. A task remains recoverable until the
user permanently deletes it or deletes the owning account.

Controls have at least a 44 × 44 px effective touch target. Visible controls
may be smaller when surrounding padding supplies the target.

## Timezone and date ownership

The saved IANA timezone in Profile Settings defines Today, rollover, due-date
grouping, and the first day shown by the planner. Browser
timezone detection may suggest a change but never silently changes the saved
timezone.

### Timezone picker UX impact

#### User outcome and frequency

A signed-in owner can choose a supported timezone without knowing or typing an
IANA identifier. Timezone changes are occasional, usually during initial setup,
travel, or a move. Success means Profile Settings presents the current value in
one labelled picker, lets the owner review a city/region before saving, and
retains the existing explicit device-timezone shortcut.

#### Existing journey and regression surface

The current journey is **Settings -> Profile -> type an exact IANA name -> Save
time zone**. Invalid spelling is rejected only after submission, and the helper
copy expects knowledge such as `Europe/Zagreb`. The replacement remains
**Settings -> Profile -> open Time zone -> choose a supported value -> Save time
zone**. The standard-flow action count is unchanged: entering the text field is
replaced by opening and choosing from the picker, while the existing explicit
save remains.

Adjacent regressions are saved-zone and UTC-offset display, device mismatch and
dismissal, server canonicalization, appearance synchronization, disabled and
pending preferences, failure preservation, narrow Profile layout, keyboard
focus, touch targets, and the Planner refresh that follows an authoritative
timezone response.

#### Current pattern evidence

Settings already uses the shared Base UI-backed Select for section navigation
and planning increments. It supplies keyboard typeahead, highlighted options,
Escape dismissal with trigger focus return, grouped content, bounded scrolling,
disabled styling, and 44 px narrow/coarse-pointer option targets. The timezone
control is a narrow extension of that accepted local pattern, so external
product research would not change its insertion point or information hierarchy.

#### Options and rejected alternatives

1. Keep the text field and add examples or validation suggestions. Rejected
   because owners would still need to translate their location into an exact
   identifier and recover from spelling errors.
2. Add a searchable modal or a new timezone-management page. Rejected because
   an occasional reversible preference does not justify a blocking surface,
   destination, or extra step.
3. Use the existing inline Select, group supported values by region, show a
   readable location beside the canonical identifier, and retain the explicit
   Save action. Selected because it prevents unsupported input while preserving
   the existing Settings hierarchy and mutation boundary.

#### Recommended integration and before/after steps

Replace only the timezone text input with the shared Select. Put UTC first,
then group the runtime-supported canonical IANA values by region. Each option
shows a readable underscore-free location and its canonical identifier; the
closed trigger shows the location and region. Include the authoritative saved
zone and a detected device zone even when a runtime's canonical list omits
either value, so an existing preference is never hidden.

Choosing an option updates a local draft and enables **Save time zone**. It does
not change dates or theme state until the owner activates Save and the server
confirms the canonical value. The existing **Use device time zone** action may
continue to submit the detected value directly, and **Keep saved time zone**
continues to dismiss that suggestion for the current visit.

#### State, responsive, accessibility, and data contract

- Desktop keeps the picker and Save action on one row. At 375 px they stack,
  use the available card width without overflow, and retain at least 44 px touch
  targets for the trigger and options.
- The visible Time zone label names the combobox. Arrow keys and typeahead move
  among supported options, Enter/Space chooses one, and Escape closes the popup
  and returns focus to the trigger. Pointer and touch use the same option list.
- While any coupled preference mutation is pending, both picker and Save action
  are disabled. Loading, empty, read-only, destructive, optimistic, and reduced
  motion states add no new behavior: options are available synchronously from
  the runtime, this account preference remains writable under its existing
  entitlement, no destructive action or animation is introduced, and selection
  stays a draft until Save.
- A failed save keeps the chosen draft available, leaves the previous Current
  value authoritative, and announces the existing inline error. A successful
  save adopts the server-returned canonical value, updates the current offset,
  announces success, clears the device mismatch when applicable, and refreshes
  the existing appearance/planner context.
- Ownership, validation, persistence, cookies, application capability, browser
  route, and MCP behavior do not change. The authenticated server response
  remains authoritative.

#### Verification plan

- Unit-test UTC placement, region grouping, readable labels, deterministic
  sorting, and preservation of saved/runtime-extra values.
- In desktop and 375 px browser coverage, assert Time zone is a combobox rather
  than a textbox, choose a non-current supported zone, save it, verify the
  canonical response and persisted selection, and check no horizontal overflow.
- Exercise keyboard open, typeahead/arrow selection, Escape focus return,
  disabled pending behavior, failure preservation, and the existing device
  mismatch shortcut. Retain the API validation and timezone rescheduling tests.
- Re-run focused Settings/browser coverage, formatting, architecture, MCP,
  lint, typecheck, tests, and the app build.

### Date and scheduling contract

- Show the saved timezone with a human-readable current UTC offset.
- When the browser and saved zones differ, present a quiet, explicit update
  action and keep the existing zone until the user confirms.
- Validate timezone identifiers before persistence and keep the previous value
  on failure.
- Daylight-saving transitions and travel must not turn date-only task values
  into timestamps or shift their calendar date.
- Due date is date-only. Optional due time is a local `HH:mm` wall-clock value,
  is valid only with a due date, and does not make a task overdue partway
  through that day. A confirmed timezone change preserves both displayed
  values.
- Recurrence calculates date-only anchors in the saved timezone. A missing
  monthly day uses the last valid day. Completing an unchanged overdue fixed
  occurrence creates the next future occurrence instead of every missed copy.
  When the current task's selected recurrence anchor was explicitly moved or
  backdated after rollover, completion calculates the next fixed date strictly
  after that selected anchor, so the next occurrence may be Today. Automatic
  rollover alone does not re-phase the series.
- Reminder date/time also preserves its displayed wall clock after a confirmed
  timezone change. A DST gap uses the first valid instant after the gap; an
  ambiguous repeated time uses the earlier instant. The server, not a browser
  timer, owns delivery and deduplication.
- A timezone change refreshes planner context so Today and rollover are
  recalculated from the authoritative saved zone, then refreshes due smart
  views, recurrence, and reminder schedules from that same authority.

## Calendar integrations in Settings, Planner, and Timeline

Calendar connection is occasional account administration, not a Planner
command. Keep it on canonical `/settings/integrations`; do not add a top-level
destination, onboarding step, Planner-header action, or connection prompt in an
empty Timeline. Google Calendar is the first provider. Its provider surface
leads with the copy **Show events beside your tasks. Uredan cannot change
Google Calendar.** Before connection it exposes **Connect Google Calendar**.
After connection, keep one provider heading and one **Calendar preferences**
card. Its account choice selects one independently authorized account,
identified by its verified email and a compact decorative provider source
mark. The selected account detail owns its calendar selection, status,
recovery, and **Disconnect account** action. Put **Add another account** above
Calendar preferences, after its read-only disclosure. Do not render a separate
Connected accounts card, require a nickname or profile permission, or add a
global active-account switcher.
Provider consent returns with that account's primary calendar enabled.
**Choose calendars** is optional inline configuration in the account section,
with all other calendars off until selected.

Calendar checkboxes save immediately without a page-level Save action. Only
the changed row communicates pending state. Server success announces the new
state; failure restores the last confirmed checkbox value, keeps focus there,
and associates one inline error. Calendars without event-read access remain
disabled with text explaining that busy-only access is not supported yet. If an
exact shared calendar is also selected through another account, the row says
**Also enabled via _account_** so disabling one source does not imply that its
deduplicated events must disappear.

For a connected provider, show its approved mark beside the provider name and
repeat it at compact size in account choices only as source recognition. It is
decorative, never replaces the verified email, and does not become an account
avatar. Desktop may place account choices beside the selected account detail
and calendar list; at 375 px use one labelled account selector above that same
detail. Keep status, recovery, retry, reconnect, and disconnect actions with
the selected account rather than duplicating an account summary card.
Calendar rows pair the immediate-selection checkbox with a visible color
indicator, complete calendar name, state text, and a labelled settings action.

Calendar settings use one anchored editor for an owner-scoped Uredan display
name and display color. Save and failure remain scoped to that calendar;
Cancel, Escape, and success return focus to its settings action. Include one
explicit Restore provider defaults action. Provider rediscovery never
overwrites an owner preference, and the editor states plainly that the change
does not rename or recolor Google Calendar.

Use the shared `@uredan/ui` color picker for every in-product color choice. The
consumer supplies its allowed named swatches and whether custom color is
permitted. Present swatches first and custom color as a progressive disclosure;
keep hue, saturation/value, hex, and RGB inputs synchronized when custom color
is available. A functional spectrum gradient is permitted only inside that
input surface. Lists, Labels, semantic state, priorities, and themes retain
their accepted bounded palettes even though the shared primitive can support a
custom calendar color. Every color choice retains visible text or an accessible
color value and never communicates identity or state by hue alone.

External events appear in the ordinary Planner, Plan, and the optional desktop
Timeline inspector. Keep them structurally distinct from tasks on neutral
Uredan surfaces with visible calendar or **Google Calendar** provenance. Use
the calendar's effective Uredan display color as a narrow leading accent and
low-chroma surface tint while retaining title, provenance, and Busy or Free
text. Color is never the only identifier. In the
ordinary Planner, use a compact task-like card without task controls. Put
labelled Dismiss and Create task actions in one trailing row as quiet icon-only
ghost controls: 32 px on desktop, at least 44 px on mobile, with complete
accessible names and matching hover titles. Keep Dismiss before Create task and
do not move either into an overflow menu. Timed events use the hourly scale;
all-day and multi-day events use a bounded strip above it.
When identical calendar names need disambiguation, use
**Calendar · account@example.com**. Render an exact shared provider event once
even when more than one connected account observes it; optional details and
accessible metadata may say **Available via 2 accounts**. Never merge by title,
time, or similarity, and never merge an external event record with a Uredan task
record. An exact event-to-task association may suppress the event's visual block
while any linked task is active. In that case render only the task with a visible
calendar-origin indicator; Trash or permanent deletion of the final active link
restores the event and its Create task action, while Undo or Restore hides it
again. An unlinked timed or all-day Timeline block exposes a direct 44 px
**Create task** icon action with the validated external-event link.
One combined provider-neutral lane calculation prevents task and event blocks
from geometrically or interactively covering one another after the existing
task start-placement calculation completes. Events change no task time or
order. A visually suppressed linked Busy event still constrains derived
automatic placement. Event groups have no completion, selection, task details,
drag, resize,
priority, List, label, due, or context-menu controls. The group is not a tab
stop; its labelled **Create task** and **Open in Google Calendar** actions are
independent 44 × 44 px effective touch targets. Their explicit z-order never
overlaps a task move/resize control. Event overlap may be shown and described,
but never moves either object.

On an event-only day, render events without placing the centered **Add a
task...** empty message over the scale; task creation remains available in the
surrounding Plan UI. Extend the shared `@uredan/ui` `DayTimeline` with the
provider-neutral event model and its stories. Compose connection UI from the
existing shared `Checkbox`, `Dialog`, `InlineError`, `Sidebar`, and `Select`
primitives.

Healthy synchronization is visually quiet. An online background calendar read
keeps the current confirmed cards and their action availability stable until
the response, without briefly adding **Last confirmed**. Initial device-cache
restoration, offline/cache-only display, failed refreshes, and server-reported
stale events retain the timestamped stale explanation. Keep last-confirmed events visible
during refresh or provider failure and mark stale state at the smallest useful
account or calendar scope; one failed work account does not make a healthy
personal account stale. Reconnect, removed-calendar, partial-failure, and
Disconnect states stay in the affected account section. A successful Add
focuses the new account heading; a duplicate focuses its existing heading. A
failed Connect/Add returns to its initiating action when enabled. Disconnect
cancellation returns focus to that account's trigger; a local failure keeps the
confirmed state and focuses Retry in the open dialog. Local success focuses the
next account, previous account, Add, or Connect, in that order as applicable,
then the provider heading. If final cleanup hides the route, replace it with
Profile and focus its heading. Google outage does not retain local credentials
or block account deletion; unconfirmed remote revocation is explained with a
manual Google Account action. Loading or failure never replaces task content
or moves focus.

When account access becomes read-only, pause provider refresh and
channel renewal, mark last-confirmed events stale, keep Disconnect enabled, and
remove the Timeline projection after 30 days without confirmation. Before any
connection can exist, the calendar-platform flag may hide the route and redirect
direct visits to Profile. After connections are possible, a Google provider
kill switch keeps the route and cleanup visible while suspending Connect and
refresh and marking retained events stale.

At 375 px and 200% zoom, provider copy, account emails, calendar names, state,
and actions wrap without horizontal overflow. Account sections stack,
**Add another account** becomes full width, and actions retain 44 px touch
targets. Calendar and event color is never the only identifier. Keyboard users
can reach event source links without entering task move or resize commands;
assistive technology receives the non-focusable event-group content and
relationship. Repeated account sections have semantic headings. Provider marks
are decorative when the provider name is already visible and are not repeated
as account avatars.

Event reads use a provider-neutral authenticated application capability with
matching browser and MCP semantics under a separate `calendar:read` scope.
Connect, Add, OAuth callback, calendar selection, reconnect, and per-account
disconnect may use the account-administration exemption. Future task
publication is a separate capability, permission, and control; connecting any
number of accounts never implies a global two-way switch. The full interaction,
privacy, data, state, and verification contract is recorded in
[`calendar-integrations-ux.md`](../research/calendar-integrations-ux.md) and
[ADR 0027](../adr/0027-read-only-calendar-integrations.md).

## GitHub work sources in Settings, Planner, and Tasks

GitHub is a read-only capture source, not an issue tracker inside Uredan. Keep
identity and GitHub App installation management on canonical
`/settings/integrations`, after Google Calendar. Do not add a top-level
destination, onboarding step, permanent Planner lane, repository selector,
provider color family, automatic import rule, or GitHub write-back. Lead with
**Turn issues and pull requests into tasks. Uredan cannot change GitHub.**

After at least one usable connection exists, expose one contextual **Work
sources** tablist as the first row of the existing Planner and Tasks work rail.
Braindump is the first and default tab and uses its dedicated Inbox glyph;
configured providers follow with their approved neutral recognition mark. The
selected source expands to show its small text name beside the icon; inactive
sources stay icon-only with complete accessible names and tooltips. Use 28 px
compact visual pills inside a 44 px single-line row with 8 px vertical padding;
coarse-pointer layouts center those visuals inside effective 44 px targets. Use
a soft secondary surface for the selected pill and quiet secondary hover for
inactive pills; do not add an inset border. On desktop the selected
source occupies the existing optional work-rail footprint and keeps the visible
Planner or Tasks destination interactive. At 375 px the same tablist switches
the flat, full-width Braindump destination in place.
Source tabs do not become authenticated top-level navigation, a permanent
provider lane, or another task system. Ordinary Quick Add and non-GitHub task
flows gain no required control or step.

Keep the source row and selected content on one flat panel surface without a
horizontal divider. Preserve the content inset so the 44 px source row aligns
the Braindump composer with the first visible planning composer. In Braindump,
use whitespace rather than a horizontal rule above the Completed disclosure;
the disclosure label, trailing chevron, and bottom placement already establish
that section.

The default result is every active unlinked item in configured scope, not an
assignment-only inbox. The GitHub panel uses visible **All**, **Issues**, and
**PRs** tabs instead of an item-kind select; Issues and PRs use their established
row glyphs. A compact filter action in the source row opens contextual
Relationship, Organization, Repository, Status, and Updated choices. Every
group names its **All** value, checked values remain explicit, Repository narrows
to the selected Organization, and active filtering is visible on the trigger.
**All** preserves the complete default. The selected GitHub source tab replaces
a redundant GitHub/**Available work** header, with the existing collapse action
retained at the end of the source row. Do not add introductory helper text above
Search; Search is the first panel content. Each row shows provider, Issue or Pull
request, repository and number, lifecycle state, and relationship in text.
Provide a direct **Add** to the host's current deterministic destination, a
small ghost **Add to...** action before it for keyboard and touch, a validated
GitHub source action, bounded search and filters, and explicit Load more.
Connection management remains in Settings and is not duplicated in the source
panel.

**Add to...** uses the shared planned-date picker rather than enumerating the
visible Planner dates as a long flat menu. Keep valid non-planning Tasks
destinations first when present, then offer Braindump, Today, Tomorrow, In one
week, this week's Backlog, next week's Backlog, and the shared calendar for any
date. A selection atomically creates and places the linked task through the
existing destination contract. Escape cancels and returns focus to the trigger;
failure keeps the item available. Direct **Add** keeps the host's current
deterministic default, and drag remains limited to rendered valid drop targets.

An inactive configured source may show one small blue dot when its successfully
loaded first page contains items not yet seen on this device. The dot is a quiet
recognition cue, never a count, global notification, provider lifecycle state,
or sole accessible signal; the tab's accessible name also reports **new items**.
Clear the cue automatically only after that source's successful item list is
rendered. Before acknowledging those IDs, snapshot the previously unseen IDs
for the continuous source visit and mark each corresponding result row with the
same small blue recognition dot. Prefix the row link's accessible name with
**New item:** so color is not the only signal. Search, filtering, refresh, and
Load more do not end the visit; newly rendered unseen rows join it. Switching to
another source clears the ephemeral row markers, and returning does not remark
IDs already stored as seen. Retain a bounded device-local ledger of opaque
Uredan item IDs per owner and provider; do not store titles, repository names,
URLs, provider payloads, or account-level read state. Loading and error states
do not acknowledge IDs or clear an active visit, and no explicit mark-read
action is added.
Loading preserves source tabs and panel geometry; stale rows remain readable
but cannot create tasks; failures stay scoped; offline and read-only states
disable creation without hiding provenance or cleanup. Render a **Discussions** kind tab
whenever GitHub Available work is shown. Use the same compact All / Issues / PRs / Discussions
tablist, Discussion glyph on result rows, and exact `discussions/{number}`
backlink as Issues and Pull Requests. Missing Discussions permission yields an
empty list rather than hiding the tab.

Fine-pointer drag begins only from non-interactive row space after the existing
movement threshold. No task or link exists until drop. Valid drop destinations
are Braindump, a visible Planner day, the visible Weekly Backlog, and Tasks views
whose canonical composer configuration deterministically supplies one
compatible property set. Upcoming, Overdue, Completed, Files, Archived, Trash,
ambiguous filters, and read-only views never activate and never fall back.
**Add to...** submits the same atomic capability and may additionally resolve a
named or calendar-selected planned day and this or next week's Backlog without
requiring that destination to be rendered as a drop target. Escape cancels drag
before menus and closes the Available work panel last.

Task creation, source association, deterministic placement properties, and
order are one server-authoritative transaction. Pending state disables only the
source row. Success removes it and announces the destination with a View task
action; failure keeps the row and focus. A concurrent association returns the
existing task instead of creating a duplicate. Links survive completion,
movement, and recoverable Trash; unlink or permanent deletion releases the
item. Duplicate and future recurrence occurrences do not copy the link.

A linked task shows quiet provider-neutral provenance on cards and in Task
details. GitHub lifecycle state never changes task completion, priority,
Status, due state, or styling. **Remove GitHub link** is an explicit Uredan-only
mutation with Undo and never changes GitHub. Source URLs accept only canonical
HTTPS `github.com/{owner}/{repository}/issues/{number}` or `/pull/{number}`
paths validated against the owner-scoped observation.

Discovery and linking use the provider-neutral authenticated application
boundary with matching browser and MCP semantics under explicit
`work-sources:read` plus task-write authority for creation. Connection, OAuth,
installation, reconnect, and disconnect remain account-administration
exemptions. The full UX, privacy, data, rollout, and verification contract is
recorded in [PR 344](https://github.com/uredan-app/uredan/pull/344) and
[ADR 0038](../adr/0038-read-only-github-work-sources.md).

## Azure DevOps work sources in Settings, Planner, and Tasks

Azure DevOps adds a provider to the accepted work-source journey, not another
workflow. Keep connection, organization, project, repository, permission,
health, reconnect, and disconnect controls on canonical
`/settings/integrations`. Do not add Azure DevOps navigation, onboarding, a
Boards or Repos destination, a permanent rail, automatic import, state mapping,
or a recurring planning step. The initial boundary is Entra-backed Azure DevOps
Services only; personal access tokens, legacy Azure DevOps OAuth, MSA-only
accounts, and Azure DevOps Server are unavailable with a specific explanation.

Setup uses **Connect Azure DevOps -> Microsoft consent -> choose accessible
organizations and the projects or repositories that may contribute work ->
done**. Keep resource selection inline in the provider group, preserve the
initiating action across consent or cancellation, and return focus to the
connected account heading, the unsupported-account explanation, or the exact
retry action. Multiple independently authorized accounts remain separate; an
organization, project, or repository name is presentation, not identity.

Selected Boards work items and Repos pull requests appear in the existing
provider-neutral **Available work** surface. Each row keeps visible Azure DevOps,
organization, project, item type and number, lifecycle state, and relationship
text. **Add**, **Add to...**, and a valid desktop drag use the same explicit,
atomic Uredan task-capture behavior as GitHub. Observation never creates a task,
and Azure state never completes, reopens, moves, reprioritizes, or deletes one.
Active pull requests remain observable when Draft, with Draft shown as state
rather than a code-review affordance. Stale or removed sources preserve bounded
provenance while capture is disabled.

The combined read-only connection discloses `vso.profile`, `vso.work`, and
`vso.code` before consent. `vso.code` can authorize repository source even
though Uredan needs only pull-request metadata; an endpoint and field allowlist
constrains Uredan's behavior but does not narrow that provider-side grant. The
UI must not describe it as source-code-free access. No source, diff, commit,
comment, rich description, attachment, arbitrary custom field, or raw provider
payload is retained. Polling and authenticated refetch remain authoritative;
optional channel-token-authenticated service hooks can only request a refetch
and cannot become setup requirements or completeness evidence.

A later accepted **Prepare in Azure Boards** capability may open one editable,
unsaved Azure form after showing the exact account, organization, project,
work-item type, title, and Uredan backlink. The owner reviews and saves in
Azure; Uredan must not claim creation until it observes and explicitly links
the resulting item. Direct work-item creation, pull-request creation, code
review, provider lifecycle write-back, and hidden synchronization remain
excluded.

At 375 px and 200% zoom, provider, account, organization, project, repository,
scope disclosure, selection, state, and actions wrap without document overflow;
sections stack and controls retain 44 px targets. Keyboard and touch retain the
labelled non-drag path. Loading, no accessible organization, no selected
resource, consent denial, unsupported account, throttling, permission loss,
stale data, resource deletion, offline, read-only, reconnect, disconnect, and
rollback keep local task context and expose one scoped recovery action. The
complete journey, privacy, identity, field/endpoint allowlist, and regression
contract is recorded in
[`azure-devops-work-sources-ux.md`](../research/azure-devops-work-sources-ux.md)
and [ADR 0043](../adr/0043-read-only-azure-devops-work-sources.md).

## Gmail capture and reviewed drafts

Gmail extends the provider-neutral **Capture** outcome; it does not add an
inbox, destination, Planner-header action, task-card command, onboarding step,
or recurring planning step. Keep independently authorized Gmail accounts in
canonical `/settings/integrations`, separate from Google sign-in and Google
Calendar. One provider group contains separate **Current-message capture** and
**Gmail draft creation** capability states. Draft permission may be absent,
denied, revoked, or disabled without degrading capture.

Capture lives in the provider-owned Google Workspace add-on on the message
already in view. Its card names the verified account, exposes one editable task
title and canonical placement, and offers **Add** or **Add to...**. **Add**
creates a linked Braindump task; **Add to...** reuses the existing deterministic
destination interaction. Both actions remain blocked until the provider adapter
has used a documented, live-verified provider-supported mechanism to validate a
safe, account-aware Gmail backlink for the verified account and exact current
message. Until that conformance gate passes, capture remains unavailable; this
guide assumes no Gmail URL shape. A missing or unsafe backlink commits no task,
link, or receipt and never falls back to an unlinked task. The card does not
reproduce Quick Add properties, show a message body or excerpt, copy quoted
history or attachments, browse the mailbox, or depend on drag. Exact duplicate
capture renders **Already added** with the available task action instead of
creating another task.

Task provenance names Gmail, retained account state, capture time, and **Last
confirmed at capture** in text. Never label this source **Synced** or **Up to
date**. A newly captured source begins with the validated, account-aware **Open
in Gmail** action required by the atomic capture. Show **Source link
unavailable** only after later client incompatibility, account or consent loss,
disconnect, or provider rejection; it is never an initial-capture fallback and
does not block local task work. Gmail read, archive, label, thread, message, and
draft lifecycle never change task state. **Remove Gmail link** is Uredan-only
and uses the shared Undo contract.

Place **Prepare Gmail draft** inside existing Task details. It expands an inline
review section rather than a nested modal. Show labelled, editable account, To,
Cc, Bcc, subject, and body fields plus the external consequence before **Create
Gmail draft**. Task notes, checklists, labels, dates, attachments, and quoted
message content are not copied automatically. After provider acknowledgement,
show **Draft created in Gmail** and an available provider action; never claim
sent, delivered, read, replied, synchronized, or task completion. An ambiguous
provider timeout renders **Creation uncertain**, disables automatic retry for
that idempotency key, and makes any possible duplicate a new warned action.

The Gmail card uses provider-owned semantic card widgets and adds no Uredan
animation, sound, or provider-colored status system. Uredan Task details and
Settings retain 375 px, 200% zoom, 44 px touch-target, keyboard, screen-reader,
high-contrast, and reduced-motion behavior. Account, recipient, permission,
source state, and action remain explicit without hover or color-only meaning.
Google owns host-card focus; Settings callbacks and Uredan surfaces retain the
existing deterministic focus-return contract.

The full field, permission, privacy, identity, idempotency, state, parity, and
verification contract is recorded in
[`gmail-integration-ux.md`](../research/gmail-integration-ux.md) and
[ADR 0048](../adr/0048-gmail-explicit-message-capture-and-reviewed-draft-handoff.md).

## Slack message capture and reviewed posting

Slack is Uredan's first messaging provider, not a communication inbox inside
the Planner. Keep workspace installation, individual Slack-user authorization,
permission, health, reconnect, and disconnect controls on canonical
`/settings/integrations` under **Capture**. Lead with **Turn selected Slack
messages into tasks. Uredan reads a message only when you choose Add to
Uredan.** Do not add Slack navigation, onboarding, a Planner-header command,
permanent source rail, channel browser, ambient history, search, mirroring,
automatic import, or recurring planning step.

Treat the shared workspace installation and each person's Uredan authorization
as different layers. One provider heading contains repeated workspace/user
bindings owned by the authenticated Uredan owner. Installing the app never
authorizes coworkers, maps them to the installer, or exposes the installer's
tasks. An unbound user who invokes the shortcut receives a private **Connect
Uredan** modal, completes an authenticated browser handoff, returns to Slack,
and explicitly invokes the shortcut again; retain no selected-message content
through that authorization.

The first capture path is the selected message's **Add to Uredan** shortcut.
After acknowledging Slack within its provider deadline, open one native private
modal with visible workspace/channel/thread context, a required editable task
title, deterministic Destination defaulting to Braindump, **Add task**, and
**Cancel**. Use bounded plain text rather than Slack markup and never include
the author profile, surrounding messages, files, reactions, or attachments.
Obtain and validate the exact provider permalink before enabling submission;
do not construct a guessed link or request history as a fallback.

Submit creates the task, exact source link, and deterministic placement in one
server-authoritative action. Pending disables only modal submission. Success
closes the modal and returns one private task action. Empty or invalid input
keeps the modal open and focuses the field; provider or server failure
preserves edits and focuses Retry. Duplicate or replayed capture returns the
existing active linked task. Slack controls focus restoration to the selected
message, so Uredan does not force a browser redirect.

A Slack link is capture-time provenance, not ongoing observation. Message edits
never rewrite Uredan task content. Inaccessible message, channel, workspace, or
app state preserves bounded provenance and local task work and uses **Slack
source unavailable** unless Slack proves a more exact state. Completion,
movement, recoverable Trash, restore, reconnect, and disconnect do not change
the task/source relationship. Unlink, task deletion, one owner's disconnect,
shared workspace uninstall, and Uredan-account deletion remain distinct.

App mentions are a later default-off source capability, not part of initial
capture. They may consider only explicit mentions by a Slack user already bound
to that same Uredan owner and never create a task automatically. Reviewed
posting is also separate: keep the draft in Uredan, request `chat:write` just in
time, require the app to belong to the destination, and show the exact source
workspace, bot identity, channel, parent thread when supported, and complete
text immediately before **Post to Slack**. Do not add a hidden channel
directory; another destination needs a later accepted provider-owned chooser or
permission contract. Do not request
`chat:write.public`, impersonate the owner, post on task lifecycle changes, or
claim delivery/read status beyond Slack API acceptance. Slack Lists remain
separately gated and do not appear with message capture.

Slack's native modal owns its desktop/mobile layout and standard keyboard,
touch, focus, screen-reader, high-contrast, and reduced-motion semantics. In
Uredan Settings at 375 px and 200% zoom, workspace/user labels, permission
copy, state, and actions wrap without document overflow; sections stack and
controls retain 44 px targets. Loading, administrator approval, unbound user,
empty title, unavailable permalink, duplicate, offline, read-only, revoked,
rate-limited, failed capture, rollback, disconnect, and uninstall states each
keep one scoped explanation and recovery action without interrupting ordinary
Planner work.

The Slack provider transport, browser route, and MCP tool call the same
owner-scoped capture/link or reviewed-publish application use case. Browser and
MCP receive only a server-minted owner-bound pending-capture or draft handle;
no adapter accepts raw Slack identifiers or payloads as authority. OAuth,
installation, user-binding administration, and Slack-owned modal presentation
may use the accepted narrow exemptions. The complete contract is recorded in
[`slack-integration-ux.md`](../research/slack-integration-ux.md) and
[ADR 0049](../adr/0049-slack-message-capture-and-reviewed-posting.md).

## Provider-neutral integrations platform

General integrations reuse the accepted Calendar, GitHub, MCP, and work-session
surfaces; they do not add another destination or task system. Keep connection,
permission, resource, health, reconnect, pause, and disconnect controls on
canonical `/settings/integrations`. Render one neutral provider group with
repeated independently authorized account sections. Use
**Connect -> provider consent -> confirm only genuinely ambiguous resources ->
done**, then progressively disclose advanced resource and capability controls
inline. Do not add a nickname step, global account switcher, setup wizard,
Planner-header action, onboarding requirement, permanent provider lane, generic
integration inbox, or recurring planning step.

Calendar retains its accepted Planner/Plan/Timeline projection. Compatible work
items, selected messages, and operational signals use the optional contextual
**Available work** surface or a provider-side **Add to Uredan** action on an
already selected item. **Add** creates a linked Braindump task. **Add to...**
and a completed valid desktop drag create and place it atomically through the
same provider-neutral capability. Keyboard and touch retain the labelled
non-drag path. Nothing becomes a task through observation, assignment,
mention, delivery, or provider lifecycle alone.

Every linked task keeps provider-neutral provenance visible without hover or
color-only meaning. Compact projections may summarize one source plus
**+N sources**; task details list every source, safe account/resource scope,
relationship mode, configured directions, last confirmation, actionable health,
and validated **Open in source** action. Source identity and health are
separate: healthy synchronization stays quiet, while stale, paused,
permission-required, source-deleted, or failed state appears at the smallest
useful scope. Uredan-owned task fields and local task work remain available when
a provider is offline or degraded.

Render all of this through the one shared `@uredan/ui` `TaskSourceIndicator`.
Do not add a provider-specific mark. Map each provider's projection onto
`TaskSourceDisplay` with its exact URL validator. The compact presentation is
icon-only on task cards under ADR 0047. A non-healthy state adds a distinct
corner glyph inside the existing target and never adds a chip or status text.
Accessible names follow
`[Open ]{Provider} {item}[, {state}][: {identity}] for {task}. {From|Linked to} {Provider}.`
Relationship copy is **From {Provider}** for an origin and **Linked to
{Provider}** for an attached source. Never write "Synced" or "Up to date".
Details show relationship and item, identity, lifecycle and scope, the
actionable state sentence, **Open in {Provider}**, and capture and confirmation
times. The full state matrix and verification plan are in
[Task source indicators UX impact](../research/task-source-indicators-ux.md).

Expose capability directions separately as **Observe**, **Capture/link**,
**Prepare externally**, **Publish after review**, and later **Keep selected
fields in sync**. Do not render one global two-way switch. Outbound capabilities
remain off until separately accepted and enabled; request additional permission
just in time, preview the exact account, destination or recipient, and content,
and claim success only after provider acknowledgement. Unlink, Uredan task
deletion, provider mutation, disconnect, and Uredan account deletion remain
distinct operations with explicit consequences.

At 375 px and 200% zoom, account, resource, source, state, and draft content
wrap without document overflow; repeated sections stack and controls retain
44 px targets. Source identity, relationship, health, target, and action remain
available to keyboard and assistive technology without provider color or hover.
External handoff, callback, cancellation, duplicate account, wrong-account
reconnect, one-account failure, disconnect, and disappearing-row focus follow
the complete contract in
[`integrations-ux.md`](../research/integrations-ux.md). Browser and MCP adapters
share owner-scoped application semantics under
[ADR 0040](../adr/0040-bounded-provider-integration-platform.md), with only the
accepted account-administration and provider-presentation exemptions.

Group the Integrations route by the fixed user outcomes **Calendars**, **Task
and work sources**, **Capture**, **AI and automation**, and **Import and
export**, rendering only groups with a registered provider or canonical journey
relevant to the route. This taxonomy does not relocate MCP client
administration from `/settings/ai-access` or task import from `/tasks/import`;
when Integrations exposes either outcome, use one normal link to its canonical
surface instead of copying its controls. A provider appears once under its
primary outcome and keeps any secondary capability configuration inside that
same provider group.

The safe-default first-account path spends one Uredan decision on **Connect**
beyond provider-owned consent. **Add another account** has the same budget. A
genuinely ambiguous or least-privilege resource set may add one bounded inline
submission, for at most two Uredan decisions; a third requires an explicit
product decision before implementation. Provider cancellation, popup blocking,
duplicate or replayed callbacks, wrong-account reconnect, administrator
approval, partial installation, network loss, and account disappearance follow
the focus and recovery contract in
[`integrations-setup-flow-ux.md`](../research/integrations-setup-flow-ux.md).

## AI access in Settings

MCP access is an occasional account integration, not a planner command. Keep it
inside authenticated Settings after Subscription and before Delete account.
Do not add an AI button to the planner header, a top-level navigation
destination, a setup wizard, or vendor-specific connection controls.

The section exposes one canonical, wrapping endpoint with a labelled copy
action and one short setup instruction; client setup documentation; and
content-free active connection management. Omit the preconnection validation
permission grid and technical feature explanations. Show current read-only
state only when applicable and disconnect consequences in its confirmation.
Connected clients retain dates and granted permissions in an inline native
**Permissions** disclosure, with a small
decorative neutral client mark beside the complete name and a generic fallback
for unknown clients. Display-name recognition never indicates verification or
changes authorization.
Never render or copy tokens, secrets, OAuth codes, internal environment values,
provider identifiers, or owner IDs.

At 375 px, endpoint text and actions stack without horizontal overflow. Copy
feedback is announced without moving focus. Disconnecting a client uses one
confirmation because it immediately interrupts an external integration; failed
revocation leaves the last confirmed connection visible and focused. AI access
is online-only and appears only when the same rollout gate enables `/mcp`.

The complete entry, state, focus, responsive, and account-lifecycle contract is
recorded in `docs/research/mcp-ai-access-ux.md`.

## AI task suggestions

The bounded suggestions accepted by
[ADR 0023](../adr/0023-ai-assisted-task-suggestions.md) live at the exact
property being decided. Planned time may offer **Suggest time** inside its
existing popover and fill the existing Hours and Minutes draft without saving.
Labels may offer **Suggest labels** inside its existing picker and identify only
matching active owner labels without applying them. Group as checklist may
prefill its existing required parent-title field, but never overwrites user
input or submits the placement-changing operation.

When **Set duration automatically for new tasks** is enabled in Planning
settings, creating a task without a supplied duration returns that task with one
server-generated planned duration. This adds no composer control, prompt,
confirmation, or capture step. A duration chosen before submission always wins;
the generated value uses the ordinary editable duration control and can be
changed or cleared immediately. Disabling the account-level preference affects
future creation only. Inference failure or timeout falls back to a one-hour
duration rather than leaving the task unset, and offline creation keeps the
local duration unset until a server acknowledgement supplies the value.

Because that outcome is guaranteed, the new card keeps its duration control in
the leading timing row from the first frame and shows the shared quiet progress
indicator there until the authoritative duration arrives. The card must not
render without a duration and then reflow when one appears. The control stays
operable during the wait: a duration the user picks wins and ends the indicator,
and the popover states that in one quiet status line. The indicator is the
shared `AiProgressIndicator` primitive, reserved for bounded reasoning Uredan
performs on the user's behalf so later automatic properties reuse one visual
language. It carries no provider branding, no percentage, and no new action, it
stops animating under reduced motion, and the trigger reports its state through
its existing accessible name plus `aria-busy`. It never appears while offline,
read-only, in mock previews, or when the adapter is unconfigured or the owner preference is off;
a truly unset duration keeps its existing collapsed action-row affordance.

The duration and label affordances use the same borderless Sparkles icon action
in compact task controls and task details. Keep **Suggest time** and **Suggest
labels** as their accessible names and tooltip text instead of rendering a
bordered or text-labelled AI control. Loading swaps only the icon for the
reduced-motion-safe progress glyph and updates the accessible name; it does not
disable or move the surrounding manual controls.

Do not add another task-card action, planner-header AI control, chat panel,
assistant destination, streaming prose, provider branding, glow, gradient, or
automatic background mutation beyond the bounded new-task duration rule above.
Do not introduce a second progress treatment for automatic reasoning; extend the
shared indicator instead.
Manual controls remain enabled during inference. Use one quiet inline
unavailable message, keep focus in the current control, and let Escape retain
its existing focus-return behavior. Suggestions are absent while offline,
read-only, or without the dedicated server credential. The complete context,
responsive, privacy, state, and regression contract is recorded in
`docs/research/ai-task-suggestions-ux.md`.

## Public AI access explanation

After Google approved Uredan's read-only Calendar data-access review on August 31, 2026,
**/ai** remains a current-status page rather than a public setup page. Lead with
the protected ChatGPT/Codex owner-cohort validation and distinguish Google's
approval from the separate external-client release gates. Identify that public
setup and other MCP providers remain unavailable. Explicit local task handoffs
are available under ADR 0033; built-in suggestions keep their reviewed provider
and dedicated credential boundary. Link to Privacy and Support, and expose no Settings setup action,
endpoint, or external-client instructions. The page may explain the account-wide
model-improvement control, nine role-derived permissions, and broader-release
gates without implying that a non-cohort owner or another host can connect.

The public website may explain Uredan's provider-neutral AI access at `/ai`.
Lead with planning outcomes and concrete examples before protocol terminology.
Keep setup, endpoint copy, active connections, and revocation in authenticated
Settings; the public page links into that existing journey and never renders a
token, secret, grant, provider identifier, owner ID, or environment value.

Link the page from the existing website Product navigation without adding a
planner control or authenticated top-level destination. Use the normal website
shell, type, Stone surfaces, focus treatment, and responsive section rhythm.
Do not use vendor logos, a separate AI visual identity, decorative gradients,
chat mockups, or claims that Uredan supplies the external AI client. At 375 px,
examples and permission groups stack without horizontal overflow. The complete
decision and regression contract is recorded in
`docs/research/mcp-public-page-ux.md`.

## Color use

Semantic color must remain restrained:

- Neutral foreground and borders carry ordinary states.
- Red is reserved for destructive actions and errors.
- Amber may indicate high priority.
- Green may confirm success, but completion should not depend on green alone.
- Selected theme gradients color the authenticated app or public website's
  ambient canvas, runtime favicon, and identity moments. Selection uses a
  flat, contrast-reviewed surface and border pair from the same theme palette;
  gradients are not generic selection or button fills.
- Every theme supplies separate light and dark treatments. `system` resolves
  from the live device preference, while an explicit mode always wins.
- `time` uses the saved timezone in the authenticated app and the browser's
  local IANA timezone on the public website, with the existing
  dawn/day/sunset/night phase boundaries. Phase never overrides the selected
  lightness.
- Theme changes do not continuously animate. Use at most the 180 ms phase
  transition, and make the change immediate under reduced motion.

Priority must include a text label or accessible name, never color alone.

## Type scale

- Marketing display: 48/52 desktop, 36/40 mobile, weight 600.
- Page heading: 28/34, weight 600.
- Section heading: 20/26, weight 600.
- Body: 15/22, weight 400.
- Control: 14/20, weight 500.
- Metadata: 12/16, weight 500.

Use tabular numerals for dates, durations, prices, and countdowns.

## States

Every async surface defines:

- Loading: preserve the destination's current responsive layout and use quiet
  semantic-token skeletons only where latency is visible. Planner route loading
  mirrors the authenticated header, optional desktop Braindump rail, and flat
  day rail; Tasks route loading mirrors the header, optional desktop Braindump,
  local navigation, result header, and task stack. Loading surfaces remain on
  the selected app canvas and must not introduce a fixed light background in
  dark mode. Use one stable route-shaped skeleton until content or a contextual
  error is ready. Never mount a cached route client as a live-route fallback,
  show an interstitial planner-opening card, or replace the route skeleton with
  a second visible list-level loading phase.
- Empty: one plain sentence and one next action.
- Error: explain what did not save and provide retry where useful.
- Disabled: communicate the reason in adjacent copy or a tooltip.
- Read-only: preserve task visibility, disable all mutation paths, and show one
  clear reconnect action.

Do not replace application content with a spinner after initial load.
After the first validated local bootstrap, Planner and Tasks render the shared
IndexedDB projection immediately. Their authenticated header, desktop primary
navigation, and mobile bottom navigation remain mounted while route content
changes; Planner-only week controls occupy a route-owned shell slot. Ordinary
task commands complete when the local task and semantic outbox commit and do
not expose routine progress, `aria-busy`, or a task-card-wide disabled state.
Discrete label assignment updates the initiating task projection, checkbox,
count, and compact card action immediately, then synchronizes in the
background. A failed assignment rolls back only that optimistic label change
and keeps the picker open with an inline recovery message; a late response
must not overwrite a newer task version.
Existing-task attachment add/remove follows the same local-first presentation:
show a pending row immediately after paste or file selection, remove a row
immediately after its Remove action, and reconcile in the background. Limit
pending treatment to the affected attachment; a failed add removes only its
placeholder, while a failed removal restores the exact row with inline
recovery.
Task-library pagination preserves existing rows and uses an explicit Load more
action. Trashed tasks are excluded from every active projection. Archived Lists
remain readable and keep their task assignments.

Planner range pagination also uses an explicit Load more action. While omitted
pages remain, disable date moves and Braindump/day reordering, explain the
complete-order requirement beside the action and in task details, and leave
non-placement task edits available. Restore the correct cursor whenever the
user returns to a previously viewed week. A stale Load more checkpoint
refreshes page one before retry. An exact move to an unloaded destination
loads every destination page without replacing the visible Braindump.

Import keeps Choose, Preview, Commit, and Result states distinct and never
reveals a partial batch. Offline Quick Add distinguishes local Waiting,
Syncing, Needs attention, storage unavailable, and server-synced states.
Those item-level recovery details do not authorize global notifications for
healthy planner checking, pending counts, delivery, or recovery. Global sync
notices are reserved for offline durability, errors, conflicts, and unsafe
storage.
Reminder surfaces distinguish saved data from browser subscription and actual
delivery state. Recurrence never renders an optimistic second occurrence before
the authoritative transition.

### Action notifications

Use the shared notification layer for asynchronous action feedback that is not
tied to a field, open confirmation, or failed list. It is also the persistent
overlay surface for Planner sync state so delayed or rejected changes never
shift the day rail.
Examples include a failed completion or reorder, launch failure, and recoverable destructive actions such as Move to Trash.

- Keep routine task success quiet when the changed interface already confirms
  it.
- Do not show a success notification for a task placement move. Confirm it
  through the changed destination and one polite status announcement; the same
  placement control remains available to reverse the move.
- Show passive action failures for five seconds and deduplicate repeated
  failures by operation.
- Keep a notification with Undo or another bounded recovery action present for
  five seconds unless the user acts or dismisses it first. Expose at most one
  action. Only unresolved sync, conflict, or unsafe-storage recovery may request
  an explicit persistent duration.
- Compose an action notification as one compact two-row layout: title and
  optional description first, followed by one trailing-aligned high-contrast
  action in a footer row. The action must read as the next step after the
  message instead of interrupting the copy at its vertical midpoint. Do not
  reserve a permanent close-button column.
  Its labelled close action appears on hover or keyboard focus, and touch keeps
  swipe dismissal. Passive failures retain their always-visible close action.
- Do not move focus when a notification appears. Use the notification's polite
  live region as the only announcement for that message.
- Keep validation, retained-draft, popover, destructive-confirmation, and
  auto-save errors beside their recovery control. Never duplicate the same
  failure inline and in a notification.
- Keep failed list/page loads and entitlement states in their persistent
  contextual surfaces. Show offline, delayed, rejected, conflict, and
  unsafe-storage Planner sync state in one stable, deduplicated overlay
  notification. Pending failures remain until Retry, Review, dismissal, or
  resolution; returning to idle dismisses the notification. Sanitize transport
  and validation details into actionable product language.
- Route notifications from an open modal through a scoped instance of the same
  toaster mounted inside that modal. This keeps the message in the modal
  accessibility tree and focus boundary; do not leave visually overlaid
  feedback hidden outside it.
- Dismiss route-owned notifications on navigation and prevent unresolved
  actions from publishing new notifications after their originating route
  unmounts.
- Use semantic surface, foreground, border, status, and focus tokens. Position
  compact notifications away from mobile navigation and safe-area edges. Every
  notification surface is fully opaque in light and dark modes so the ambient
  app canvas cannot show through its copy or actions. Preserve reduced-motion
  behavior.
- When **Sound feedback on this device** is enabled, publish one short tone from
  the shared notification boundary: the accepted error tone for error
  notifications, warning tone for warnings, and standard tone for neutral,
  information, success, and action notifications. A stable-ID update within the
  default notification window stays silent, and a modal-scoped toaster never
  duplicates the global sound. Audio availability never changes notification
  publication, focus, live-region, dismissal, or recovery behavior. Background
  push notifications do not use this Web Audio feedback.

The complete decision and verification contract is recorded in
`docs/research/action-notifications-ux.md`.

### Task completion feedback

A confirmed task completion may emit one short confetti spray from the center
of the completion button that was activated and play one short completion
tone. Mouse, touch, and keyboard activation use the same button bounds for the
visual effect; completion paths without an activated button use the visual
viewport center. The confetti is a pointer-transparent, `aria-hidden`
presentation layer, and the tone adds no announcement or focus behavior.
Neither effect delays mutation confirmation, changes focus, repeats the status
announcement, or alters Planner geometry. Reopening a task, an optimistic
state that later rolls back, and a failed completion produce neither effect.
A batch completion plays the tone once for the confirmed command rather than
once per task.

Settings exposes **Task completion confetti on this device**, **Sound feedback
on this device**, and, when external assistant handoffs are available,
**Assistant copy** controls. Confetti and sound are enabled by default.
Assistant prefix and suffix start empty. These are device-local presentation
preferences rather than task or account data. The sound preference governs
confirmed task-completion and in-app notification tones. Assistant copy wraps
only **Copy for assistant** and **Open in Codex**. Under ADR 0033's 2026-10-03 amendment, both actions and Assistant copy settings
are available as explicit local exports for review before external submission.
Ordinary copy excludes those messages. `prefers-reduced-motion: reduce`
always suppresses confetti even when its device setting remains enabled; it
does not silently change the independent sound preference. The confetti removes
itself after its bounded animation. The sound uses accepted short Sonaut recipes
through one lazily created Web Audio player, tolerates unavailable or blocked
audio without changing task success or notification feedback, and never
introduces scores, streaks, or a recurring prompt.

### Offline and synchronization

The planner is automatically available offline after its first authenticated
bootstrap. Offline behavior does not add a setup flow, download control,
navigation destination, or step to an ordinary task command.

- Keep normal synchronized state visually quiet.
- Use the existing planner notice region only for offline, delayed, rejected,
  conflicted, or unsafe-storage states.
- “Saved on this device” means the local task and pending command are durable.
  Reserve “Synced” for server acknowledgement.
- The offline planner follows the latest validated device-local appearance
  mirror and cached saved timezone. Appearance changes remain online-only and
  never enter the task mutation queue.
- Never announce each queued command or queue decrement. Announce connectivity
  loss, recovery, and actionable rejection once.
- A true unresolved conflict may use one Review dialog. Keep routine retries
  inline and allow unrelated planner work to continue.
- Connectivity changes never move focus or cover planner controls.
- Cached entitlement cannot grant write access. Preserve server-rejected local
  work for review instead of silently deleting it.

The complete interaction and recovery contract is recorded in
`docs/research/offline-sync-ux.md`.

## Focus and accessibility

- Meet WCAG 2.2 AA contrast.
- Use the paired 2 px semantic focus ring with a 2 px semantic background
  offset.
- Preserve logical DOM order when columns scroll horizontally.
- Enter the recycled desktop Planner rail at the first interactive control in
  the leading visible day. A Tab or reverse-Tab boundary must not focus a day
  hidden to the left, move the horizontal scroll anchor, or trigger range
  recycling. When the pinned Braindump is visible, retain its earlier visual
  and keyboard position.
- Focused task shortcuts supplement visible controls and the approved Base UI
  context menu. Keep `E` for complete/reopen, `T` for Tomorrow, `B` for next
  week's Backlog, Shift+D for Duplicate, Command/Ctrl+C for Markdown copy, and
  both `.` and Shift+F10 for the full task action menu. Expose them with
  `aria-keyshortcuts` and menu
  labels; never run them from text editing or overlay contexts.
- Every actionable context-menu item starts with a Lucide icon. Section labels
  and separators are structural and do not receive icons.
- Render visual shortcut hints through the shared keyboard-shortcut primitive.
  Show Command on Apple platforms and Ctrl elsewhere, including when the
  platform is unknown; never display both. Hide visual hints on a clearly
  touch-only mobile browser unless keyboard input is observed. This affects
  only the hint: `aria-keyshortcuts` and command handling keep supporting both
  Control and Meta where applicable.
- Announce drag pickup, destination, drop, and cancellation.
- Announce the destination list and one-based position while moving.
- Treat each rendered task as a view instance: canonical task ID plus
  projection and group. Update all appearances after a mutation, but keep
  focus in the initiating projection.
- Labels must remain available to assistive technology when visually hidden.
- Dialogs and sheets trap focus, return focus to their trigger, close with
  Escape, and expose a labelled title.
- A context-menu selection of two or more tasks may open one compact dialog to
  name a parent task and atomically convert the selected rows into its ordered
  checklist. State that the sources move inside the parent and keep their task
  details; a shared execution placement transfers to the parent while every
  child becomes unplaced. Never perform the parent, relationship, and placement
  changes as separate browser mutations.
- Popovers return focus to their trigger. Task details trap focus, expose a
  labelled dialog title, and provide an explicit Close action.
- Movement and destructive actions restore a predictable focus target after
  success, cancellation, disappearance, and rollback.
- If an initiating task instance disappears, focus its next row, previous row,
  or local add control, in that order. Never jump to another projection of the
  same task. For operations that offer Undo, it restores the source instance
  and exact local order where manual ordering applies; placement reversal uses
  the same movement command.
- Checklist item deletion focuses its next item, previous item, then the
  persistent **Add a task** composer.
  Recurring completion uses the initiating task instance's fallback and never
  jumps to the new occurrence in another projection.
- Import error summaries link to the exact preview row. After commit, focus the
  View imported tasks action; Back or refresh must not resubmit.
- Dates include weekday, month, day, and year in accessible names.

Never remove outlines without supplying the shared focus treatment.

## Planner and task-library refinement controls

- The desktop Braindump control and the mobile Braindump destination show the
  Inbox glyph without a task count. Accessible names remain **Show Braindump**
  or **Hide Braindump**.
- Mobile app navigation keeps the word below its icon, and every mobile day
  summary centres date and planned time in both selected and unselected states.
- Duration uses one forgiving text field with labelled examples and includes a
  five-minute preset. AI duration work keeps the visible duration control in
  place and uses its compact busy indicator.
- Task-library cards show a planned-date action before time and duration.
  Parent cards add a checklist-task duration total only when it is positive and
  differs from the parent estimate.
- Optional label icons use the bounded Lucide set and always accompany the
  visible label name and existing color. A private raster List or label icon
  overrides the curated glyph visually, but the name and fallback glyph remain,
  and a failed image request falls back to that glyph rather than a gap.
- The custom-icon control belongs to the editor of something that already
  exists, never a creation form, and offers removal only while an image is
  stored. Lists and labels share one control so both read the same limits.
- List-result ordering stays inside the unfiltered selected List through named
  Move up/down card actions. It never changes a task's day, completion, or List.
- Planner card lift collapses the source slot. The active insertion gap uses the
  measured card height, including wrapped or expanded content.

## Motion

Motion explains state change and should finish quickly:

- Hover/focus feedback: 120 ms.
- Logo phase crossfade: 180 ms.
- Sheet/dialog entry: 200 ms.
- Drag overlay: follows direct manipulation without decorative easing.

Use opacity and transform only. Under reduced motion, remove movement and make
state changes immediate.

## Responsive verification

Every planner or task-library change is checked at:

- 375 × 812 px mobile.
- 768 × 1024 px tablet.
- 1280 × 800 px laptop.
- 1440 × 900 px desktop.

Verify long titles, empty and dense days, 200% zoom, keyboard-only navigation,
touch movement, duplicate task projections, collapsed completion, search and
filters, recurrence scope, reminder permission, long checklists, label
overflow, import Preview, offline queue and software keyboard, reduced motion,
read-only entitlement, and error rollback.

## Shared component and Storybook rule

A component used by a second production consumer moves to `@uredan/ui` and gains
a colocated story in the same change. Every export from `@uredan/ui` always has
a story.

Stories cover relevant variants, loading/empty/error/disabled states, keyboard
focus, reduced motion, and a narrow viewport. Interactive components include
interaction tests and accessibility checks.

The brand `Logo` is independently reusable and therefore ships with its own
Storybook story in `@uredan/brand`.

## Sync activity inspector

The explicitly requested [sync activity UX brief](../research/sync-activity-ux.md)
amends quiet healthy-sync presentation with one compact reserved header slot
immediately before Timeline. Actual task delivery, calendar projection refresh,
and metadata catalog reads may animate the glyph. A 120 ms entry and 180 ms exit
use opacity/transform only; reduced motion uses a static glyph and immediate
transitions. Hover, focus, or an open anchored Popover keeps it visible after
completion. Idle history is visually quiet. Aggregate confirmed counts, live
seconds, and owner-timezone start/completion dates are available on demand.
This presentation adds zero standard-flow steps. Existing offline/conflict/error
notices remain the recovery authority; healthy sync produces no toast or live
announcement. Never infer server provider-job progress, bytes, or success from
browser connectivity or local durability.

## Linear work sources and reviewed issue creation

Accepted in [ADR 0052](../adr/0052-linear-work-sources-and-reviewed-issue-creation.md)
with [Linear UX impact and baseline](../research/linear-integration-ux.md).
These are implementation requirements; acceptance does not enable the provider.

- Put Linear once under Settings → Integrations → Task and work sources. Reuse
  the low-step setup, independent-account details, selected scope and recovery
  patterns. Read-only discovery and separately permissioned issue creation need
  honest, separate capability copy.
- Reuse the contextual work-source rail and mobile in-place source surface.
  Linear uses All / Issues / Projects, bounded refinements/search and Load more.
  Show provider-owned status and workspace/team/project context; do not copy
  GitHub repository-number structure into Linear rows.
- An issue or selected sub-issue becomes one linked Uredan task. A project row
  explicitly describes one planning task, with no child import or List creation.
  Source estimates, dates and priorities remain context; never convert points
  to minutes or a project timeframe into an exact due date.
- Add uses the selected Planner day or deterministic Tasks composer destination.
  Add to... keeps the existing destination picker. Desktop drag accepts only a
  rendered writable deterministic destination and creates nothing before drop.
  Keyboard and touch use Add/Add to...; invalid drop never falls back.
- Read retained Linear issue/project provenance at the existing bottom source
  area of task details, independently of capture rollout. Keep the source title,
  identifier, workspace/accounts, relationship and captured/last-confirmed times
  distinct from local edits. Opening a validated available source uses a separate
  tab; unavailable sources keep text without a guessed link. Lazy loading and
  exact-task retry never block editing or move focus. Already loaded text remains
  readable offline, with links disabled until an online read confirms them.
- Local Linear Unlink uses the existing source confirmation and five-second
  Undo notification. Delay the local detach until Undo expires, preserve intent
  across in-app navigation, and keep unknown results available for exact-intent
  recovery. Restore only source presentation; never restore an older task
  snapshot or imply a provider deletion/relink. Read-only/offline/Trash states
  disable new unlink actions, while account disconnect does not block local
  removal. Confirmation returns focus to the existing task control; background
  reconciliation keeps current focus.
- Create Linear issue is a secondary action inside existing task details. Use
  an inline editable review of exact account/workspace/team/title/description
  and optional project. Include notes only when explicitly selected. Explain
  that confirm creates a visible real issue and may cause Linear notifications;
  do not describe Backlog/Triage as an unsent draft.
- Cancel before sending has no external effect. During sending, freeze the
  reviewed fields and show Close review; closing preserves the named result
  without promising a provider Undo. Retain only an owner/task-scoped operation
  UUID before transport so closing, navigation or reload can check that exact
  creation. Show Linear's configured default separately from live conformance
  evidence or publication authority. A stale task/grant/destination requires renewed
  review. Unknown outcome says Checking creation and prevents repeated confirm;
  acknowledged publication exposes Open in Linear. Unlink never implies remote
  deletion or a publication Undo.
- Reopening task details reads retained pending publication state independently
  of creation rollout, account access and writable entitlement. Keep recovery
  inline without moving focus: Check creation reads the exact reserved result;
  Finish linking completes an acknowledged local link; read-only uses Refresh
  status. Offline/errors preserve the hold. A null pending lookup cannot erase
  a known hold without an exact-operation terminal result. Source opening uses
  the existing currently validated retained-source projection.
- Preserve Stone paired surfaces, Figtree, current tokens, icon/radius policy
  and Base UI. Extend reusable panel/review controls in `@uredan/ui`, with
  colocated interaction/a11y stories before composing feature UI. Text conveys
  status and permission; provider colors do not carry authority.
- Follow the brief's focus/escape, 375 px, 200% zoom, keyboard/touch, read-only,
  offline/stale, partial-account-error, rollback, retention and disconnect
  contract. Ordinary planning and completion retain zero additional steps.
