# ADR 0039: Custom label icons and expanded icon presets

- Status: Accepted
- Date: 2026-08-20
- Partially supersedes:
  [ADR 0036](./0036-planner-and-task-library-flow-refinements.md)
- Related:
  [ADR 0012](./0012-mcp-first-application-access.md),
  [ADR 0021](./0021-compact-task-label-actions-and-color-cues.md), and
  [ADR 0026](./0026-list-scoped-task-labels.md)

## Context

[ADR 0036](./0036-planner-and-task-library-flow-refinements.md) gave user Lists
a private custom-image override alongside their curated 25-glyph preset, and
gave global and List-scoped labels a bounded optional icon drawn from seven
Lucide glyphs. Labels therefore recognise far fewer subjects than the Lists
they sit beside, and repeat glyphs quickly once an owner keeps more than a
handful. Lists can carry a personal image; labels cannot.

That asymmetry has no product reason behind it. A label is the second
organizing axis in Uredan and is rendered in the same pickers, the same task
metadata rows, and the same management surfaces as a List. The seven-glyph
preset was a first bounded step, not a decision that labels deserve weaker
recognition.

The accepted List custom-image rule also shipped with its browser control in
the New List form rather than the Edit List form. A List that does not exist
yet cannot own an image, so the control wrote to whichever List happened to be
selected behind the popover, and the editor for an existing List offered no way
to reach the capability at all.

The user supplied the explicit product decision to give labels their own
uploaded icons and a wider preset. Extending an accepted bounded-icon rule to a
second entity needs an explicit decision before implementation.

The supporting interaction and regression evidence is recorded in
[Custom label icons UX](../research/custom-label-icons-ux.md).

## Decision

Widen the bounded label icon preset from 7 to 32 curated Lucide glyphs. The
preset stays a closed enumeration validated at the database, application, and
browser boundaries; arbitrary icon names remain rejected. Every glyph accepted
before this change keeps its exact stored value and meaning, so no label
migrates. Where a glyph already exists in the List preset it keeps the List
vocabulary's visible name, so one glyph never reads as two different things.

Give global and List-scoped labels the same nullable private custom-image
override that ADR 0036 accepted for Lists, through dedicated versioned
read/write capabilities. The browser accepts PNG, JPEG, or WebP up to 128 KiB
and 512 by 512 pixels, rejects SVG and animated or malformed input, and uploads
only after server-validated authentication. A dedicated owned record stores the
validated content, media type, byte size, and update time; an authenticated
private route returns the image bytes at a label-version-keyed URL, so a
replaced image is never served from cache. Label reads report whether an owned
icon exists, and only a label that has one is rendered from that route: a
standard label glyph must never depend on a failed image request. Replacing or
removing an image updates only that owned record, and account deletion cascades
to it.

Custom images are recognition only. Visible label names, focus, selection,
contrast, and the preset fallback glyph remain required, and an uploaded image
never carries lifecycle, priority, status, or destructive meaning. A failed
image request falls back to the preset glyph rather than leaving a gap.

Label contracts that carry the widened enumeration or the new stored-icon flag
receive their next schema version. The flag is optional, so a payload that does
not resolve custom-icon state leaves a reader's existing knowledge intact
rather than asserting that no image exists.

Both entities present the capability through one shared upload control. Removal
is offered only while an image is stored, so the standard-icon action can never
spend a version bump undoing nothing. The control belongs to the editor for an
entity that already exists: it moves out of the New List form into the Edit
List form, and it sits in each label's icon editor beside the preset chooser.

Canonical label-icon mutation, like the accepted List-icon rule, stays online
only. Cached label metadata continues to render offline and never grants
entitlement or ownership.

## Consequences

- Labels and Lists reach visual parity: both carry a curated preset, an
  optional color, and one optional private image, and both keep their name as
  the semantic identity.
- Private label images require an additive owned content table and
  authenticated read/write capabilities. Label contracts carrying the label
  shape receive their next version; older recorded contracts keep their exact
  prior shapes.
- The upload control becomes shared UI with its own Storybook coverage instead
  of one inlined block, and the List capability becomes reachable from the
  editor where it belongs.
- A wider preset makes the icon chooser a longer scrolling menu. Visible option
  names, not glyph recognition alone, remain the way an owner picks one.
- Label reads resolve stored-icon state, so each label catalog read carries one
  additional owner-scoped lookup.
