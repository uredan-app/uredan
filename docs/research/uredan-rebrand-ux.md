# Uredan rebrand UX impact

Status: Accepted implementation brief

Reviewed: 2026-07-29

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

The existing desktop and 375 px browser fixtures were reviewed on 2026-07-29.
They show the old wordmark in the global website and planner headers. No
running production session was used because the complete affected identity
surface is already represented by code, stories, metadata tests, and checked-in
browser fixtures; authenticated production behavior is outside the identity
change.

## Options and rejected alternatives

1. Replace only visible copy.
   Rejected because metadata, accessible names, social assets, package names,
   and operational documentation would continue to present conflicting
   identities.
2. Redesign the circular mark and the product interface.
   Rejected because the mark contains no old wordmark, the existing time-of-day
   idea still fits a daily planner, and a simultaneous visual redesign would
   add unnecessary recognition and regression risk.
3. Replace the wordmark and product naming everywhere safe while preserving
   compatibility-bound historical identifiers.
   Selected because it produces one visible identity without editing immutable
   migration history, breaking release provenance, or renaming the GitHub
   repository and checkout that were explicitly left in place.

## Recommended integration and before/after steps

Keep the mark geometry, gradients, Figtree typography, Stone palette, layout,
and interaction model. Replace the lowercase `uredan` wordmark with lowercase
`uredan`, widen the lockup view box to preserve clear space, and rename safe
brand/package/configuration identifiers.

The standard-flow step delta is zero:

- before: website → app → sign in → planner;
- after: website → app → sign in → planner.

No recurring step, modal, destination, command, or focus transition is added.
The public website becomes canonical at `https://uredan.com`. Existing
database migration filenames, the stored migration ledger name, release-ledger
environment identity, GitHub repository, and local directory remain unchanged
where renaming would break history or the explicit product request. New code
must not surface those compatibility identifiers to users.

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
  data are unchanged. No migration or destructive data operation is required.
- Browser-local mock identity/cache keys may move to the new namespace only
  with legacy read or cleanup behavior so the change does not leave stale
  state or silently claim that server data moved.
- URL configuration remains server/environment authoritative. Preview and
  production database-isolation guards are not weakened by the domain change.

## Verification plan

- Search tracked source and rendered assets for remaining user-facing old-name
  references, allowing only documented historical compatibility identifiers
  and the explicitly retained repository/directory paths.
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

- On 2026-07-29 the two Vercel projects were renamed to `uredan-app` and
  `uredan-web`; both new `*.vercel.app` production aliases were connected.
- `NEXT_PUBLIC_APP_URL` and `NEXT_PUBLIC_WEB_URL` now point to
  `https://uredan-app.vercel.app` and `https://uredan.com` in both projects.
  `UREDAN_PREVIEW_DATABASE_ISOLATED=true` was added for Preview only; historical
  variables remain temporarily so already-built deployments and old Preview
  branches do not lose compatibility before the rebranded code is released.
- `uredan.com` is assigned to the website Production environment, but Vercel
  reports invalid DNS until the Cloudflare apex CNAME is changed to
  `1c47721b9474af7b.vercel-dns-017.com.` with proxying disabled. The available
  Cloudflare browser session was signed out, so that registrar-side mutation
  was not attempted.
- All 43 open issue titles/bodies that contained mutable old product identity
  were updated. The repository URL and historical `feat/uredan-mvp` branch
  references remain intentionally unchanged.
- The build and non-browser gates passed. The managed macOS host aborts both
  Playwright Chromium and WebKit before a page is created, so Storybook browser
  tests, end-to-end assertions, and regenerated screenshot baselines remain a
  release follow-up on a browser-capable host.
