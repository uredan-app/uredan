# Task Markdown and smart directives UX impact

Status: implementation gate

Reviewed: 2026-08-15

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
| Preview rendered notes                 |                           unavailable |                        choose Preview |       optional +1 |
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
  a smaller Write/Preview control appropriate to single-user task notes rather
  than adopting collaborative rich-text state, slash commands, mentions, or
  automatic embeds.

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
4. Use inline Markdown rendering, a shared GFM notes editor, and an anchored
   directive list that applies only an explicit selection. Selected because it
   preserves the existing fields and standard steps, keeps manual controls
   complete, and makes cancellation lossless.

## Recommended integration and before/after steps

Task titles accept a compact Markdown subset: strong, emphasis,
strikethrough, inline code, authored links, and bare autolinks. Cards render
that subset without headings or block layout. Notes remain Markdown source in
the existing Notes field and gain a small formatting toolbar plus **Write** and
**Preview** modes. Preview renders GitHub-flavored Markdown including headings,
paragraphs, strong/emphasis/strikethrough, links, images, blockquotes, ordered
and unordered lists, task lists, tables, horizontal rules, and fenced or inline
code. Raw HTML stays escaped; no script, iframe, style, or embedded third-party
widget is executed.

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

| Concern              | Required behavior                                                                                                                                                                                                                  |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Empty and loading    | An empty title remains focused and usable. An unavailable Label/List catalog omits those suggestions without blocking title capture; priority remains local.                                                                       |
| Keyboard and focus   | The suggestion surface uses listbox/option semantics, exposes the active option, preserves the caret, and lets Escape unwind it before the surrounding surface. Toolbar buttons have names and Ctrl/Cmd+B, I, and K work in Notes. |
| Pointer and touch    | Suggestions and Markdown controls use existing 44 px mobile targets and compact desktop sizing. Links win over the card details target.                                                                                            |
| Mobile               | The list stays within the 375 px viewport and above the software keyboard; the notes toolbar wraps without horizontal overflow; Preview is readable in the existing full-screen details dialog.                                    |
| Read-only            | Saved Markdown renders and links remain usable. Editing, toolbar mutation, and directives are unavailable with the existing fields disabled.                                                                                       |
| Offline              | Existing title-only offline Quick Add remains title-only. Metadata suggestions are not offered while the related catalog/mutation path is offline, and directive-like text stays raw. Cached Markdown continues to render.         |
| Error and rollback   | A failed task or notes save restores the existing draft/error behavior. A failed post-create Label assignment retains its existing retry action. Rendering failure falls back to readable source text.                             |
| Disabled             | A disabled title or Notes editor exposes no suggestion list or formatting command.                                                                                                                                                 |
| Destructive          | No destructive action is introduced. Clearing or applying a directive is local draft editing and remains undoable with the native text undo history before submit.                                                                 |
| Reduced motion       | No new motion is required; opening, highlighting, and switching preview use immediate state changes.                                                                                                                               |
| Security and privacy | Rendered links allow only safe URL protocols. Raw HTML is escaped. External links use `noopener noreferrer`; remote images use lazy loading and no-referrer behavior. No content enters logs.                                      |

The database, task schemas, limits, ownership predicates, idempotency keys,
offline protocol, imports, and existing application/MCP capability versions do
not change. Canonical task strings contain Markdown source. Browser rendering
is presentation; browser directive parsing produces the same structured create
input an MCP client already supplies directly.

## Verification plan

- Unit-test inline title parsing/rendering, safe protocols, authored and bare
  URL labels, full GFM notes output, raw-HTML escaping, and formatting commands.
- Add shared Storybook stories and interactions for title Markdown, external
  links, notes Write/Preview, long content, toolbar focus, 375 px wrapping,
  read-only state, and reduced motion.
- Unit-test `@`, `#`, and `!` matching; caret-token boundaries; keyboard and
  pointer selection; unmatched-text preservation; List-scoped Label filtering;
  manual property changes; offline/read-only suppression; and submit/error
  restoration in both composer variants.
- End-to-end create one Markdown/link title with each directive type, verify
  canonical title and properties, open the external link without opening task
  details, edit and preview GFM notes, reload, and re-run ordinary title-only
  creation and details autosave.
- Inspect the completed Planner and task-details journey at desktop and 375 px,
  with keyboard-only capture and link activation, then run formatting,
  architecture, MCP, lint, typecheck, relevant tests, Storybook, and app build.
