# Browser chrome and PWA UX impact

Status: MVP foundation

Last updated: 2026-07-29

## User outcome and frequency

Every app and website visit should feel visually continuous with mobile browser
chrome while controls remain clear of cutouts and home indicators. A user may
install the authenticated planner once and then launch it like an app. Success
means the normal online journey is unchanged, the installed launch opens the
planner, and a device that has completed one online bootstrap can reopen and
edit its saved planner without a connection. Browser reminders remain an
explicit opt-in and use privacy-safe generic push copy.

## Existing journey and regression surface

The standard journey remains website → sign in → planner. Installation is
provided by the browser or operating system; Uredan adds no recurring prompt,
modal, navigation item, or confirmation. The online step-count delta is zero.

The adjacent regression surface is:

- website navigation, legal pages, sticky header, and footer at device edges;
- sign-in, planner, settings, dialogs, floating actions, and bottom navigation;
- Chromium and WebKit layouts from 375 px mobile through 1440 px desktop;
- auth redirects, entitlement read-only behavior, task mutation authority, and
  service-worker updates.

Task creation, editing, movement, focus restoration, billing, and account
deletion retain their existing interactions and server authority. Offline task
durability and synchronization follow
[ADR 0010](./adr/0010-offline-first-task-sync.md). Web Push adds only the
explicit notification setting, permission states, generic delivery, and
owner-scoped task opening described in ADR 0014.

## Current pattern evidence

Reviewed on 2026-07-28:

- The existing Uredan planner already used `viewport-fit=cover` and bottom
  safe-area spacing, so extending that contract to all app surfaces and the
  website is a narrow continuation rather than a new workflow.
- The
  [Next.js PWA guide](https://nextjs.org/docs/app/guides/progressive-web-apps)
  documents App Router manifests, service-worker registration, HTTPS
  installation, and no-store worker delivery.
- [Chrome installability guidance](https://developer.chrome.com/docs/lighthouse/pwa/installable-manifest)
  calls for a name, start URL, standalone-capable display mode, and 192 px and
  512 px icons.
- Apple’s
  [Safari edge-to-edge guidance](https://developer.apple.com/videos/play/wwdc2021/10029/)
  uses `viewport-fit=cover` with safe-area insets so backgrounds may extend
  while content remains reachable.

The built product was available locally with deterministic mock auth and
billing. It was inspected in Chromium at 375 px and exercised through the
repository’s Chromium/WebKit viewport suite; no external account was needed.

## Options and rejected alternatives

1. Theme metadata only was rejected because it would not protect controls in
   landscape or standalone safe areas and would not make the app installable.
2. Caching authenticated planner HTML or API responses was rejected because it
   would place stale, cross-account customer data in Cache Storage without
   durable replay or conflict handling. ADR 0010 instead uses a data-free shell
   plus a user-partitioned IndexedDB replica.
3. Making the marketing website a second installable product was rejected
   because it would create duplicate Uredan app identities and the wrong launch
   destination.
4. A standalone app manifest, generic recovery page, and data-free planner
   shell were chosen as the privacy-safe packaging layer. The planner shell
   opens only a previously validated local replica.
5. Push payloads containing task titles or notes were rejected. Generic
   reminder copy plus an owner-scoped destination keeps task content out of
   platform notification services.

## Recommended integration and before/after steps

Before: users open the website or planner in a browser; mobile browser chrome
uses incomplete page metadata and only the planner’s bottom controls account
for a safe area.

After: the same online steps render edge-to-edge with safe content insets. An
optional browser-owned install action launches `/planner` in standalone mode.
If that navigation cannot reach the network, the worker opens a cached,
data-free planner shell. The shell hydrates a known user's tasks and durable
outbox from IndexedDB; a device without a completed online bootstrap receives
an explicit recovery explanation.
When the user explicitly enables browser reminders, Settings requests
permission and registers that browser without changing the planner flow.

## State, responsive, accessibility, and data contract

- Desktop, mobile, portrait, landscape, browser, and standalone backgrounds
  fill the viewport; interactive content uses all four safe-area insets.
- Installation adds no Uredan-owned focus transition, keyboard command, touch
  target, animation, loading state, or destructive action.
- Generic offline recovery has a named heading, readable copy, one standard
  link, safe-area padding, and no motion.
- Planner navigations remain network-first, then fall back to the cached
  data-free planner shell. APIs, authenticated HTML, auth state, billing
  records, and customer content are never stored in service-worker caches.
- Task records and the semantic outbox live in owner-partitioned IndexedDB.
  An exact owner-and-login activation marker controls which completed
  bootstrap the offline shell may open; sign-out clears it atomically with the
  product partition and leaves a data-free cross-tab fence. Server responses
  remain authoritative, while offline mutations are marked as saved on this
  device until acknowledged.
- Notification settings distinguish unsupported, permission denied,
  notifications off, registering, enabled, and read-only states. Setting a
  reminder never triggers a permission prompt.
- Push payloads contain generic reminder copy and a privacy-minimal,
  owner-scoped task destination; they never contain task titles or notes.

## Verification plan

- Assert manifest metadata, icon routes and real PNG dimensions, Apple metadata,
  worker headers, worker activation, and offline navigation.
- Emulate top, side, and bottom safe areas in Chromium and assert the app
  header, mobile navigation, website shell, and footer.
- Re-run document-overflow coverage at 375, 768, 1280, and 1440 px in Chromium
  and WebKit.
- Verify prior-online gating, account isolation, local status, reconnect
  idempotency, sign-out warning, storage failure, and the mobile software
  keyboard for offline Quick Add.
- Build the app, website, and Storybook; run formatting, architecture, lint,
  type, unit, and relevant browser gates.
- Inspect built app and website screenshots and check for console errors or
  framework overlays.

## Manifest and packaging scope

The authenticated app at `apps/app` is the installable Uredan surface. The public
website at `apps/web` shares the edge-to-edge browser-chrome treatment but is
not presented as a separate installable product.

The app manifest defines:

- `/planner` as the launch URL and `/` as its navigation scope;
- standalone display with a deterministic light neutral splash background;
- fixed day-phase 192 px and 512 px general icons, matching 192 px and 512 px
  maskable icons, and a 180 px Apple touch icon;
- productivity categorization and English metadata.

The static manifest and checked-in icons do not derive color mode or phase from
the current user or build-machine clock. After runtime starts, the app applies
the validated saved appearance and resolves browser theme color to its current
neutral light or dark canvas. It also replaces the browser-tab favicon with the
selected theme's identity gradient. That runtime tab treatment does not alter
the deterministic manifest, install, Apple touch, splash, or social assets.

The manifest and icon set are intentionally suitable inputs for a later
Android Trusted Web Activity or native web-view wrapper. They are not an App
Store or Play Store package by themselves.

## Service-worker policy

The service worker is deliberately narrow:

- navigations remain network-first;
- the static `/offline` explanation, data-free `/offline/planner` shell, and
  their content-hashed Next.js assets are cached;
- those cached documents resolve live non-sensitive appearance mirror cookies
  at display time: both follow Light, Dark, or System, while the planner shell
  also restores its ambient theme and timezone-driven phase, so later changes
  do not freeze at the worker installation value;
- authenticated pages, API responses, task records, authentication state,
  billing records, and webhook data are never written to Cache Storage;
- task mutations are queued transactionally in the browser replica, not by
  request interception or Background Sync;
- push events display only generic reminder copy and use a bounded
  delivery-key dedupe store;
- notification clicks open the current owner-scoped task view, where the
  server and local replica resolve the task's latest state;
- the worker script itself is served with no-store headers so updates are
  checked promptly, and a successful planner navigation refreshes the cached
  shell for the current application build.

This avoids stale or cross-account response caches and preserves the server as
the authority. IndexedDB ownership, conflicts, replay, entitlements, deletion,
and sign-out recovery are defined in
[ADR 0010](./adr/0010-offline-first-task-sync.md) and
`docs/research/offline-sync-ux.md`.

## Future store packaging checklist

Before shipping a native package:

1. Choose the packaging approach independently for Android and iOS.
2. Configure verified app/domain association and production deep links.
3. Register wrapper-specific Google OAuth redirect and callback contracts.
4. Validate cookie/session behavior in the selected embedded or standalone
   browser context.
5. Produce store artwork, screenshots, privacy disclosures, signing keys, and
   release tracks from the checked-in brand masters.
6. Review Apple and Google billing rules for the packaged distribution model;
   the existing Stripe web entitlement flow must not be assumed compliant in a
   store binary.
7. Exercise sign-in, trial, purchase, restore, account deletion, offline,
   update, and notification behavior on physical devices.

Web Push reminder support is an accepted extension under ADRs 0014 and 0025.
The service worker handles only privacy-safe generic reminder payloads, keeps a
bounded delivery-key dedupe store, and opens an owner-scoped current-task view.
Production uses the scheduled delivery mode; Preview exposes an isolated
authorized manual smoke because Vercel does not invoke Preview Cron Jobs.
Physical background delivery still requires the checks in `docs/deployment.md`.
Background task sync, native share targets, and generated store projects remain
outside the MVP until explicitly scoped.
