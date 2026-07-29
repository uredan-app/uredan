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

## MCP parity

The repository does not yet contain the accepted MCP transport or application
adapter, so this change cannot expose a live preference tool. It keeps the
feature provider-neutral at reusable boundaries: one typed appearance
contract, one owner-scoped profile operation, and a strict partial update
schema. The accepted MCP implementation must expose equivalent read and update
capabilities for color mode and visual theme without routing an agent through
the browser UI or weakening session-derived ownership.
