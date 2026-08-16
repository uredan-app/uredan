# Task Markdown and smart directives UX impact

Status: implementation gate

Reviewed: 2026-08-16

## User outcome and frequency

People can make a task title easier to scan, keep structured long-form notes,
open useful links without first opening details, and assign an existing Label,
List, or priority while their hands are already in the title field. Task capture
and scanning are frequent; Markdown formatting and property directives are
optional accelerators. Success means ordinary title-only capture remains type
then Enter, Markdown is readable after save, links are visibly interactive, and
unrecognized directive-like prose is never removed.

The entry points remain the existing contextual `TaskComposer`, global Quick
Add, task cards, and task details. No destination, modal, recurring prompt, or
new server-owned task field is added.

## Existing journey and regression surface

The current Planner journey was inspected in the running mock product on
2026-08-15 at desktop width. Global Quick Add opens from **New task** with Title
focused; a contextual composer is already visible in each destination; Enter
submits; Escape closes Quick Add and returns focus; and the optional property
controls remain below the title. Opening a card takes one action and shows the
full-screen-on-mobile, centered-on-desktop task-details dialog. Title and Notes
are plain textareas which save on blur. Cards render the title and a truncated
plain-text notes preview inside the existing details target.

The 375 px structure, touch targets, focus order, and dialog behavior were
revalidated against the existing responsive implementation, Storybook stories,
and Playwright coverage. No production account or physical touch device was
used; local inspection used the repository's mock data and browser viewport
emulation. The live baseline exposed an unrelated existing mock-replica
BroadcastChannel notification, which is outside this feature.

The regression surface is title-only and repeated capture, contextual
destination defaults, Quick Add draft restoration, offline title-only capture,
List-scoped Label filtering, label-assignment follow-up recovery, task-card
click and keyboard activation, selection and context menus, completed-title
treatment, details autosave, attachment paste/drop, card density, external-link
navigation, screen-reader names, and 375 px wrapping.

Current standard steps:

| Journey                                |                                Before |                                 After |             Delta |
| -------------------------------------- | ------------------------------------: | ------------------------------------: | ----------------: |
| Create a title-only task               |               focus/open, type, Enter |               focus/open, type, Enter |                 0 |
| Apply a property with a visible picker |                   open picker, choose |                   open picker, choose |                 0 |
| Apply a matching title directive       |                           unavailable |                   type prefix, choose |      new shortcut |
| Edit notes                             | open details, focus Notes, type, blur | open details, focus Notes, type, blur |                 0 |
| See rendered notes while editing       |                        choose Preview |                  visible while typing |                -1 |
| Open a link from a card                |                           unavailable |             activate the visible link | new direct action |

## Current pattern evidence

- [Todoist's task-formatting guide](https://www.todoist.com/help/articles/format-text-in-a-todoist-task-e5dHw9)
  was reviewed on 2026-08-15. It deliberately limits compact task names to
  inline emphasis, code, strike, and links while allowing headings, quotes,
  lists, and code blocks in longer descriptions. Uredan adopts that
  title-versus-notes hierarchy, while retaining Markdown source as the
  canonical portable value.
- [Todoist's current Quick Add update](https://www.todoist.com/help/articles/a-cleaner-simpler-quick-add-june-29-PuIpiLmLh)
  was reviewed on 2026-08-15. It keeps capture title-first and supports explicit
  `#` and `@` property prefixes without making its optional details mandatory.
  Uredan borrows the anchored suggestion pattern, not natural-language dates,
  reminders, or hidden automatic classification.
- [Linear's editor guide](https://linear.app/docs/editor) was reviewed on
  2026-08-15. It combines Markdown input, a formatting toolbar, keyboard
  shortcuts, clickable URLs, lists, tables, and code in one editor. Uredan uses
  the same direct-formatting principle for task-sized notes without adopting
  collaborative document state, mentions, or automatic embeds.
- [BlockNote's Markdown interoperability guide](https://www.blocknotejs.org/docs/foundations/supported-formats)
  and [Markdown import guide](https://www.blocknotejs.org/docs/features/import/markdown)
  were reviewed on 2026-08-15. Its common CommonMark/GFM subset covers the
  structures Uredan renders in notes, but Markdown import and export are
  explicitly lossy for dialect-specific or editor-only structures. Uredan
  therefore keeps Markdown as the canonical task value and constrains the
  editor UI to Markdown-representable blocks and styles instead of exposing
  BlockNote-only formatting.

Official documentation was used instead of signed-in competitor accounts.
These products are pattern evidence, not visual or terminology templates.

## Options and rejected alternatives

1. Convert titles and notes to a structured rich-text database model. Rejected
   because it would create migration, sync, API, MCP, import, and rollback
   complexity when portable Markdown already fits the existing string fields.
2. Parse every `@`, `#`, or `!` token automatically when the task is submitted.
   Rejected because legitimate prose could be silently removed and a stale
   client catalog could become an authorization decision.
3. Put formatting and property controls in a new creation modal. Rejected
   because it slows the standard capture journey and duplicates Quick Add and
   contextual composers.
4. Keep the split source textarea and Preview mode. Rejected for Notes because
   formatting remains invisible during the frequent editing step and preview
   adds a mode switch.
5. Show source and rendered preview side by side. Rejected because it halves
   the useful width in the existing task-details surface and is especially
   disruptive at 375 px.
6. Use a constrained BlockNote editor for the common GFM contract, serialize
   every accepted edit back to Markdown, and keep an ordinary Markdown fallback
   when the rich editor cannot initialize. Selected because it preserves the
   existing field, autosave boundary, and standard step count while making the
   formatting result immediate.

## Recommended integration and before/after steps

Task titles accept a compact Markdown subset: strong, emphasis,
strikethrough, inline code, authored links, and bare autolinks. Cards render
that subset without headings or block layout. Notes remain Markdown source in
the existing Notes field and use one direct-formatting BlockNote surface: text,
headings, paragraphs, strong/emphasis/strikethrough, links, images,
blockquotes, ordered and unordered lists, task lists, tables, horizontal rules,
and fenced or inline code render while the person edits. The floating formatting
toolbar and slash menu expose only structures that serialize to this portable
Markdown contract; underline, colors, alignment, toggle blocks, arbitrary
files, audio, video, and other BlockNote-only structures stay unavailable.
Raw HTML stays escaped; no script, iframe, style, or embedded third-party widget
is executed.

Opening task details still takes one action, focus still moves into Notes on
one action, and leaving the complete editor still triggers the existing save.
The Markdown-safe formatting toolbar remains visible above the notes surface,
including before the editor has focus, so formatting and block controls are
discoverable without selecting text first. Activating a toolbar control keeps
the editor selection and remains inside the same composite editing surface;
leaving the complete editor still triggers the existing save. Typing `/` opens
the bounded block menu. Escape closes a BlockNote menu before it reaches the
surrounding task-details surface. Read-only details render the saved Markdown
without editing chrome. If the client-only rich editor cannot mount, an
ordinary source textarea remains available so notes are not blocked.

"Markdown support" means the portable CommonMark/GFM structures named above,
not lossless support for every Markdown dialect or editor-only feature.
Canonical storage remains the Markdown string so browser, MCP, imports, search,
offline sync, conflicts, and existing clients retain one value contract.

Authored `[short text](https://example.com/long/path)` links keep their short
text. Bare URLs render a compact hostname/path label with a visible external-
link cue, retain the full URL in their accessible name and title, and open in a
new tab. Activating a link must not also open task details. The rest of the
existing card title region remains the details target, including its keyboard
path.

Both title composers recognize the current token at the caret:

- `@query` searches currently applicable existing Labels;
- `#query` searches active Lists;
- `!query` offers `!h`/`!high`, `!m`/`!medium`, `!l`/`!low`, and
  `!n`/`!none`.

The list is anchored directly below the title field and shows the property kind
and matched name. Arrow Up/Down moves the active option; Enter or Tab applies
it; pointer or touch may choose it; Escape closes only the list and returns to
the unchanged title. Applying a choice removes only that token fragment,
normalizes the adjacent whitespace, and updates the existing property draft.
If no result is chosen, submission preserves the source exactly, including
unknown values such as `!help` or ordinary Markdown punctuation. Manual List,
Label, and priority controls remain available and authoritative.

Changing List through a directive uses the same client filtering as the
visible List control, so a no-longer-applicable List Label is removed from the
creation draft before submission. The server still validates owner, List,
Label applicability, entitlement, and every canonical input. Markdown and
directives add no browser-only data capability: MCP already reads and writes
the same Markdown strings and structured List, Label, and priority fields.

## State, responsive, accessibility, and data contract

| Concern              | Required behavior                                                                                                                                                                                                                                                                                                                                                       |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Empty and loading    | An empty title remains focused and usable. Notes show one editable empty paragraph with the existing placeholder; the client-only editor fallback remains a source textarea. An unavailable Label/List catalog omits those suggestions without blocking title capture; priority remains local.                                                                          |
| Keyboard and focus   | The suggestion surfaces expose their active option, preserve the caret, and let Escape unwind before the surrounding surface. The visible toolbar precedes the editor in DOM order, keeps native selection and undo, names its controls, supports documented block shortcuts, and keeps Ctrl/Cmd+B, I, and K available. Leaving the complete editor triggers save once. |
| Pointer and touch    | Suggestions and Markdown controls use existing 44 px mobile targets and compact desktop sizing. The persistent toolbar stays inside the bordered Notes surface and does not cover content or require a text selection. Links win over the card details target.                                                                                                          |
| Mobile               | The toolbar wraps within the 375 px viewport, menus stay above the software keyboard, and the direct-formatting notes surface uses the full available width without a split preview or horizontal overflow.                                                                                                                                                             |
| Read-only            | Saved Markdown renders and links remain usable without BlockNote editing chrome. Editing, toolbar mutation, slash commands, and directives are unavailable with the existing fields disabled.                                                                                                                                                                           |
| Offline              | Existing title-only offline Quick Add remains title-only. Metadata suggestions are not offered while the related catalog/mutation path is offline, and directive-like text stays raw. Cached Markdown continues to render.                                                                                                                                              |
| Error and rollback   | A failed task or notes save preserves the existing draft/error behavior and recoverable Markdown value. A failed post-create Label assignment retains its existing retry action. Rich-editor initialization failure falls back to the Markdown source textarea.                                                                                                         |
| Disabled             | A disabled title or Notes editor exposes no suggestion list, formatting command, block handle, or editable content.                                                                                                                                                                                                                                                     |
| Destructive          | No destructive action is introduced. Clearing or applying a directive is local draft editing and remains undoable with the native text undo history before submit.                                                                                                                                                                                                      |
| Reduced motion       | No new motion is required; opening, highlighting, and switching preview use immediate state changes.                                                                                                                                                                                                                                                                    |
| Security and privacy | Rendered links allow only safe URL protocols. Raw HTML is escaped. External links use `noopener noreferrer`; remote images use lazy loading and no-referrer behavior. No content enters logs.                                                                                                                                                                           |

The database, task schemas, limits, ownership predicates, idempotency keys,
offline protocol, imports, and existing application/MCP capability versions do
not change. Canonical task strings contain Markdown source. Browser rendering
is presentation; browser directive parsing produces the same structured create
input an MCP client already supplies directly.

## Verification plan

- Unit-test inline title parsing/rendering, safe protocols, authored and bare
  URL labels, full GFM notes output, raw-HTML escaping, and formatting commands.
- Add shared Storybook stories and interactions for title Markdown, external
  links, direct notes formatting, block insertion, long content, toolbar focus,
  375 px wrapping, read-only state, fallback, and reduced motion.
- Unit-test `@`, `#`, and `!` matching; caret-token boundaries; keyboard and
  pointer selection; unmatched-text preservation; List-scoped Label filtering;
  manual property changes; offline/read-only suppression; and submit/error
  restoration in both composer variants.
- End-to-end create one Markdown/link title with each directive type, verify
  canonical title and properties, open the external link without opening task
  details, visually format GFM notes, verify the saved Markdown after reload,
  and re-run ordinary title-only creation and details autosave.
- Inspect the completed Planner and task-details journey at desktop and 375 px,
  with keyboard-only capture and link activation, then run formatting,
  architecture, MCP, lint, typecheck, relevant tests, Storybook, and app build.

## 2026-08-16 persistent toolbar refinement

### User outcome and frequency

People editing Notes can recognize the current block type without a form-field
visual competing with the editor, apply the common Markdown block formats in
one action, and insert the remaining portable block structures without
remembering slash commands. Notes editing retains the same open, focus, type,
and blur-to-save journey, so the standard-flow step delta remains zero.

### Existing journey and regression surface

The accepted persistent BlockNote toolbar was revalidated in its shared
component, Storybook interactions, and installed `@blocknote/shadcn` adapter.
BlockNote's block-type control intentionally reuses its generic select trigger,
which keeps form-field height, padding, radius, and shadow after Uredan flattens
the floating toolbar into a persistent inline surface. The current toolbar
otherwise exposes block type, bold, italic, strikethrough, inline code, and
link controls; lists and quotes remain inside the block selector, while table,
divider, and image insertion remains discoverable only through `/`.

This is a narrow refinement of the exact direct-formatting pattern already
researched above, so another external product comparison would not change the
entry point or information hierarchy. The regression surface is block-format
selection, selection preservation, autosave on leaving the complete editor,
menu Escape and focus return, 375 px wrapping, 44 px coarse-pointer targets,
read-only suppression, fallback editing, and Markdown serialization.

### Options and rejected alternatives

1. Keep the generic BlockNote select unchanged. Rejected because it reads as a
   separate form field among compact editing commands.
2. Replace the selector with only icon buttons. Rejected because headings and
   the current block type become harder to scan and the toolbar grows without
   a stable text anchor.
3. Keep a compact block selector, add one-click buttons for the common list,
   quote, and code-block transformations, and group table, divider, and image
   under one labelled Insert menu. Selected because it preserves the complete
   portable Markdown contract while keeping less frequent insertion actions
   progressively disclosed and avoiding redundant indentation controls.

### Recommended integration and before/after steps

Restyle only the Notes toolbar's block trigger as a 32 px desktop ghost control
with no field border or shadow; coarse pointers retain a 44 px target. Keep the
current block label and chevron, BlockNote option list, keyboard navigation,
and focus treatment. Place inline styles and common block transformations in
compact visual groups. Every control is borderless and shadowless at rest;
hover and selected state use the shared accent surface, while keyboard focus
retains the shared temporary focus ring. A labelled **Insert** menu contains
**Table**, **Divider**, and **Image** and uses BlockNote's own insertion
commands and editor portal so selection, Escape, and theme inheritance remain
inside the editing surface. Do not expose indentation controls, underline,
colors, alignment, toggles, arbitrary files, audio, or video.

### State, responsive, accessibility, and data contract

- The toolbar wraps by control group without horizontal overflow at 375 px;
  desktop controls stay 32 px and coarse-pointer controls stay at least 44 px.
- Every icon action has a BlockNote tooltip and accessible name. Toggle buttons
  expose their selected state through semantics and the shared accent surface,
  never a persistent outline.
- The block selector and Insert menu keep arrow-key navigation, Enter, Escape,
  portal theme inheritance, editor selection, and focus return. Leaving the
  complete editor still invokes the existing blur save once.
- Empty, loading, error, fallback, read-only, offline, rollback, destructive,
  and reduced-motion behavior does not change. Read-only Notes render no
  toolbar. No destructive action or animation is added.
- Canonical storage remains the same Markdown string. No task schema,
  ownership, entitlement, browser route, application capability, or MCP
  contract changes.

### Verification plan

- Extend shared Storybook interaction coverage for a one-click block toggle,
  the Insert menu, selector styling hooks, selected/disabled semantics, and
  Markdown output.
- Recheck wrapping and effective target sizes at 375 px, plus keyboard opening,
  selection, Escape, focus return, and read-only suppression.
- Visually inspect the shared editor in light and dark mode, then run focused
  UI tests, Storybook, format, architecture, MCP, lint, typecheck, and the
  relevant app build.

## 2026-08-16 single-surface editor refinement

### User outcome and frequency

People editing task Notes should see one calm field, one focus boundary, and a
toolbar whose symbols share one visual weight. An empty field should remain
quiet because the visible **Notes optional** label already names it. Notes
editing keeps the same open, focus, type, format, and blur-to-save journey, so
the standard-flow step delta remains zero.

### Existing journey and regression surface

The production task-details screenshot supplied on 2026-08-16 shows the
focused Notes editor with the toolbar and document body reading as two outlined
regions. The shared component currently combines an outer focus-within ring, a
toolbar dividing border and muted fill, and BlockNote's nested editor surface.
Task details also supplies **A useful next step, link, or reminder** inside the
already labelled empty editor. Finally, BlockNote-provided text-style controls
and Uredan's explicit Lucide block controls render with different intrinsic SVG
dimensions, which makes adjacent symbols appear uneven.

This is a narrow visual correction to the exact direct-formatting pattern
researched above. It introduces no workflow or information-hierarchy change,
so another external product comparison would not change the insertion point.
The regression surface is the complete editor focus boundary, toolbar command
semantics, empty Notes, fallback editing, autosave on leaving the complete
editor, 375 px wrapping, 44 px coarse-pointer targets, read-only rendering,
dark mode, and Markdown serialization.

### Options and rejected alternatives

1. Keep the nested visual boundaries and only change their colors. Rejected
   because the toolbar and document would still read as separate fields.
2. Remove every focus indicator. Rejected because keyboard focus would become
   unclear and would violate the shared accessibility treatment.
3. Keep one outer field boundary and shared focus ring, remove the toolbar
   divider and nested editor outline, omit redundant task-details placeholder
   copy, and normalize toolbar glyphs to the shared 16 px, 2 px-stroke icon
   geometry. Selected because it fixes the hierarchy without changing any
   command, focus transition, or saved value.

### Recommended integration and before/after steps

Render the toolbar and document on one background inside the existing rounded
field. The complete component owns the only persistent border and the only
focus-within ring; toolbar controls retain their individual temporary keyboard
focus rings. Remove the toolbar's separator and nested editor outline. Keep the
same grouped controls, accessible names, pressed states, menus, shortcuts, and
wrap behavior while giving every toolbar SVG the same 16 px box and 2 px stroke
weight. Task details stops passing placeholder copy, and the shared rich editor
uses no default placeholder; the source fallback follows the same empty state.

### State, responsive, accessibility, and data contract

- Desktop and 375 px layouts keep the current field height and toolbar wrap.
  Compact controls stay 32 px and coarse-pointer targets stay at least 44 px.
- Pointer, touch, keyboard, selection preservation, menu Escape/focus return,
  tooltip, pressed, and disabled semantics do not change. The outer ring remains
  visible whenever focus is anywhere in the editor composite.
- Empty Notes show an editable empty paragraph without helper copy. Read-only
  empty Notes keep the existing **No notes.** state; initialization failure
  keeps the ordinary textarea fallback without a placeholder.
- Loading, error, offline, rollback, destructive, and reduced-motion behavior
  does not change. No animation or destructive action is added.
- Canonical storage remains the same Markdown string. No task schema,
  ownership, entitlement, browser route, application capability, or MCP
  contract changes.

### Verification plan

- Add shared Storybook interaction assertions for one outer border/ring, no
  toolbar divider or nested editor outline, empty-placeholder absence, and
  consistent toolbar SVG dimensions and stroke weight.
- Recheck toolbar commands, pressed states, autosave, read-only suppression,
  fallback behavior, 375 px wrapping, coarse-pointer targets, keyboard focus,
  and light/dark rendering.
- Re-run the task-details browser journey at desktop and 375 px, then focused
  UI tests, Storybook accessibility, format, architecture, MCP, lint,
  typecheck, and the relevant app build.

## 2026-08-16 compact bounded editor growth

### User outcome and frequency

People should be able to click anywhere in the Notes document area and begin
typing without an unexpectedly tall empty field. Short notes are the common
case, so the editor should start compact, grow without a manual resize step as
content is added, and stop before a long note takes over Task details. Success
means the complete visible body is a focus target, short notes use less vertical
space, and long notes remain editable through an internal document scroll.

### Existing journey and regression surface

The user-provided production view on 2026-08-16 shows that the outlined Notes
field extends substantially below the first empty paragraph, while clicks in
the lower portion do not focus the editor. The shared component currently gives
both the BlockNote wrapper and its nested editor a 9rem minimum height, but only
the nested document owns text focus. This creates visible field space whose hit
behavior does not match its appearance.

The journey remains Task details -> Notes -> type or format -> leave the editor
to save. Entry, completion, cancellation, and focus return are unchanged, and
the standard-flow step delta is zero. The regression surface is empty and short
Notes density, pointer and touch focus, caret placement in existing content,
keyboard traversal through the toolbar, long-note growth and scrolling, toolbar
visibility, 375 px wrapping, read-only Notes, fallback editing, autosave, and
Markdown serialization. This is a narrow correction to the accepted inline
editor pattern, so additional external product research would not change its
existing insertion point or information hierarchy.

### Options and rejected alternatives

1. Keep the current height and add a click handler only. Rejected because it
   fixes focus but preserves unnecessary empty space for the common short-note
   case.
2. Remove minimum and maximum heights entirely. Rejected because an empty
   editor would become too small and a long note could expand without bound.
3. Give the editable body a 4.5rem minimum, natural growth up to an 18rem
   maximum, internal overflow after the cap, and focus forwarding from blank
   body space. Selected because it matches the visible boundary to its hit area
   while keeping long content bounded and the toolbar available.

### Recommended integration and before/after steps

Keep the existing toolbar and document inside one bordered field. Remove the
wrapper's fixed 9rem minimum. Put the document in an explicit editable-body
region with a 4.5rem minimum and 18rem maximum; its content determines height
between those bounds and the body scrolls vertically after reaching the cap.
Pointer or touch activation on otherwise blank body space focuses the BlockNote
document at its current end. Native interaction inside text, links, checklist
controls, and other editor content keeps its existing target and caret behavior.
No control, screen, confirmation, or recurring step is added.

### State, responsive, accessibility, and data contract

- Desktop and 375 px layouts use the same content-driven bounds. Toolbar wrap
  and coarse-pointer 44 px control targets remain unchanged.
- Keyboard traversal, visible outer `focus-within` treatment, selection,
  formatting menus, Escape behavior, links, checkboxes, and read-only rendering
  remain unchanged. Blank-body pointer and touch activation now forwards focus;
  clicks on interactive document content are never intercepted.
- Empty and short content use the 4.5rem body minimum. Long content grows until
  18rem and then exposes ordinary vertical scrolling. No motion is introduced,
  so reduced-motion behavior is not applicable.
- Loading, initialization failure, offline, error, disabled, rollback, and
  destructive behavior do not change. The textarea fallback remains directly
  focusable and manually resizable.
- Canonical storage remains the same Markdown string. No task schema,
  ownership, entitlement, browser route, application capability, or MCP
  contract changes.

### Verification plan

- Add Storybook interaction coverage proving that blank space below a short
  document focuses the editor, the empty body is 4.5rem, content-driven height
  grows, and sufficiently long content is capped at 18rem with vertical scroll.
- Preserve toolbar, link, checklist, read-only, fallback, empty-placeholder,
  icon, and Markdown-output coverage.
- Extend the Task-details end-to-end journey with the same focus and bounded
  sizing assertions, inspect desktop and 375 px rendering, then run focused UI
  tests, Storybook accessibility, format, architecture, MCP, lint, typecheck,
  and relevant production builds.
