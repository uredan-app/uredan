# Uredan brand guidelines

Status: MVP design gate

Last updated: 2026-11-03

## Brand idea

Uredan means “orderly” or “neat” in Croatian. The identity should feel calm,
clear, and useful at any hour without becoming rigid, decorative, or
sentimental. The product helps people make today understandable and safely
hold everything else.

The identity has two parts:

- A circular time mark whose gradient changes with the user’s local time.
- A lowercase `uredan` wordmark set in Figtree Semibold.

The mark represents one day rather than a clock. It never gains clock hands,
numbers, calendar glyphs, or productivity symbols.

## Logo construction

The mark is always a true circle. Its geometry does not change between phases.
Only the gradient stops change.

- Master grid: 64 × 64 units.
- Circle center: 32 × 32 units.
- Circle radius: 30 units, leaving 2 units of optical breathing room.
- Gradient direction: lower left to upper right.
- Shadow: Stone-950 at 18% opacity, 0.5-unit vertical offset, and 0.5-unit
  blur, clipped to the mark's existing SVG viewport.
- Lockup gap: 18 units between the mark and wordmark.
- Wordmark: lowercase `uredan`, Figtree Semibold, with normal tracking.

The mark has no highlight or glow layer. Its single bounded shadow separates
the circle from quiet light and dark surfaces without enlarging the artwork or
painting outside its icon space. Do not rotate, stretch, crop, or outline the
mark, and do not add another shadow.

## Time phases

Automatic phase selection uses the IANA timezone saved on the user profile.
The boundaries are deliberately simple and deterministic:

| Phase  | Local time  | Gradient                                  |
| ------ | ----------- | ----------------------------------------- |
| Dawn   | 05:00–08:59 | Indigo → pink → warm orange               |
| Day    | 09:00–16:59 | Deep sky blue → sky blue → light sky blue |
| Sunset | 17:00–20:59 | Violet → magenta → orange → amber         |
| Night  | 21:00–04:59 | Near-black slate → indigo → violet        |

Static assets must select a named phase. The checked-in fallback favicon uses
`day`; default social artwork uses `sunset`. Static metadata must never derive
a phase from the build machine’s clock. In a running browser, the tab favicon
and rendered interface logo follow the selected visual theme's identity
gradient. Neutral and Time of day keep the current dawn/day/sunset/night phase;
the named colored themes use their matching curated identity gradients.

Installable app icons also use the static `day` phase. They place the mark on a
solid white or Stone-50 square with more than the normal clear space around the
circle. General-purpose exports are supplied at 192 × 192 and 512 × 512;
maskable exports are supplied separately at both sizes; the Apple touch export
is 180 × 180. The complete mark and its shadow stay inside the centered 40%
radius W3C maskable safe zone and Android's centered adaptive-icon safe area.
Operating-system icon masks must never crop the circle or make it look
edge-to-edge.

The interface may crossfade between phase variants in 180 ms. It must not
continuously animate the gradient. When `prefers-reduced-motion: reduce` is
active, the change is immediate.

## Logo variants

Use the four phase marks on white, Stone-50, or other quiet neutral
backgrounds. Use the monochrome black mark when gradients are unavailable or
when reproduction is one-color. Use monochrome white only on Stone-900 or
darker backgrounds.

The horizontal lockup is preferred for sign-in, marketing navigation, and
legal documents. The mark alone is preferred for app navigation, favicons,
avatars, and compact mobile surfaces.

On the authenticated Planner and Tasks desktop surfaces, the mark may be the
leading part of the persistent **Show/Hide Braindump** control. Place one
separate neutral Inbox glyph after the mark inside that control to identify the
behavior. Do not overlay the glyph, enter the mark's clear space, modify its
geometry, or make the gradient communicate expanded state. Mobile and
administration-only routes retain their existing identity navigation. Keep the
full time-adaptive mark visibly rendered at its standard 30 px product size in
both expanded and collapsed states; generic control icon sizing must not
shrink, mask, or replace it. Give the Inbox region the same 32 px compact
navigation footprint and 16 px icon size as adjacent authenticated navigation
items; its accessible label supplies the text, so no visible Braindump word is
added to the desktop header.

During the accepted alpha-access period, the primary website may place one
compact neutral **Alpha** text flag over the upper-right edge of the complete
mark or lockup. Authenticated app and sign-in identities omit the flag and use
the separate in-product Alpha notice for status context. Position a website
flag as a separate CSS layer whose wrapper keeps the identity's intrinsic
width; it must not take up adjacent header space or become part of the
identity's interactive hit area. The flag is product-status chrome, not part of
the logo: it must not alter master geometry, gradients, wordmark spacing,
favicons, installable icons, social artwork, or offline marks. Keep enough of
the mark and wordmark visible for immediate recognition, and remove the flag
when alpha access ends.

## Clear space and minimum size

Clear space equals one quarter of the mark diameter on every side. Nothing
except the wordmark in the supplied lockup and the temporary Alpha status
overlay defined above may enter this area.

- Digital mark minimum: 20 × 20 px.
- Digital lockup minimum height: 24 px.
- Print mark minimum: 7 mm.

At sizes below 24 px, use the optimized mark export and avoid the lockup.

## Color

The brand color is the changing gradient. There is no single accent color that
should be spread across the interface.

Product surfaces use paired Stone neutral scales. Light mode uses white,
Stone-50/100 surfaces, Stone-200 borders, and Stone-500/900/950 text. Dark mode
uses Stone-900/800 surfaces, quiet translucent borders, and Stone-400/50 text.
Small secondary app text uses Stone-600 in light mode and Stone-400 in dark
mode so it remains legible over every ambient gradient. Public website
secondary text uses Stone-500 in light mode and Stone-400 in dark mode.
Semantic red, amber, and green tokens also have contrast-reviewed light and
dark pairs.

The authenticated product and public website offer these curated ambient themes:

| Theme       | Kind       | Ambient direction                       |
| ----------- | ---------- | --------------------------------------- |
| Neutral     | None       | Stone canvas only                       |
| Ocean       | Single hue | Quiet sky and ocean blue                |
| Violet      | Single hue | Quiet lavender and violet               |
| Aurora      | Multi hue  | Cyan → blue → violet                    |
| Ember       | Multi hue  | Rose → orange → amber                   |
| Time of day | Dynamic    | Dawn, day, sunset, or night brand phase |

Each theme has a light and dark treatment. The selected color mode controls
surface lightness; Time of day changes hue placement only. The authenticated
product uses the saved profile timezone, while the public website uses the
browser's local IANA timezone and keeps its choice on that device. Ambient
stops use substantially less chroma and opacity than the identity mark and
remain behind opaque or near-opaque product surfaces.

Browser chrome resolves to the current neutral canvas, never a gradient. The
runtime tab favicon follows the same selected identity gradient as the rendered
logo. Install splash surfaces, checked-in fallback icons, and installable icons
stay deterministic and use the static light/day treatment.

The authenticated app paints its canvas edge to edge under supported browser
and installed-app chrome. Installed iOS uses a translucent status bar together
with `viewport-fit=cover`; interactive headers, navigation, dialogs, and controls
remain protected by the platform safe-area insets. Edge-to-edge treatment never
authorizes a gradient browser theme color or controls beneath an unsafe area.

Gradients are reserved for the logo, selected identity moments, small accents,
and the authenticated app or public website's curated ambient canvas. Do not
use gradient body text, gradient-filled controls, gradients inside task cards
or dialogs, arbitrary user-supplied colors, or continuously moving gradients.

Each curated visual theme may expose one representative flat planning accent
for scheduled Timeline blocks. Use it only as a low-chroma surface/border tint and
saved start-time accent alongside visible time and `Scheduled` text. It does not
recolor ordinary task cards or replace semantic warning, error, success,
priority, focus, or selection colors.

Selection uses dedicated, contrast-reviewed light/dark semantic tokens for
each curated theme. Task selection combines its theme-matched surface with a
clearly distinct border/ring and structural state; native text selection uses
the matching stronger highlight plus a contrasting foreground. Do not derive
either treatment from the subtle hover surface, the low-opacity ambient
gradient, or the flat planning accent, and never rely on hue alone.

## Typography

Figtree is the product and brand typeface. Use the variable font when
available, with this fallback stack:

`"Figtree Variable", Figtree, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`

The bundled Fontsource variable face registers as `Figtree Variable`. Browser
brand tokens and wordmarks must select that family before the installed Figtree
fallback; otherwise the fixed lockup can use a wider system face and crop its
last glyph. The master geometry and Figtree Semibold weight remain unchanged.

- Wordmark: 600.
- Display: 600, compact line height.
- Interface headings: 600.
- Body and controls: 400 or 500.
- Labels and metadata: 500.

Do not synthesize italics or use uppercase tracking as a primary brand device.

## Voice

Uredan is clear, gentle, and brief.

- Prefer “Plan today” to “Optimize your productivity.”
- Prefer “Move to tomorrow” to “Reschedule temporal allocation.”
- Acknowledge changed plans without judgment.
- Never shame users for overdue, rolled-over, or incomplete work.
- Use sentence case for interface copy.

## Audible feedback

Audible feedback is brief, nonverbal, optional, and subordinate to visible text
and accessible status announcements. Use only the accepted short Sonaut recipes:
the completion tone for confirmed task completion, error and warning tones for
their matching in-app notification severities, and the standard tone for
neutral, information, success, and action notifications. One device-local
**Sound feedback** preference controls these tones. Do not add speech, melodies,
repeated alarms, scores, streaks, or audio-only meaning. Playback failure must
remain silent and must never change task or notification success.

## Personal task system extension

The Tasks destination, Lists, due metadata, smart views, Trash, and global
Quick Add introduced by
[ADR 0013](../adr/0013-personal-task-system-and-navigation.md) do not change
the brand system. They use the existing Figtree type, Stone neutral tokens,
Lucide icons, radius policy, focus treatment, and motion timings.

Recurring tasks, time-based reminders, one-level checklists, flat labels,
saved views, previewed import, and offline Quick Add introduced by
[ADR 0014](../adr/0014-advanced-personal-task-workflows.md) use that same
system. Labels alone may use the eight small recognition tokens accepted in
ADR 0014: Stone, blue, teal, green, amber, orange, rose, and violet. They do
not authorize arbitrary color values, color-only meaning, a general accent
palette, sync gradients, celebratory recurrence motion, or notification
illustrations. The logo masters and time-adaptive identity remain unchanged;
label tokens never appear in the logo.

Canonical checklist tasks and expandable parent cards accepted by
[ADR 0034](../adr/0034-canonical-checklist-tasks-and-expandable-cards.md) add no
brand token, hierarchy color, gradient, or elevated nested-card treatment.
Use the ordinary task-card surface, Stone hierarchy, and one restrained
separation cue. The inherited List name and structural nesting communicate
context without color-only meaning.

List-scoped labels accepted by
[ADR 0026](../adr/0026-list-scoped-task-labels.md) use the same named tag glyph,
eight-token allowlist, text hierarchy, and contrast rules as global labels.
Scope is communicated by the List name and picker grouping, never by a new
color family or color alone.

Task statuses accepted by
[ADR 0032](../adr/0032-task-status-workflows.md) reuse the same Stone, blue,
teal, green, amber, orange, rose, and violet recognition-token allowlist. A
small status dot stays beside the visible status name and fixed progress
category; it does not authorize arbitrary colors, badge-only meaning, or a
second semantic success/error palette. The default recognition mapping is New
blue, To Do Stone, Doing amber, and Done green, while completion remains
structurally explicit through the existing Complete/Reopen control and
completed projection.

Quick Add may expose existing labels inside its optional details region. Label
selection uses the same neutral checkbox and text treatment as task details;
an optional colored tag glyph remains subordinate to the visible label name. It does
not add chips to the title-first state or another capture step.

Keep task-library hierarchy quiet:

- use whitespace, type weight, and Stone borders before color or elevation;
- keep the time gradient inside the Uredan identity, never as a selected List,
  navigation, due-state, search, or Quick Add fill;
- use restrained red only with explicit `Overdue`, error, or irreversible
  action text;
- distinguish List, planned date, weekly Backlog, due date, completion, and
  Trash with labels and structure rather than reusing label colors as status;
- use only the bounded Lucide List-icon preset for user Lists; an unset icon
  falls back to the standard List glyph, while the system Braindump keeps its
  dedicated Inbox glyph. A List icon alone may use the existing Stone, blue,
  teal, green, amber, orange, rose, or violet recognition tokens accepted by
  ADR 0028; keep the visible List name and never use its color for state;
- render labels as named text chips with at most one small colored tag glyph,
  and checklist progress as quiet metadata;
  never assign user meaning through color alone;
- say `Saved on this device — waiting to sync` for local captures and reserve
  `Saved` without qualification for server-authoritative state;
- describe skipped, missed, paused, unsupported, or undelivered recurrence and
  reminder states without blame or urgency decoration;
- call the unlisted task home **Braindump**, not Inbox, and keep nonjudgmental
  language when work is late, unplanned, or restored.

No new brand token, logo variant, accent family, illustration, or elevated
ordinary task-card treatment is approved for this feature set.

Daily capacity and the optional guided planning flow accepted by
[ADR 0041](../adr/0041-daily-capacity-and-guided-planning.md) use the same
Figtree, Stone hierarchy, semantic surfaces, focus treatment, and motion
timings. Capacity is always neutral descriptive text. It does not authorize a
score color, meter gradient, warning treatment for an ordinary overage,
celebration, streak, badge, sound, or alternate ritual identity.

## External integration identity

Provider identity is recognition metadata inside Uredan, not an alternate
product brand. Google Calendar, GitHub, Gmail, and Slack connections may use a
provider-approved mark only beside the visible provider name. Do not turn a
connection surface, button, page, Available work panel, task, or Timeline into
a provider-colored card, accent family, gradient, or decorative illustration.

When one provider has multiple connected accounts, show its mark once at the
provider-group heading. Account sections use verified email or login and
provider-resource text, not repeated provider marks, profile photos, domain or
organization logos, or account-specific brand colors. Work and personal
accounts share the same neutral hierarchy; color never communicates account
identity, connection health, or source authority by itself.

External event and calendar colors are subordinate hints and never the only or
primary source of meaning. Use neutral Uredan surfaces, visible provider or
calendar text, standard semantic state, and the existing focus treatment.
External event blocks must remain structurally distinct from Uredan task
blocks: no task checkbox, task-card silhouette, completion motion, or editable
appearance. This calendar expansion adds no Uredan brand token, logo variant,
or provider-specific design-system primitive. The accepted boundary is defined
by [ADR 0027](../adr/0027-read-only-calendar-integrations.md).

GitHub work items use the same neutral source hierarchy: a visible Issue or
Pull request label, repository and number, lifecycle or relationship text, and
validated source action. The GitHub mark or Lucide recognition icon is
subordinate and never replaces visible text. Available work rows remain
structurally distinct from task cards until explicit creation, and linked task
provenance never recolors completion, priority, Status, due state, or task
surfaces. This adds no provider color family, repository avatar, organization
logo, or GitHub-specific token. The accepted boundary is defined by
[ADR 0038](../adr/0038-read-only-github-work-sources.md).

Azure DevOps uses that same neutral hierarchy. Keep **Azure DevOps**, **Boards
work item** or **Pull request**, organization, project or repository, item
number, lifecycle, relationship, and source action available as text. A
provider-approved Microsoft or Azure DevOps mark is subordinate recognition
metadata and never replaces those labels. Do not import Azure blue as an
accent, reuse organization or project avatars, recolor work-item types, or turn
Boards and Repos into separate visual systems. Broad permission, stale,
throttled, permission-required, deleted-source, and disconnect states use the
existing Uredan semantic tokens and explicit copy. The accepted boundary is
defined by
[ADR 0043](../adr/0043-read-only-azure-devops-work-sources.md).

Every later registered provider follows the same provider-neutral identity
rule accepted by
[ADR 0040](../adr/0040-bounded-provider-integration-platform.md). A
provider-approved mark may appear once beside the visible provider-group name
and as subordinate recognition metadata on a selected source, linked task, or
integration-account choice. In an account choice it is compact and decorative,
never replaces the complete account label, and does not become an account
avatar. It never creates a provider-colored page, task surface,
connection-health color, ambient theme, gradient, animation, or component token.
Compact multi-source summaries keep complete text and accessible names; task
details list every provider and source. Healthy state stays neutral and quiet.
Pending, stale, permission, failure, outbound delivery, and destructive states
use existing semantic Uredan tokens plus explicit text, never provider color or
logo treatment. Preparing or publishing externally adds no celebratory motion,
sound, or alternate brand identity.

Calendar preferences may use a strict owner-chosen `#RRGGBB` display color as
one subordinate swatch beside the visible calendar name. It never recolors the
Google mark, provider/account state, task cards, dialogs, ordinary controls, or
semantic feedback. The shared color picker's functional spectrum is an input
affordance rather than a brand or ambient gradient. This narrow calendar
exception does not authorize arbitrary colors for Lists, Labels, priorities,
themes, selection, or any other domain.

## GitHub and social artwork

The identity kit in `packages/brand/assets/kit` holds the static artwork for
Uredan's GitHub presence. It adds no logo variant, token, or phase; every file
places the unchanged master mark and lockup on a quiet Stone surface.

- The organization avatar uses the `day` mark at 4.5× on a solid Stone-50
  512 × 512 square, so square, rounded, and circular crops keep well over the
  normal clear space.
- README banners and repository social previews use the `sunset` mark at the
  left, followed by Figtree Semibold text that starts at the lockup's wordmark
  offset. Banners are 1600 × 400 with paired light (Stone-50) and dark
  (Stone-900) versions; social previews are 1280 × 640 on Stone-50 with all
  content inside an 80 px safe space.
- Headlines and titles use the strong text color. A second line or subtitle uses
  the secondary color: Stone-600 on light and Stone-400 on dark.
- Claude, Cursor, and other partners appear only as words in a title or
  subtitle. Do not add partner logos or colors, and do not claim marketplace
  review, approval, or public connection availability.
- Keep links and explanatory copy as live README text; artwork carries only the
  name, headline, or title.

Sources keep live Figtree text. Exports are outlined so they render without the
font, and `pnpm brand:kit` regenerates them with a contact sheet. The kit README
maps each export to its GitHub destination and lists suggested alt text.

## Misuse

Do not:

- Change the mark geometry between phases.
- Reverse the gradient direction or move the bounded shadow outside the mark
  viewport.
- Add clock hands, dates, rings, badges, or illustrations inside the circle.
- Place the gradient wordmark without the mark.
- Add glows, strokes, bevels, continuous animation, or any shadow beyond the
  single bounded brand shadow.
- Put a phase mark on a background that compromises its circular edge.
- Use a runtime-derived phase for static files.
- Let an ambient theme recolor semantic text, focus, warning, error, success,
  destructive, or priority meaning, or weaken the structural and contrast
  requirements of selection.
- Let Time of day override an explicit Light or Dark appearance choice.
- Give AI access, public AI education, or connected-client controls a separate
  visual identity, vendor color, glowing treatment, or decorative gradient.
  They use the same quiet hierarchy, semantic tokens, and Uredan identity as
  every other product or account surface.

## Source of truth

The package at `packages/brand` owns logo geometry, phase timing, and tokens.
Product code must consume those exports rather than recreate gradients or
phase boundaries.

The editable master is `packages/brand/assets/masters/uredan-brand-master.svg`.
The square app-icon SVG masters live beside the optimized brand assets.
Platform PNGs are deterministic raster exports of those masters; do not redraw
the mark in an application package.
