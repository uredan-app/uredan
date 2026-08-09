# ADR 0011: Appearance modes and ambient themes

- Status: Accepted
- Date: 2026-07-28
- Extends: [ADR 0002](./0002-base-ui-and-design-governance.md)

## Context

Uredan began with a light-only product surface so its foundational neutral system
could stabilize before visual variants multiplied. Users now need standard
light, dark, and device-following appearance behavior plus a small curated set
of colored themes. The themes must keep the planner calm, preserve semantic
contrast, and avoid turning tasks or controls into decoration.

This is an explicit product expansion. It changes the previous MVP exclusion
of dark product surfaces and the previous restriction that kept gradients
inside the identity mark and very small accents.

## Decision

The authenticated product supports two independent, account-owned preferences:

- color mode: `system`, `light`, or `dark`, defaulting to `system`;
- visual theme: `neutral`, `ocean`, `violet`, `aurora`, `ember`, or `time`,
  defaulting to `neutral`.

`ocean` and `violet` are single-hue themes. `aurora` and `ember` are multi-hue
themes. `time` selects dawn, day, sunset, or night from the user's saved IANA
timezone and the existing brand phase boundaries. Every visual theme has
separate light and dark treatments. Color mode always has authority over
lightness: a time-based theme never changes an explicit light surface to dark
or an explicit dark surface to light.

Themes may add a low-chroma, low-opacity ambient gradient to the authenticated
app canvas and edge-to-edge page backdrop. Ordinary cards, task rows, inputs, menus,
dialogs, semantic states, and text remain token-driven neutral surfaces.
Gradients do not carry priority, success, warning, error, or destructive
meaning. They do not continuously animate. Selection remains a dedicated
semantic treatment with a structural border and contrasting foreground, but
its contrast-reviewed surface and border pair follows the selected visual
theme so selection belongs to the surrounding palette without relying on hue
alone.

The selected visual theme also supplies one flat, contrast-independent planning
accent for the fixed Timeline state accepted by ADR 0022. The accent may tint a
fixed Timeline block and its saved start-time text at low chroma; it is not a
gradient, and the visible time plus `Fixed` label continue to carry the meaning.
Automatic blocks and ordinary task-card surfaces remain neutral. Warning,
error, success, priority, and focus keep their own semantic tokens. Selection
uses its separate theme-paired semantic tokens and is never derived from the
planning accent.

Preferences live in the existing Settings route and save immediately as
discrete, reversible choices. They do not add a top-level destination, modal,
planner step, or duplicate command. PostgreSQL is authoritative for signed-in
accounts; validated non-sensitive cookies mirror the values for first paint and
mock-mode testing. Invalid or absent stored values fall back to
`system` + `neutral`.

The public website offers the same color modes and curated visual themes. Its
controls remain in the website footer so the standard marketing journey gains
no recurring step, modal, or top-level destination. Website choices are
device-local presentation preferences stored in validated browser storage;
they do not read or overwrite account-owned app preferences. The website
defaults to `system` + `neutral`, and its `time` theme uses the browser's local
IANA timezone without requesting location access.

Static manifest splash colors and install icons remain deterministic. Runtime
browser theme color resolves to the current neutral website or app canvas,
never to a gradient. The runtime browser-tab favicon and rendered Uredan logo
use the selected theme's identity gradient; Neutral and Time of day retain the
current phase gradient. This does not alter install icons, social artwork, or
other static metadata.

The device-stored offline planner uses validated local appearance mirrors and
its cached saved timezone. Appearance changes remain server-authoritative and
online-only; they are not task mutations and never enter the offline task
synchronization queue.

## Consequences

- Brand tokens now define paired light/dark neutrals and curated ambient
  palettes plus a representative flat planning accent, identity gradient, and
  accessible selection pair for each curated theme, while retaining Stone as
  the product's neutral family.
- Shared UI must use semantic tokens instead of fixed light-only Stone,
  warning, or error utilities where those values would lose contrast.
- System mode responds to live `prefers-color-scheme` changes. The time theme
  re-evaluates at 05:00, 09:00, 17:00, and 21:00 in the saved timezone and when
  the page resumes visibility.
- Reduced motion makes appearance changes immediate. Other users may receive
  the existing 180 ms phase transition, but no gradient drifts or loops.
- The website applies validated device-local appearance before first paint,
  follows live system-color changes, and keeps a choice active for the current
  visit when browser storage is unavailable while reporting that it was not
  saved.
- The profile migration is expand-only: nullable metadata columns are added,
  with application fallbacks rather than database defaults or constraints.
- Theme additions or arbitrary custom colors require a new review of contrast,
  performance, Storybook coverage, and the calm-product constraint.
