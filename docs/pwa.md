# Browser chrome and PWA UX impact

Status: MVP foundation

Last updated: 2026-07-28

## User outcome and frequency

Every app and website visit should feel visually continuous with mobile browser
chrome while controls remain clear of cutouts and home indicators. A user may
install the authenticated planner once and then launch it like an app. Success
means the normal online journey is unchanged, the installed launch opens the
planner, and an unavailable network produces an honest, non-mutating recovery
state.

## Existing journey and regression surface

The standard journey remains website → sign in → planner. Installation is
provided by the browser or operating system; Nunc adds no recurring prompt,
modal, navigation item, or confirmation. The online step-count delta is zero.

The adjacent regression surface is:

- website navigation, legal pages, sticky header, and footer at device edges;
- sign-in, planner, settings, dialogs, floating actions, and bottom navigation;
- Chromium and WebKit layouts from 375 px mobile through 1440 px desktop;
- auth redirects, entitlement read-only behavior, task mutation authority, and
  service-worker updates.

Task creation, editing, movement, focus restoration, billing, and account
deletion retain their existing interactions and server authority.

## Current pattern evidence

Reviewed on 2026-07-28:

- The existing Nunc planner already used `viewport-fit=cover` and bottom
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
2. A broad offline shell or API/task cache was rejected because stale
   cross-account data, optimistic replay, entitlements, and conflict handling
   need a separate server-authoritative design.
3. Making the marketing website a second installable product was rejected
   because it would create duplicate Nunc app identities and the wrong launch
   destination.
4. A standalone app manifest plus a single static offline explanation was
   chosen as the smallest packaging-ready, privacy-safe integration.

## Recommended integration and before/after steps

Before: users open the website or planner in a browser; mobile browser chrome
uses incomplete page metadata and only the planner’s bottom controls account
for a safe area.

After: the same online steps render edge-to-edge with safe content insets. An
optional browser-owned install action launches `/planner` in standalone mode.
If that installed navigation cannot reach the network, the worker shows the
offline explanation and “Try again”; reconnecting restores the unchanged
online journey.

## State, responsive, accessibility, and data contract

- Desktop, mobile, portrait, landscape, browser, and standalone backgrounds
  fill the viewport; interactive content uses all four safe-area insets.
- Installation adds no Nunc-owned focus transition, keyboard command, touch
  target, animation, loading state, or destructive action.
- The offline page has a named heading, readable recovery copy, one standard
  link, safe-area padding, and no motion. Empty, disabled, read-only, rollback,
  and destructive states do not apply because no task data or mutation UI is
  exposed offline.
- Navigations remain network-first. Task pages, APIs, auth state, billing data,
  and customer content are never stored in service-worker caches.
- Server responses remain authoritative, and failed mutations are never queued
  or represented as saved.

## Verification plan

- Assert manifest metadata, icon routes and real PNG dimensions, Apple metadata,
  worker headers, worker activation, and offline navigation.
- Emulate top, side, and bottom safe areas in Chromium and assert the app
  header, mobile navigation, website shell, and footer.
- Re-run document-overflow coverage at 375, 768, 1280, and 1440 px in Chromium
  and WebKit.
- Build the app, website, and Storybook; run formatting, architecture, lint,
  type, unit, and relevant browser gates.
- Inspect built app and website screenshots and check for console errors or
  framework overlays.

## Manifest and packaging scope

The authenticated app at `apps/app` is the installable Nunc surface. The public
website at `apps/web` shares the edge-to-edge browser-chrome treatment but is
not presented as a separate installable product.

The app manifest defines:

- `/planner` as the launch URL and `/` as its navigation scope;
- standalone display on a white background;
- fixed day-phase 192 px, 512 px, maskable, and Apple touch icons;
- productivity categorization and English metadata.

The manifest and icon set are intentionally suitable inputs for a later
Android Trusted Web Activity or native web-view wrapper. They are not an App
Store or Play Store package by themselves.

## Service-worker policy

The service worker is deliberately small:

- navigations remain network-first;
- only the static `/offline` explanation is precached;
- task pages, React assets, API responses, authentication state, billing data,
  and webhook data are never written to service-worker storage;
- failed mutations are not queued in the background;
- the worker script itself is served with no-store headers so updates are
  checked promptly.

This avoids stale or cross-account planner data and preserves the server as the
authority. A future offline-task feature requires a separate accepted design
for encrypted local data, session changes, ownership, conflicts, replay,
entitlements, and deletion.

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

Push notifications, background task sync, native share targets, and generated
store projects remain outside the MVP until explicitly scoped.
