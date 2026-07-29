# Uredan brand guidelines

Status: MVP design gate

Last updated: 2026-07-29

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
- Highlight origin: 68% × 28% of the master grid (43.52 × 17.92 units).
- Gradient direction: lower left to upper right.
- Lockup gap: 18 units between the mark and wordmark.
- Wordmark: lowercase `uredan`, Figtree Semibold, with normal tracking.

The highlight must remain in the same position for dawn, day, sunset, and
night. Do not rotate, stretch, crop, outline, or add a drop shadow to the mark.

## Time phases

Automatic phase selection uses the IANA timezone saved on the user profile.
The boundaries are deliberately simple and deterministic:

| Phase  | Local time  | Gradient                           |
| ------ | ----------- | ---------------------------------- |
| Dawn   | 05:00–08:59 | Indigo → pink → warm orange        |
| Day    | 09:00–16:59 | Sky blue → cyan → pale amber       |
| Sunset | 17:00–20:59 | Violet → magenta → orange → amber  |
| Night  | 21:00–04:59 | Near-black slate → indigo → violet |

Static assets must select a named phase. Favicons use `day`; default social
artwork uses `sunset`. Static metadata must never derive a phase from the build
machine’s clock.

Installable app icons also use the static `day` phase. They place the mark on a
solid white or Stone-50 square with at least the normal clear space around the
circle. Maskable exports keep the complete mark inside the platform safe zone;
operating-system icon masks must never crop the circle.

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

## Clear space and minimum size

Clear space equals one quarter of the mark diameter on every side. Nothing
except the wordmark in the supplied lockup may enter this area.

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
mode so it remains legible over every ambient gradient; the public website
retains its existing Stone-500 secondary token. Semantic red, amber, and green
tokens also have contrast-reviewed light and dark pairs.

The authenticated product offers these curated ambient themes:

| Theme       | Kind       | Ambient direction                       |
| ----------- | ---------- | --------------------------------------- |
| Neutral     | None       | Stone canvas only                       |
| Ocean       | Single hue | Quiet sky and ocean blue                |
| Violet      | Single hue | Quiet lavender and violet               |
| Aurora      | Multi hue  | Cyan → blue → violet                    |
| Ember       | Multi hue  | Rose → orange → amber                   |
| Time of day | Dynamic    | Dawn, day, sunset, or night brand phase |

Each theme has a light and dark treatment. The selected color mode controls
surface lightness; Time of day changes hue placement only. Ambient stops use
substantially less chroma and opacity than the identity mark and remain behind
opaque or near-opaque product surfaces.

Browser chrome resolves to the current neutral canvas, never a gradient.
Install splash surfaces and checked-in icons stay deterministic and use the
static light/day treatment.

Gradients are reserved for the logo, selected identity moments, small accents,
and the authenticated app's curated ambient canvas. Do not use gradient body
text, gradient-filled controls, gradients inside task cards or dialogs,
arbitrary user-supplied colors, or continuously moving gradients.

## Typography

Figtree is the product and brand typeface. Use the variable font when
available, with this fallback stack:

`Figtree, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`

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

## Misuse

Do not:

- Change the mark geometry between phases.
- Move the highlight or reverse the gradient direction.
- Add clock hands, dates, rings, badges, or illustrations inside the circle.
- Place the gradient wordmark without the mark.
- Add shadows, glows, strokes, bevels, or continuous animation.
- Put a phase mark on a background that compromises its circular edge.
- Use a runtime-derived phase for static files.
- Let an ambient theme recolor semantic text, focus, warning, error, success,
  destructive, priority, or selection meaning.
- Let Time of day override an explicit Light or Dark appearance choice.
- Give AI access or connected-client controls a separate visual identity,
  vendor color, glowing treatment, or decorative gradient. They use the same
  quiet Settings hierarchy, semantic tokens, and Uredan identity as every other
  account control.

## Source of truth

The package at `packages/brand` owns logo geometry, phase timing, and tokens.
Product code must consume those exports rather than recreate gradients or
phase boundaries.

The editable master is `packages/brand/assets/masters/uredan-brand-master.svg`.
The square app-icon SVG masters live beside the optimized brand assets.
Platform PNGs are deterministic raster exports of those masters; do not redraw
the mark in an application package.
