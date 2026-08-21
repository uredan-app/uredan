# Custom label icons UX impact

Reviewed: 2026-08-20

Decision: [ADR 0039](../adr/0039-custom-label-icons-and-expanded-icon-presets.md)

Narrow extension of
[Planner and task-library flow refinements UX](./planner-task-library-flow-refinements-ux.md)
and [List-scoped labels UX](./list-scoped-labels-ux.md). The ownership, replica,
focus, keyboard, touch, offline, and rollback constraints recorded there remain
in force except where ADR 0039 changes bounded-icon and control-placement rules.

## User outcome and frequency

A person can tell their labels apart at a glance in a crowded picker: they pick
from 32 curated glyphs instead of 7, and they can upload a small private image
for a label the way they already can for a List. They can also actually reach
the accepted List upload capability, which currently sits in the wrong form.

Choosing an icon is occasional — it happens when a label is created or when an
owner tidies a catalog — while reading one is constant, on every task card,
picker row, and management row. That asymmetry is what justifies the work:
recognition cost is paid on every read.

Insertion points are the existing ones. Label icon selection stays in the label
icon editor in Tasks and in the List-label manager. The upload control joins
each of those editors and moves into the Edit List form. No top-level
destination, standard-flow modal, duplicate command, or recurring step is added,
and the standard flow step delta is zero: the icon editor an owner already opens
now also offers upload.

## Existing journey and regression surface

Labels carry a name, one of eight colors, and an optional icon from
`bookmark`, `flag`, `star`, `heart`, `leaf`, `briefcase`, `hash`. Lists carry a
name, the same eight colors, one of 25 curated glyphs, and an optional private
raster image stored in an owned table and served from an authenticated
version-keyed route.

The List upload control was mounted inside the New List popover while reading
`selectedList`, `listRenameIcon`, and `listRenameColorToken` — all rename-editor
state. A List being created owns nothing, so the control wrote to whichever List
was selected behind the popover, and the Edit List form exposed no upload at
all. The capability, route, repository, and MCP tools were complete and correct;
only the browser entry point was wrong.

`LabelColorIcon` renders every label indicator across the picker, the picker
popover trigger, task cards, the smart title input, the sidebar and context
menus, and both management surfaces. Task cards resolve label color and icon
from the label catalog by ID rather than from the task payload, so a label icon
change does not need to bump assigned task versions.

The repository code, accepted ADRs and guides, shared Storybook stories, and
the deterministic unit, Storybook, and PostgreSQL integration suites were
inspected on 2026-08-20. A local authenticated product was not available before
implementation, so baseline interaction evidence is code- and test-backed; the
verification plan covers the running mock product at desktop and 375 px.

The brand guide, Figtree typography, Stone token family, Lucide icon policy, and
radius rules were revalidated and need no change. Every added surface is carried
by existing tokens and primitives.

## Current pattern evidence

- [Todoist labels](https://www.todoist.com/help/articles/introduction-to-labels-dSo2eE),
  reviewed 2026-08-20, keeps label identity as name plus color and does not
  offer per-label imagery, which is the conservative baseline Uredan already
  matched. Uredan keeps the name authoritative and treats color, glyph, and
  image strictly as recognition aids layered on top of it.
- [Notion icons](https://www.notion.com/help/customize-and-style-your-content),
  reviewed 2026-08-20, lets a person set either a picked glyph or an uploaded
  image on the same object and falls back to a default when none is set. Uredan
  adopts that "preset or uploaded image, always with a fallback" model rather
  than inventing a third icon mode, but bounds the preset to a closed
  enumeration and keeps uploads private and authenticated instead of served from
  a public immutable URL.

The accepted List custom-image rule in
[ADR 0036](../adr/0036-planner-and-task-library-flow-refinements.md) already
resolved the security and fallback questions for exactly this interaction on a
sibling entity. Additional external research would not change the decision: the
open question was whether labels deserve parity, which is a product call, not a
pattern question.

## Options and rejected alternatives

1. Widen the preset only and skip uploads. Rejected because it leaves the
   asymmetry with Lists intact and the supplied product decision asks for both.
2. Allow arbitrary Lucide icon names instead of a closed enumeration. Rejected
   because unbounded glyph strings weaken visual consistency, defeat validation
   at the data boundary, and would couple stored data to an upstream icon
   package's naming. Keep a closed enumeration validated in three layers.
3. Reuse the List preset verbatim for labels. Rejected because labels express
   different subjects — deadlines, urgency, goals, bugs — that the List
   vocabulary does not cover. Take the useful overlap, keep shared glyphs on
   their existing visible names, and add label-specific semantics.
4. Make uploaded label icons public, or allow SVG. Rejected for the reasons
   already accepted for Lists: task organization is private, public immutable
   URLs leak identity metadata, and active SVG is an unnecessary parsing
   surface. Use authenticated private raster content with bounded dimensions and
   bytes plus the curated fallback.
5. Derive an icon URL for every label and let the 404 decide. Rejected because
   every standard label glyph would issue a failing request on every render.
   Reads report stored-icon state and only labels that have one are rendered
   from the route.
6. Add `hasCustomIcon` as a required field on the label contract. Rejected
   because a payload that cannot cheaply resolve it would have to assert
   `false` and silently erase a known image. Make it optional so an unreported
   value means "unchanged" rather than "absent".
7. Bump assigned task versions when a label icon changes, mirroring
   `set_icon`. Rejected because cards resolve label presentation from the
   catalog by ID, so the write would cost a version bump per assignment and buy
   nothing. Bump only the label version, which is what keys the icon URL.
8. Leave the List upload control where it is and only add the label one.
   Rejected because the existing placement is a defect: it targets the wrong
   List and hides the capability from the editor for an existing one.
9. Duplicate the upload block in all three editors. Rejected by the shared
   component rule. A second production location makes it a public `@uredan/ui`
   component with colocated stories in the same change.
10. Keep removal always enabled. Rejected because pressing it with no stored
    image spends an optimistic-concurrency version bump undoing nothing and can
    surface a spurious conflict. Offer removal only while an image is stored.

## Recommended integration and before/after steps

Before, changing a label's icon was: open the label overflow menu, choose
Change icon, pick from 7 glyphs, Save. After, it is the same sequence with 32
glyphs, and the same surface additionally exposes Upload icon and Use standard
icon. Upload and removal apply immediately on choice, like the accepted List
behavior, and do not wait for the editor's Save, which continues to govern only
the preset choice.

Before, uploading a List image was unreachable from the Edit List form and
misdirected from the New List form. After, it is: open the List overflow menu,
choose Edit, use Upload icon. Creating a List no longer offers an upload,
because a List that does not exist cannot own one.

## State, responsive, accessibility, and data contract

- **Desktop and mobile:** the upload control wraps its two actions and keeps
  them at least 44 px tall at 375 px. The 32-option icon menu is the existing
  scrollable `Select`, already proven at that width by the 26-option List menu.
- **Keyboard and focus:** the file input is a visually hidden input inside a
  styled label, so it is reachable by Tab and activated by Enter or Space with a
  visible focus ring. Both actions carry explicit accessible names naming the
  subject (`Upload a custom label icon`), because their visible text alone does
  not distinguish label from List. Icon editors keep their existing focus return
  to the row action that opened them.
- **Loading:** the upload action becomes `Saving…` and both actions disable
  while a write is in flight; the underlying editor and its preset chooser stay
  mounted.
- **Empty:** a label with no image renders its preset glyph, or the default tag
  glyph when it has no preset either. Removal is disabled in that state.
- **Error:** an unsupported media type or an oversize file is rejected in the
  browser before any request, with one message on the surface's existing error
  line. Server-side validation independently re-decodes the bytes and probes the
  real image, so a spoofed media type never reaches storage. A failed write
  leaves the previous icon intact. A failed image request at render time falls
  back to the preset glyph.
- **Read-only and offline:** read-only and offline sessions render every stored
  icon but expose no mutation, and the control explains why. Cached label
  metadata never grants entitlement or ownership.
- **Destructive:** replacing or removing an image writes only the owned icon
  record and the label version. No task, assignment, or label is deleted, and
  account deletion cascades to the icon record.
- **Reduced motion:** the control adds no animation.
- **Data contract:** the icon is owner-scoped and version-guarded. Reads and
  writes go through `labels.get_custom_icon` and `labels.set_custom_icon`, which
  browser and MCP adapters share.

## Verification plan

- Unit-test the URL helper's version keying and its unresolved-state fallback,
  the persistence port's byte/format/dimension validation, and the widened
  enumeration's acceptance of every previously stored glyph.
- Integration-test the new owned table against a disposable PostgreSQL: store,
  replace, and remove; assert the label version bump, optimistic-concurrency
  rejection on a stale version, a byte-size mismatch rejection, and that a
  second owner can reach neither the bytes nor the ID listing.
- Storybook-test the shared control's standard, uploaded, saving, and offline
  states, including its accessible names and the disabled removal action.
- Re-run the migration chain against a disposable database and prove the
  schema still matches the checked-in snapshot.
- Re-run label, List, checklist, replica, MCP registry, architecture, format,
  lint, typecheck, unit, integration, and Storybook gates.
- Browser-verify at desktop and 375 px: create and edit a label icon, upload and
  remove a label image, confirm task cards and pickers show it, confirm the Edit
  List form now uploads to the List being edited, and confirm the New List form
  no longer offers an upload.
