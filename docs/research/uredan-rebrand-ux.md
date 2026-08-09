# Uredan rebrand UX impact

Status: Accepted implementation brief

Reviewed: 2026-07-31

## User outcome and frequency

Current and prospective users should encounter one product identity, `Uredan`,
across the public website, authenticated planner, installable app metadata,
social previews, legal copy, documentation, and support or comparison content.
The identity is visible on every visit, while the rebrand itself is a one-time
transition.

Success means no user-facing surface presents the former product name, the
public website resolves canonically at `https://uredan.com`, and existing
planner behavior, account access, task data, and subscription state are
unchanged.

## Existing journey and regression surface

The current public journey is:

1. Open the website.
2. Review the product, comparisons, pricing, FAQ, or legal information.
3. Follow an ordinary link to the authenticated application.
4. Sign in and use the planner.

The authenticated journey is:

1. Open or install the planner.
2. Sign in when necessary.
3. Plan, edit, move, complete, or review tasks.

The existing desktop website and planner screenshots, metadata tests, manifest
tests, Storybook logo stories, and browser tests confirm that the former name
appears in the global lockup, page copy, accessible names, application
metadata, comparison content, legal content, and visual-regression fixtures.
The circular time mark carries no letters and does not itself encode the old
name.

The regression surface includes:

- website-to-app links and canonical metadata;
- sign-in, planner, Settings, billing, offline, and account-deletion copy;
- PWA name, icons, service-worker cache behavior, and installed launch;
- logo lockup width at desktop and narrow viewports;
- social artwork, favicons, and browser snapshots;
- comparison-page titles, structured data, accessibility names, and sitemap;
- package imports, build filters, and environment configuration;
- protected release provenance and immutable database migration history.

## Current pattern evidence

This is an identity replacement, not a materially new workflow. Additional
competitor research would not change the interaction decision. The accepted
patterns remain applicable:

- `docs/design/brand-guidelines.md` defines the fixed circular day mark,
  time-phase gradients, Figtree wordmark, neutral surfaces, static asset
  phases, and reduced-motion behavior.
- `docs/design/product-ui-guidelines.md` defines the existing responsive,
  accessible website and planner journeys.
- ADR 0002 requires brand guidance and source assets to change before feature
  composition.
- ADR 0007 requires the standard journey and recovery behavior to remain no
  more interruptive after a material visible change.

The current desktop and 375 px browser fixtures were reviewed again on
2026-07-31. They show the Uredan wordmark on the public website and planner.
The canonical website and app were also checked read-only and returned Uredan
titles and content. The authenticated planner was not entered because the
available GitHub and browser sessions did not provide a private test identity.

## Options and rejected alternatives

1. Replace only visible copy.
   Rejected because metadata, accessible names, social assets, package names,
   and operational documentation would continue to present conflicting
   identities.
2. Redesign the circular mark and the product interface.
   Rejected because the mark contains no old wordmark, the existing time-of-day
   idea still fits a daily planner, and a simultaneous visual redesign would
   add unnecessary recognition and regression risk.
3. Rename mutable compatibility namespaces through explicit, fail-safe data
   migration and start a Uredan release ledger from the existing immutable
   provenance bootstrap.
   Selected because it finishes the operational identity change without
   orphaning offline work, losing browser preferences, weakening session
   fencing, or rewriting the checked-in migration chain.

## Recommended integration and before/after steps

Keep the mark geometry, gradients, Figtree typography, Stone palette, layout,
and interaction model. The former lowercase wordmark is replaced by lowercase
`uredan`; the widened lockup view box preserves clear space.

The standard-flow step delta is zero:

- before: website → app → sign in → planner;
- after: website → app → sign in → planner.

No recurring step, modal, destination, command, or focus transition is added.
The public website remains canonical at `https://uredan.com` and the repository
is `uredan-app/uredan`.

Mutable namespaces migrate as follows:

- preference cookies copy validated values to Uredan names and expire their
  former names;
- mock planner storage copies successfully parsed data to its Uredan key before
  removing the former key;
- the owner-partitioned IndexedDB replica quarantines the former active session,
  copies all task, outbox, conflict, and metadata records into the Uredan
  database in one destination transaction, verifies the copy, and only then
  requests deletion of the former database;
- replica metadata keys, BroadcastChannel names, Web Lock names, cache names,
  browser-history state, and sync-token domain separation use Uredan names;
- subscription reconciliation writes canonical Uredan Stripe metadata and
  removes former mutable metadata after deriving the owner and plan;
- the release controller, task, environment, and concurrency group use Uredan
  names. The first Uredan ledger record proves the complete merge chain from the
  existing immutable `PRODUCTION_RELEASE_BASE_SHA` before promotion.

The checked-in initial Drizzle migration filename and its journal tag are the
only namespace exception. They are immutable release history under ADR 0009;
renaming them would invalidate the base-branch immutability check and the
production migration ledger. They are not runtime or user-facing identifiers.

## State, responsive, accessibility, and data contract

- Desktop, mobile, touch, keyboard, focus, loading, empty, error, disabled,
  read-only, rollback, destructive, and reduced-motion behavior is unchanged.
- The wider wordmark must not overlap navigation or actions at 375 px, 768 px,
  1280 px, 1440 px, or 200% zoom.
- Accessible image names, link labels, document titles, PWA metadata, and
  social-image alternatives use `Uredan`.
- Existing circular mark minimum sizes, phase timing, and reduced-motion rules
  remain unchanged.
- Task, profile, subscription, entitlement, ownership, timezone, and billing
  semantics are unchanged. Namespace migration never changes task content,
  subscription entitlement, or owner identity.
- Browser-local migration is copy-before-delete. A failed copy leaves the
  source data recoverable and presents the existing unsafe-storage recovery
  state instead of claiming success.
- A tab holding a pre-migration sync token is asked to reload; the server does
  not accept the former cryptographic domain after cutover. The copied replica
  remains fenced until the current authenticated session activates it.
- Stripe webhooks remain server-authoritative. A narrow transitional reader is
  retained only until subscription reconciliation verifies that provider
  metadata is canonical; it never grants access from client state.
- The Uredan release ledger fails closed when its immutable bootstrap or merge
  chain cannot be proven. Historical deployment records are not edited.
- URL configuration remains server/environment authoritative. Preview and
  production database-isolation guards are not weakened by the domain change.

## Verification plan

- Search tracked source, filenames, rendered assets, and operational
  configuration for remaining former-name references. Allow only the immutable
  initial Drizzle migration and narrowly documented transitional migration
  readers that have removal tests and a follow-up condition.
- Verify preference-cookie copy and expiry, mock local-storage copy-before-
  delete, replica quarantine/copy/verification/deletion, and storage-failure
  recovery.
- Verify current-session activation after the sync-token scope change and prove
  stale tokens fail closed with the existing reload recovery.
- Verify reconciliation canonicalizes Stripe subscription metadata without
  changing entitlements, and webhook normalization remains safe during the
  transition.
- Verify an empty Uredan deployment ledger uses the trusted bootstrap, rejects
  malformed lineage, and writes only Uredan controller/task/environment data.
- Run formatting, architecture, lint, type, migration, unit, Storybook,
  application build, and browser gates.
- Rebuild logo/static assets and update browser screenshots intentionally.
- Inspect website and planner output at desktop and 375 px mobile widths,
  including accessible names and lockup spacing.
- Verify manifest, metadata, structured-data, sitemap, legal, comparison,
  sign-in, planner, Settings, billing, and offline assertions.
- Verify `uredan.com` is assigned to the public website project and report any
  registrar DNS records still required before it can route.
- Verify the affected Vercel public URL variables without exposing secrets.
- Update only open GitHub issue titles and bodies that contain the former
  product name, preserving repository URLs, issue numbers, labels, assignees,
  milestones, and state.

## Execution evidence and access limits

- On 2026-07-31 `https://uredan.com` returned the Uredan website and
  `https://uredan-app.vercel.app` returned the Uredan sign-in surface. The
  former Vercel aliases still served rebranded content and declared the Uredan
  website canonical; alias removal is an external rollout step after inbound
  compatibility is no longer required.
- At the initial rebrand release, `NEXT_PUBLIC_APP_URL` and
  `NEXT_PUBLIC_WEB_URL` pointed to
  `https://uredan-app.vercel.app` and `https://uredan.com` in both projects.
  `UREDAN_PREVIEW_DATABASE_ISOLATED=true` was added for Preview only; historical
  variables remain temporarily so already-built deployments and old Preview
  branches do not lose compatibility before the rebranded code is released.
- The local remote is `https://github.com/uredan-app/uredan.git`. Current private
  issue and pull-request content could not be revalidated because the local
  GitHub CLI credential is invalid and the connected GitHub app lacks access.
- The build and non-browser gates passed. The managed macOS host aborts both
  Playwright Chromium and WebKit before a page is created, so Storybook browser
  tests, end-to-end assertions, and regenerated screenshot baselines remain a
  release follow-up on a browser-capable host.

## Canonical app domain extension

Reviewed: 2026-07-31

### User outcome and frequency

Every public website link into the authenticated product should use the
recognizable first-party origin `https://app.uredan.com`. Users may follow
these links on every visit; success means the destination serves the existing
sign-in or planner journey without an extra step or redirect through a Vercel
hostname.

### Existing journey and regression surface

This is a narrow destination correction within the accepted
website → app → sign in → planner journey. It changes no control, copy, focus
transition, task capability, or authenticated route. The regression surface is
the website's shared `NEXT_PUBLIC_APP_URL`, application metadata and auth URL
configuration, the production release alias/smoke target, and rollback ledger
matching.

### Current pattern evidence

The existing website already resolves every header, pricing, comparison,
footer, and call-to-action app link through the shared environment-backed URL
helper. On 2026-07-31, production rendered those links with
`https://uredan-app.vercel.app`. Vercel showed `app.uredan.com` attached to the
`uredan-app` project with a correct CNAME and live TXT ownership record; the
project-domain verification was completed before implementation. This is the
same cross-origin navigation pattern accepted above, so additional competitor
research would not affect the decision.

### Options and rejected alternatives

1. Hard-code the custom domain in each link. Rejected because it duplicates
   configuration and would make Preview and local development inconsistent.
2. Keep the Vercel hostname as the public destination. Rejected because the
   verified first-party app domain is now available and is the intended
   canonical origin.
3. Update the shared public URL in both Vercel projects and make the protected
   release verify and promote `app.uredan.com`. Selected because one
   environment-authoritative value updates every existing link without adding
   UI or journey steps.

### Recommended integration and before/after steps

Keep the standard-flow step count unchanged:

- before: `uredan.com` → `uredan-app.vercel.app` → sign in → planner;
- after: `uredan.com` → `app.uredan.com` → sign in → planner.

The production release controller uses `app.uredan.com` as the app's canonical
alias and smoke-test origin. The Vercel project alias remains an implementation
alias, not a public link target.

### State, responsive, accessibility, and data contract

Desktop, 375 px mobile, keyboard, touch, focus, loading, empty, error,
disabled, read-only, rollback, destructive, and reduced-motion behavior are
unchanged because only an existing anchor destination changes. Existing link
labels and accessible names remain unchanged. Authentication, ownership,
entitlement, task data, cookies, and MCP capability contracts are unchanged;
the environment remains authoritative for the origin.

### Verification plan

- Verify the custom domain remains assigned and verified in Vercel and serves
  the production app over HTTPS.
- Verify both Vercel projects expose `NEXT_PUBLIC_APP_URL=https://app.uredan.com`
  without exposing unrelated environment values.
- Run the focused release-controller tests and relevant root quality gates.
- After promotion, inspect production website HTML to confirm all shared app
  links use `https://app.uredan.com`, then verify the app sign-in surface, auth
  guard, website, and service-worker release marker on their canonical domains.
- Confirm the protected release ledger records the custom app host and that the
  prior deployment remains a valid automatic rollback target.

## Google sign-in callback recovery

Reviewed: 2026-07-31

### User outcome and frequency

A user who chooses Google sign-in should return directly to the originally
requested authenticated route with an established Uredan session. Sign-in is
occasional but blocks every authenticated outcome when it fails. Success means
the one-time callback verifier is exchanged server-side, never remains in the
visible URL, and the existing planner journey resumes without another action.

### Existing journey and regression surface

The accepted journey remains `website or app -> sign in -> Google -> requested
app route`. Production currently reaches the requested route with Neon Auth's
one-time verifier, but the route guard checks for an existing session before
performing that exchange and redirects the callback into the sign-in
`returnTo` parameter. The adjacent regression surface is OAuth cookie scope and
attributes, preservation of non-auth query parameters, signed-out protection,
existing-session access, Settings callbacks, and the custom app origin.

### Current pattern evidence

This is a narrow repair of the existing Google-only authentication contract in
ADR 0003, not a new workflow. Neon Auth's current official server middleware
performs the same verifier-and-challenge exchange before route protection,
forwards the resulting cookies, removes only the verifier, and strips the
`Partitioned` attribute because it can prevent Safari from sending the
challenge during the top-level callback. Existing Uredan sign-in code and tests
already establish the intended entry, loading, error, and callback route, so
additional competitor research would not change the decision.

### Options and rejected alternatives

1. Redirect the callback to sign-in and retry there. Rejected because it loses
   the one-time exchange context, exposes the verifier in a nested URL, and
   adds a user step.
2. Move the callback to a new public route. Rejected because Neon already
   returns to the requested protected route and a new route would expand the
   auth surface without improving the journey.
3. Complete the exchange in the existing server middleware before session
   enforcement. Selected because it matches Neon's contract and preserves the
   accepted route, UI, and step count.

### Recommended integration and before/after steps

- Before: sign in -> Google -> callback at requested route -> sign-in loop.
- After: sign in -> Google -> callback exchange -> clean requested route.
- Standard-flow step delta: zero. No modal, destination, control, focus
  transition, or recurring step is added.

### State, responsive, accessibility, and data contract

- Desktop, 375 px mobile, keyboard, touch, focus, loading, disabled, read-only,
  destructive, rollback, and reduced-motion presentation are unchanged because
  the correction runs before rendering.
- A valid verifier plus challenge is exchanged only with the configured Neon
  Auth origin. Returned Neon cookies are scoped to the application root, have
  no upstream domain, use the existing first-party SameSite policy, and are not
  partitioned.
- Successful exchange removes only `neon_auth_session_verifier` and preserves
  the path and all other query parameters. Failed or incomplete exchange stays
  signed out and must not retain the verifier in a user-visible `returnTo` URL.
- Owner identity continues to come only from the validated server session.
  Task, entitlement, billing, offline-replica, and MCP contracts are unchanged.

### Verification plan

- Unit-test callback detection, challenge forwarding, upstream verifier
  exchange, cookie normalization, clean redirect, and the next authenticated
  middleware request.
- Test missing-challenge and rejected-exchange recovery without verifier
  leakage, plus the ordinary signed-out and already-signed-in route guards.
- Run auth package tests, formatting, architecture, MCP, lint, typecheck, root
  tests, and the app build.
- On the preview and promoted production deployment, verify Google completion
  through the custom app domain, cookie persistence, the clean planner URL, and
  an authenticated planner response. If no authorized browser identity is
  available, report that completion as unverified rather than inferring it from
  anonymous health checks.

## Browser favicon compatibility repair

Reviewed: 2026-08-07

The static day SVG accepted here remains the deterministic metadata fallback.
The 2026-08-09 theme-identity follow-up in
`docs/research/theme-preferences-ux.md` replaces only the running tab favicon
after validated appearance state is available.

### User outcome and frequency

Every browser tab for the authenticated application should show the static
Uredan day mark beside its document title. The identity is encountered on every
visit and while switching tabs; success means current Edge, Chromium, WebKit,
and other standards-compatible browsers receive an explicit favicon link and a
valid image response.

### Existing journey and regression surface

This is a narrow repair of the accepted app identity, not a new workflow. The
existing journey remains `open app -> sign in when needed -> planner`, with no
added step, control, focus transition, or persistent state. The regression
surface is limited to root metadata, the static brand asset, the Apple touch
icon, installable manifest metadata, and browser head output on signed-out and
authenticated routes.

On 2026-08-07 the production planner redirected signed-out access to the
existing sign-in page, whose HTML contained the manifest and Apple touch icon
but no `rel="icon"` link for either a default Chromium or Edge user agent. The
app's generated `/icon` endpoint still returned a valid PNG. The public website
did emit its generated icon link, isolating the failure to the authenticated
app's root metadata composition rather than image delivery or an Edge-only
rendering limitation.

### Current pattern evidence

The accepted brand guide already requires favicons to use the static `day`
mark, and the brand package already owns that optimized asset. Next.js 16.3's
checked-in dependency documentation confirms that a complete `metadata.icons`
group emits the browser icon and Apple touch links, including explicit type and
size attributes. The existing rebrand brief already identifies favicons and
browser metadata as part of the identity regression surface. Additional
competitor research would not affect this standards-based repair.

### Options and rejected alternatives

1. Keep relying on the generated icon route without changing metadata.
   Rejected because the production head proves that the current Apple-only
   `metadata.icons` declaration does not publish that route as a favicon.
2. Add an explicit link to the generated route.
   Rejected because it would keep a hand-recreated gradient in application
   code instead of using the canonical static brand asset.
3. Import the optimized brand favicon into the app's complete root icon
   metadata group beside the existing Apple touch icon.
   Selected because it removes duplicate logo rendering, produces a hashed
   cacheable asset link, and preserves the already-tested installable icon
   paths.

### Recommended integration and before/after steps

- Before: open app -> browser renders a generic fallback -> sign in or planner.
- After: open app -> browser renders the Uredan day mark -> sign in or planner.
- Standard-flow step delta: zero.

Replace the generated root icon route with an import of the canonical optimized
static SVG. Declare both the favicon and the existing Apple touch icon in root
metadata so the explicit icon group remains complete across browsers.

### State, responsive, accessibility, and data contract

The metadata is identical at desktop, 375 px mobile, touch, keyboard, high
zoom, and reduced motion. Loading, empty, error, disabled, read-only, rollback,
destructive, focus, entitlement, ownership, authentication, task, billing, and
MCP states do not apply because the favicon is static document metadata and has
no interactive or data-bearing behavior. A failed asset request leaves the
browser's ordinary generic fallback and does not affect app access.

### Verification plan

- Assert that the rendered app head includes one `rel="icon"` link with the
  static SVG's type and a successful image response.
- Preserve and re-run the existing Apple touch icon and installable manifest
  assertions.
- Build the app so Next.js validates and emits the imported metadata asset.
- Exercise the focused browser contract in Chromium and WebKit at the existing
  375 px reference viewport; Edge uses the same Chromium metadata behavior.
- After merge and release, verify the canonical app HTML and favicon response
  before treating production as fixed.

## Sky mark and install-icon refinement

Reviewed: 2026-08-07

### User outcome and frequency

Every Uredan identity surface should show the same calm circular sky mark,
without a synthetic upper-right glow or an unintended green cast. Installed
Android users should see deliberate breathing room around the complete mark
under every launcher mask. The mark appears on every website and app visit;
install icons appear at installation, launch, task switching, and home-screen
entry.

Success means the day phase reads as deep sky blue through light sky blue, a
small neutral shadow separates the mark from quiet surfaces without painting
outside the icon viewport, and the 180, 192, and 512 px install exports retain
the complete mark with consistent padding. Dawn, sunset, and night preserve
their accepted phase colors while sharing the revised shadow and no-glow
construction.

### Existing journey and regression surface

The standard journey remains `website -> app -> sign in -> planner`, with no
new step, control, focus transition, or state. The current shared React mark
and every gradient SVG paint a radial white highlight over the upper right.
The day gradient ends in pale amber, which blends with cyan into green. The
installed-icon manifest declares 192 and 512 px general icons but only a 512
px maskable icon, and its tests verify dimensions rather than visible safe-zone
padding.

The regression surface is the editable master, phase tokens, shared React
logo, optimized phase marks and lockup, favicon, social artwork, PWA manifest,
Apple touch icon, Android general and maskable icons, offline/notification icon
references, Storybook logo states, and production metadata delivery.

### Current pattern evidence

This is a refinement of the accepted circular time-of-day identity, not a new
workflow, so competitor workflow research would not change the integration.
The existing Uredan brand and rebrand guidance still establishes the fixed
circle, named static phases, neutral icon backgrounds, and package-owned
source of truth.

The current [W3C Web App Manifest specification](https://www.w3.org/TR/appmanifest/#icon-masks)
defines the guaranteed maskable safe zone as a centered circle with a radius
of 40% of the icon size and recommends checking the icon with everything
outside that zone masked. [Android's current adaptive-icon guidance](https://developer.android.com/develop/ui/compose/system/icon_design_adaptive)
keeps the logo inside a centered 66 x 66 safe zone on a 108 x 108 canvas. Both
were reviewed on 2026-08-07. Uredan's important circular mark and its shadow
will remain inside the stricter centered safe area, with the square background
allowed to extend under platform masks.

### Options and rejected alternatives

1. Change only the shared React component. Rejected because favicons, social
   art, install icons, and offline assets would continue showing the old mark.
2. Change only the static day assets. Rejected because the time-adaptive logo
   would regain the glow at dawn, sunset, and night, fragmenting the identity.
3. Update the canonical phase construction, every checked-in SVG, and
   deterministic install exports together. Selected because every consumer
   receives one geometry and the manifest can expose correctly sized general
   and maskable choices without runtime generation.

### Recommended integration and before/after steps

- Before: open or install Uredan -> see a glow-heavy cyan/green day mark, with
  inconsistent launcher padding -> continue the existing journey.
- After: open or install Uredan -> see a no-glow sky-blue mark with a bounded
  shadow and consistent launcher padding -> continue the existing journey.
- Standard-flow step delta: zero.

Remove the radial highlight layer from all colored phases. Change only the day
stops to deep, medium, and light sky blue. Apply one subtle neutral shadow to
colored marks with filter bounds equal to the existing SVG viewport; keep
monochrome reproduction one-color. Preserve the 64-unit circle geometry for
inline marks and use a more generously padded 96-unit square master for app
icons. Export 192 and 512 px general icons, 192 and 512 px maskable icons, and
the 180 px Apple touch icon from those checked-in masters.

### State, responsive, accessibility, and data contract

Desktop, 375 px mobile, touch, keyboard, focus, high zoom, loading, empty,
error, disabled, read-only, rollback, destructive, authentication,
entitlement, ownership, task, billing, and MCP behavior remain unchanged. The
artwork has no interactive state or data contract. Reduced motion is unchanged
because the shadow and gradients are static; phase crossfades retain the
existing reduced-motion behavior. Accessible names and wordmark text remain
unchanged. A missing static icon falls back to ordinary browser or launcher
behavior without blocking the application.

### Verification plan

- Add source-level logo tests for no radial highlight, the sky-only day stops,
  bounded shadow geometry, and unchanged phase timing.
- Generate every PNG from its checked-in SVG master and assert exact size,
  format, declared manifest purpose, consistent padding, and W3C maskable safe
  zone containment.
- Render the shared mark and lockup in Storybook plus the app at desktop and
  375 px; inspect day and non-day phases on light and dark surfaces.
- Preview general, circular, rounded-square, and squircle launcher masks to
  confirm the mark and shadow remain complete.
- Preserve favicon, Apple touch, manifest, offline, and notification references
  and run the relevant browser, package, build, architecture, and MCP gates.
- After merge and protected release, verify production manifest entries and
  hashes for every declared icon before treating Android delivery as fixed.
