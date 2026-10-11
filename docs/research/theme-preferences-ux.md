# Theme preferences UX impact

Status: Accepted implementation brief

Reviewed: 2026-07-28

## User outcome and frequency

A signed-in Uredan user can make the planner comfortable in their environment:
follow the device by default, explicitly keep light or dark mode, and optionally
choose a restrained color atmosphere. This is an occasional setup preference,
not part of daily planning. Success means the chosen appearance is immediate,
survives reloads and devices, and never reduces planner readability.

## Existing journey and regression surface

Desktop currently uses account menu → Settings. Mobile uses the existing
Account item in bottom navigation. Settings opens as a dedicated page whose
first interactive control is “Back to planner”; Profile contains the only
current preference, Time zone.

The standard planner flow remains unchanged. The appearance flow is:

1. Open the existing Account/Settings entry.
2. Choose one Appearance or Theme option.
3. Return to the planner.

The delta to daily planning is zero steps. A preference change takes one step
inside Settings and saves without a separate button or confirmation.

Adjacent regression surfaces are the planner canvas and header, task and
Braindump surfaces, task inspector, menus/popovers/dialogs, Settings,
sign-in/loading/error/offline states, the device-stored offline planner, mobile
bottom navigation, browser chrome, Storybook, and the existing
timezone-driven logo.

The local mock product was inspected at 1280 × 800 and 375 × 812. The current
Settings page has no appearance control, no arrival autofocus, and no saved
planner scroll/focus restoration. Existing account-menu Escape behavior
returns focus to its trigger. The in-app browser's full-page mobile screenshot
stitching was unreliable, so responsive geometry was also checked from computed
layout and will be revalidated with the repository Playwright matrix.

## Current pattern evidence

Reviewed from current official public documentation on 2026-07-28:

- [Sunsama user settings](https://help.sunsama.com/docs/settings/user-settings/)
  keeps Dark mode inside its existing Display settings. System follows the
  operating-system or browser preference, and Settings is also reachable from
  the command palette. Its public documentation does not describe colored
  themes, the default, or whether appearance syncs between devices.
- [Todoist theme settings](https://www.todoist.com/help/articles/change-color-themes-zD0N5K)
  places named palettes in Settings on desktop and mobile and separately
  documents cross-device theme sync and automatic dark mode.
  [Todoist's 2025 changelog](https://www.todoist.com/help/articles/changelog-entries-from-2025-SsEIOCtjK)
  says Auto Dark Mode is enabled by default for new installations.
- [Linear account preferences](https://linear.app/docs/account-preferences)
  keeps Interface and theme in existing Preferences and supports Light, Dark,
  System, presets, and custom themes. Linear's
  [paired System flavors](https://linear.app/changelog/2024-06-17-a-new-home-for-your-projects)
  show that device lightness and palette identity can remain independent.
  Uredan rejects Linear's arbitrary custom-theme editing because it would weaken
  contrast guarantees and add setup complexity.
- Apple's
  [dynamic wallpaper settings](https://support.apple.com/en-za/guide/mac-help/-mchlp1103/mac)
  provide a useful separation: time may change a visual treatment while an
  explicit Light or Dark choice still constrains lightness.

Authenticated live workspaces were not used, so exact transition timing,
initial-paint behavior, and undocumented cross-device storage could not be
verified. The decision uses the documented information hierarchy and defaults,
not copied branding or ornamental details.

## Options and rejected alternatives

1. A planner-header theme switch was rejected as a duplicate high-frequency
   control for an occasional preference.
2. A new Appearance destination or modal was rejected because Settings already
   owns profile preferences and the choice is reversible.
3. One combined list of “Light Ocean”, “Dark Ocean”, and similar variants was
   rejected because it multiplies options and obscures device-following
   behavior.
4. Separate Appearance and Theme controls in existing Settings were chosen.
   This follows the clearest current pattern and lets every palette respect
   System, Light, or Dark.
5. Custom colors, true-black mode, location permission, animated gradients,
   and gradients on tasks or controls were rejected as higher-complexity or
   lower-legibility alternatives.

## Recommended integration and before/after steps

Add an Appearance section after Profile and before Subscription:

- Appearance: System, Light, Dark.
- Theme: Neutral, Ocean, Violet, Aurora, Ember, Time of day.

Each choice is a labelled native radio with a visible selected indicator and a
44 px touch target. Theme cards include a decorative light/dark preview, but
the label and selected state never depend on color alone. Selection previews
immediately and saves in place. Success is announced politely; failure restores
the previous appearance, retains focus, and exposes an inline alert.

The selected theme colors only the ambient app canvas. Cards, planner columns,
task rows, form controls, overlays, semantic messages, focus rings, and text
continue to use paired semantic tokens.

## State, responsive, accessibility, and data contract

- Desktop: three Appearance choices remain on one compact row; Theme uses a
  responsive card grid.
- Mobile/touch: controls stack without horizontal page overflow; each radio
  label remains at least 44 px tall and the section stays in the existing page.
- Keyboard: Tab enters each radio group, arrow keys change its selected native
  radio, and focus remains on the chosen control while saving.
- Focus: entering or leaving Settings is unchanged. No modal, trap, or new
  focus-return contract is introduced.
- Loading/disabled: server-rendered preferences avoid an initial loading
  placeholder. Both groups are temporarily disabled only while their immediate
  save is outstanding.
- Error/rollback: a failed optimistic preview restores the last
  server-confirmed pair and announces what did not save. Rapid writes are not
  allowed to race.
- Empty/destructive: not applicable because the option sets are fixed and every
  selection is reversible.
- Read-only entitlement: appearance remains editable because it does not mutate
  task data or grant subscription access.
- Offline: after the first authenticated planner bootstrap, the cached
  device-local planner uses the latest validated appearance mirror and cached
  saved timezone. Appearance controls remain online-only and appearance writes
  never enter the task synchronization queue. A missing or invalid mirror
  falls back to `system` + `neutral`.
- Reduced motion: gradient and surface changes are immediate. Otherwise the
  maximum appearance transition is the existing 180 ms phase duration.
- Persistence: the API validates a strict partial preference payload, derives
  ownership from the server session, and returns canonical values.
  PostgreSQL is authoritative. Nullable profile fields fall back to
  `system` + `neutral`; mock mode and first paint use validated mirror cookies.
- Time of day: uses the saved IANA timezone without location access. It changes
  phase at the existing 05:00, 09:00, 17:00, and 21:00 boundaries but never
  overrides explicit or device-resolved lightness.

## Verification plan

- Unit-test preference parsing, mode resolution, invalid fallbacks, phase
  boundaries, DST behavior, and next-phase scheduling.
- Test owner-scoped repository persistence, strict API validation, partial
  updates, mirror cookies, mock mode, and failure behavior.
- Add a deterministic Storybook theme gallery and exercise shared components
  in light and dark semantic tokens with accessibility checks.
- In Playwright, verify System on a dark device, explicit Light on a dark
  device, explicit Dark on a light device, immediate selection, reload
  persistence, failed-save rollback, saved-timezone dynamic phase, reduced
  motion, keyboard radios, touch/mobile layout, no overflow, and a cached
  offline planner whose root/body/app surfaces use the latest local appearance
  without changing task synchronization behavior.
- Run Axe on Settings plus representative planner light/dark/theme states.
- Re-run the unchanged planner task, navigation, read-only, billing, and
  destructive journeys in the existing Chromium/WebKit viewport matrix.

## Public website extension

Status: Accepted product extension

Reviewed: 2026-07-31

### User outcome and frequency

A visitor can make every public Uredan page comfortable on the current device
with the same System, Light, Dark, Neutral, Ocean, Violet, Aurora, Ember, and
Time of day vocabulary as the planner. This remains an occasional presentation
choice. Success means the choice applies immediately across home, comparison,
and legal pages, survives navigation and reloads on that device, and never
changes account data or marketing content.

### Existing journey and regression surface

The current public journey is header navigation or a call to action, page
content, then the footer. It has no appearance control and is light-only. The
extension adds two optional footer selects after the existing product and legal
links. Reading, comparison, sign-in, and start-free flows gain zero recurring
steps; changing one appearance value takes one footer interaction.

The regression surface is the sticky header, hero, planner preview, tinted and
raised sections, calls to action, comparison tables, legal content, footer,
browser chrome, safe areas, first paint, and the 375/768/1280/1440 px matrix.
The source experience was traced in the website layout, semantic CSS tokens,
existing website Playwright coverage, and the theme runtime used by the
authenticated app. The production build was then inspected at desktop and
375 px: light Aurora and dark Neutral stayed readable, the footer controls
stacked without overflow, and the page reported no console or framework
errors.

### Current pattern evidence

The accepted 2026-07-28 evidence above was revalidated against the official
Sunsama, Todoist, and Linear documentation on 2026-07-31. It still supports
separating device-following brightness from a named palette, using labelled
native controls, and keeping appearance outside the primary workflow. The
website is a narrower presentation-only use of that exact interaction, so a
new competitor workflow study would not change the option structure.

### Options and rejected alternatives

1. Reusing authenticated account preferences before sign-in was rejected
   because website and app sessions may use different origins and public
   presentation must not depend on authentication.
2. A header control was rejected because it adds a permanent high-attention
   action beside sign-in and start-free controls, and becomes crowded on mobile.
3. A new settings page or modal was rejected because two reversible choices do
   not justify navigation or focus trapping.
4. Two native footer selects were chosen as the least disruptive, keyboard- and
   touch-friendly extension of the accepted separate-control model.

### Recommended integration and before/after steps

The website defaults to `system` + `neutral`. A visitor may choose one color
mode and one visual theme in the footer. Each selection previews immediately,
updates neutral browser chrome, and is stored in validated local storage. Time
of day uses the browser's local IANA timezone without location permission. The
ambient gradient remains behind neutral semantic surfaces.

The standard marketing flow is unchanged. The optional appearance flow changes
from unavailable to: reach the footer, change one labelled select, continue on
the same page with focus retained.

### State, responsive, accessibility, and data contract

- Desktop and tablet: Appearance shares the footer grid without altering
  primary navigation; the footer becomes two columns before space becomes
  constrained.
- Mobile/touch: controls stack with at least 44 px targets and remain inside
  safe-area gutters without horizontal overflow.
- Keyboard/focus: native selects retain focus after a change. There is no trap,
  automatic focus, or focus-return contract.
- Loading/empty/disabled/read-only/destructive: not applicable because the
  fixed local options are synchronously available, reversible, and do not
  mutate user data or entitlements.
- Error and rollback: malformed stored values fall back to `system` +
  `neutral`. If storage is unavailable, the selection remains active for the
  current visit and an alert explains that it was not saved; no useful
  in-memory choice is rolled back.
- Persistence: browser local storage is authoritative only for the public
  website on that device. It never reads or writes owner, task, billing, auth,
  cookie, or MCP state.
- System and time changes: System reacts to live device-color changes. Time of
  day refreshes at phase boundaries and when the page becomes visible.
- Reduced motion: appearance transitions become immediate.

### Verification plan

- Unit-test storage parsing, strict fallback, serialization, and the pre-paint
  bootstrap contract.
- In Playwright, cover System on a dark device, explicit mode override, every
  named ambient theme, reload persistence, local phase, keyboard focus, browser
  chrome, reduced motion, WCAG A/AA, and no overflow across supported viewports.
- Re-run existing home, comparison, legal, safe-area, screenshot, and call-to-
  action coverage in light mode to protect the unchanged marketing journey.

## Sign-in elevation correction

Status: Accepted narrow correction

Reviewed: 2026-07-31

### User outcome and frequency

A signed-out visitor should see one calm, internally consistent sign-in surface
whenever authentication is required. Success means the raised panel remains
clearly separated from the canvas in light and dark modes without a light halo
that makes the canvas appear to change color around it.

### Existing journey and regression surface

The existing journey remains: arrive at `/sign-in`, review the alpha notice,
activate Continue with Google, and return to the requested authenticated route.
The correction adds no step, focus transition, route, control, or persistent
state. Its regression surface is limited to the neutral sign-in canvas, panel,
border, button, browser theme color, light/dark rendering, safe-area padding,
and 375 px layout.

The reported production dark-mode screenshot and the current component and
token definitions were inspected. The canvas resolves to Stone-900 and the
panel to the intended raised Stone-800 surface, but the panel's custom shadow
mixes the light foreground into transparency. That creates a visible glow and
makes the nearby canvas appear lighter than the rest of the page.

### Current pattern evidence

This is a narrow correction to the accepted Uredan theme contract above: app
canvas, raised surface, border, and elevation already have semantic tokens for
both color modes. Current external product research is not needed because no
workflow or information hierarchy changes; the accepted evidence remains
applicable and the defect is an inconsistent use of Uredan's own tokens.

### Options and rejected alternatives

1. Make the panel and canvas the same color. Rejected because it removes the
   accepted raised-surface hierarchy and does not address the invalid glow.
2. Add a dark-mode-only custom shadow. Rejected because it duplicates theme
   logic in the sign-in route.
3. Use the shared semantic overlay shadow. Chosen because it already darkens
   elevation appropriately in both modes and avoids a new token or component.

### Recommended integration and before/after steps

Replace only the foreground-derived sign-in panel shadow with the shared
semantic overlay shadow. Before and after flows are identical: land on sign-in,
activate the Google action, and continue. The standard-flow delta is zero.

### State, responsive, accessibility, and data contract

- Desktop, tablet, mobile, touch, keyboard, focus, and reduced motion are
  unchanged because only paint changes.
- Loading, error, disabled, and read-only behavior remain within the existing
  panel; empty, rollback, destructive, and cancellation states do not apply.
- The panel keeps its semantic raised background, text, and border contrast in
  light, dark, and system modes. No gradient, animation, or color-only meaning
  is introduced.
- Authentication, return paths, cookies, ownership, billing, and MCP contracts
  are unchanged.

### Verification plan

- Assert in Playwright that the dark sign-in canvas and panel retain their
  intended distinct semantic backgrounds and that the shadow is darkening, not
  a light foreground-derived glow.
- Recheck the route at desktop and 375 px in light and dark modes, including
  keyboard focus, disabled sign-in, error placement, no overflow, browser theme
  color, and automated accessibility.

## MCP parity

The repository does not yet contain the accepted MCP transport or application
adapter, so this change cannot expose a live preference tool. It keeps the
feature provider-neutral at reusable boundaries: one typed appearance
contract, one owner-scoped profile operation, and a strict partial update
schema. The accepted MCP implementation must expose equivalent read and update
capabilities for color mode and visual theme without routing an agent through
the browser UI or weakening session-derived ownership.

## Theme-coherent selection and identity follow-up

Status: Accepted narrow correction

Reviewed: 2026-08-09

### User outcome and frequency

When a user chooses a visual theme, selection, the rendered Uredan identity,
and the browser-tab favicon should visibly belong to the same palette while
remaining accessible. The setting journey, choice frequency, and success
announcement do not change; success means the existing choice updates all four
surfaces immediately and survives the existing persistence path.

### Existing journey and regression surface

The existing flow remains Settings -> Appearance or Theme -> one immediate
choice -> return to planning, with zero added steps or focus transitions. The
current implementation was traced through the shared brand tokens and Logo,
the app and website theme runtimes, website pre-paint bootstrap, metadata
favicon link, task-card and native text-selection styles, Storybook theme
gallery, and theme Playwright coverage.

The correction affects paint only. Its regression surface is the task-card and
native text-selection contrast in light and dark modes, every curated palette,
the header/footer/app logos, phase changes for Neutral and Time of day, browser
tab favicon updates, static install icons, reduced motion, and initial website
paint. The accepted theme research above still covers the exact settings
pattern; another external workflow study would not change this paint-only
integration.

### Options and rejected alternatives

1. Keep one blue selection pair for every theme. Rejected because it is the
   reported mismatch and makes Neutral, Violet, Aurora, and Ember feel
   disconnected from their chosen palette.
2. Fill selection with the ambient gradient. Rejected because selection needs
   predictable foreground and border contrast and must not rely on color alone.
3. Recolor focus, status, and priority together with selection. Rejected
   because those semantics remain independent and already have established
   contrast contracts.
4. Use a dedicated flat light/dark selection pair and vivid identity gradient
   for each curated theme. Chosen because it preserves semantic structure and
   AA contrast while making the theme coherent.

### Recommended integration and before/after steps

The shared brand package owns each theme's identity gradient and paired
selection surface/border. Neutral and Time of day resolve logo and favicon from
the current phase; Ocean, Violet, Aurora, and Ember use their matching identity
gradient. Runtime favicons change with the rendered logo, while checked-in PWA,
Apple, social, and fallback favicon assets remain deterministic.

Before and after interaction steps are identical. Theme selection still saves
through the existing browser or account path and retains focus. No control,
modal, route, navigation item, data field, or MCP capability is added.

### State, responsive, accessibility, and data contract

- Desktop, tablet, mobile, touch, keyboard, focus, loading, disabled,
  read-only, error rollback, persistence, offline task data, and destructive
  behavior are unchanged because this correction adds no interaction or data.
- Every flat selection surface keeps readable task text; every stronger
  selection border also provides a contrasting native text-selection
  foreground. Task selection retains its border/ring and structural selected
  state, so hue is never the only cue.
- Theme and phase updates replace the logo and favicon gradient immediately.
  They add no animation; the existing 180 ms surface transition and reduced-
  motion behavior remain unchanged.
- The fallback favicon and installable icons remain usable before runtime and
  in operating-system surfaces that cannot observe the selected theme.

### Verification plan

- Unit-test the bounded theme-to-gradient resolver, SVG favicon data, complete
  theme selection palette, and contrast ratios for light/dark task and native
  text selection.
- Extend the brand Storybook gallery so every theme renders its matching logo
  and selected sample in both color modes.
- In Playwright, change website and authenticated-app themes and assert that
  ambient paint, selection tokens, rendered logo gradient, and favicon update
  together; keep the phase-boundary and static PWA coverage.
- Re-run format, architecture, MCP registry, lint, typecheck, focused unit
  tests, Storybook, browser accessibility, responsive layout, and production
  builds.

## Shared button reduced-motion correction (2026-10-11)

### Outcome, existing journey, and evidence

With reduced motion requested, switching the device appearance while reviewing
an offline sync queue must immediately preserve readable controls. The full
single-worker browser run found intermediate button foreground/background
colors with a 3.06:1 contrast ratio during the light-to-dark transition. The
shared `buttonVariants` also styles the desktop Planner navigation link. The
queue dialog and header retained their correct final colors; the shared button
was missing the reduced-motion override already used by the mobile navigation.

ADR 0011, this brief, and the product UI guide already require immediate
appearance changes under reduced motion. The local production-mode mock
Planner, failure screenshots, browser traces, Button stories, and theme runtime
confirm that this is a narrow correction of that accepted pattern. No new
workflow or external-product research is needed. Brand, logo, Figtree, semantic
colors, tokens, and Base UI primitives remain appropriate.

### Options and recommended integration

Honor reduced motion in the existing shared button styles. Keep the normal
transition for users who have not requested reduced motion. Changing the color
palette or suppressing the contrast rule would not fix the missing motion
preference. No journey gains a step, control, modal, or destination.

### State and verification contract

The same rule covers desktop links, keyboard focus, touch buttons, dialogs,
loading and disabled controls. There is no new data, empty, error, read-only,
rollback, destructive, server, or MCP behavior. Existing controls and focus
return remain unchanged. Verify the real computed transition styles under
reduced motion, then switch the device to dark mode and check the complete queue
recovery journey for accessibility at 375 px and desktop in Chromium and WebKit.
Keep the focused Button Storybook states and full browser regression matrix.

The initial full run also exposed test readiness races. Settings assertions
wait for the streamed `/settings` redirect to leave one layout before checking
its identity. The paused-recurrence test holds the guard response and checks
retained keyboard focus both while pending and after rejection. The live queue
fixture waits for both successful initial pulls before introducing failure;
it does not require mock demo tasks that its empty canonical projection may
already have removed. These handshakes preserve the original single-layout,
retained-focus, and recovery assertions described in the Settings and
recurrence research; they do not change product behavior.

The compact-property fixture also waits for the Due date popover to detach
before opening Labels. Its selected date is already saved while the closing
backdrop still absorbs input; checking the completed handoff preserves both
property assertions without sending a click through that backdrop.

CI also exposed a sound-gallery story polling for a status visible for only
25 ms. Its interaction fixture now verifies every played patch in order and
the stable completed state, with a longer synthetic interval for checking
pending and stop controls. Production recipes, timing, preferences, and the
gallery implementation are unchanged.

The child-task fixture applies the same completed-popover handoff before
planning a labelled child. The separately investigated Planner drag feedback
repair and its regression plan are recorded in
[the keyboard accessibility brief](./planner-keyboard-accessibility-ux.md#2026-10-11-drag-feedback-scheduling-correction).
