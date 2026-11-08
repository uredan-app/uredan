# Public surface validation UX impact

Reviewed: 2026-11-08. Related: issue #25 and
[public support research](./public-support-page-ux.md).

## User outcome and frequency

Someone evaluating Uredan can follow any public call to action, understand free
alpha access, reach support and legal information, and enter the authenticated
app on its canonical domain. This is an occasional evaluation or recovery
journey, with no added step in daily planning.

## Existing journey and regression surface

The existing website shell, home, AI, comparison, support, Terms and Privacy
pages already provide this journey. Home links into the app; sign-in returns
to the website's Terms and Privacy pages. The footer keeps help reachable at
375 px even when primary navigation is hidden. Existing quality, comparison,
accessibility and free-alpha e2e tests cover individual parts, but do not walk
every sitemap entry or verify the complete deployed link and metadata graph.

## Current pattern evidence

This is verification of the existing accepted public shell and support pattern,
not a new workflow. Revalidated the exact public-support research against the
current shell, legal routes and e2e helpers on 2026-11-08. Its public footer,
native links, copyable support email and zero recurring-step decision still
apply. No new external-product pattern would change this verification-only
choice. Brand tokens, logo assets and shared UI exports remain unchanged.

Live HTTPS requests confirmed that `uredan.com` serves the website,
`www.uredan.com` redirects to it, and `app.uredan.com` leads to the app.
Authenticated Vercel project-domain reads confirmed verified attachments and
no DNS conflicts or misconfiguration. See [the evidence and repeatable
checks](../public-surface-validation.md).

## Options and rejected alternatives

- Manual spot checks alone miss comparison routes, metadata drift and broken
  fragments. Retain visual inspection, supported by a complete route walk.
- A new launch page, modal or navigation item adds no user value. Rejected.
- Reuse the existing Playwright browsers and accessibility helpers, with an
  explicit public-origin config for read-only production checks. Selected;
  tests exercise the same public journey locally and on its real domains.

## Recommended integration and before/after steps

The user journey is unchanged: open website, follow an information or app link,
then use Back or ordinary navigation to return. Standard-flow step delta: zero.
The change adds executable verification and current operational evidence.

The final content audit also found Uredan-side comparison claims that denied
all external Calendar access and implied generally available MCP setup. Align
those existing text fields with read-only Google Calendar, explicitly linked
GitHub work when enabled for the account, optional guided planning and the
published protected ChatGPT/Codex cohort boundary. Authenticated allowlisted
production-flag reads on 2026-11-08 confirmed the Calendar and GitHub platform
flags enabled; sensitive MCP values could not be read, so the existing `/ai`
rollout statement remains the authority for that claim. This adds no control,
destination or flow step. Keep competitor clauses and their historical source
review date unchanged; refresh only Uredan's product-review date and the legal
sitemap dates that changed with #764.

The first keyboard audit also found a narrow defect in the existing skip-link
journey: Home, Compare and the legal shell scroll to `#main-content` but their
`main` elements cannot receive focus. AI already uses `tabIndex={-1}`. Apply
that same native target contract to the other mains. This preserves ordinary
Tab order and needs no script, extra control or step; a custom click/focus
handler would duplicate native anchor behavior. Enter on the skip link must
focus main so the next Tab continues in content rather than the header.

The local HTTP audit also found that generated icon/social-image routes call
the React-hook-based `Logo` through the image renderer, causing `useId` to fail.
Use the existing public brand favicon-data helper as an image source at the
same fixed day/sunset appearance and size. The helper owns the unchanged
master geometry, gradient and shadow; no app-local logo recreation or shared
component is introduced. Verify both actual PNG responses, not just JSX.

## State, responsive, accessibility, and data contract

- Verify desktop and 375 px touch layouts, light/dark modes, visible keyboard
  skip-link focus, semantic headings, native links and WCAG A/AA axe smoke.
- Loading uses existing static-document delivery; no new loading, empty,
  disabled, read-only or error UI is introduced. Missing routes must return
  404, including retired payment paths and unknown comparisons.
- No automatic focus movement is added; the explicit skip-link action now
  moves focus to its existing content target. No animation, account mutation,
  destructive action or rollback behavior is added. Reduced motion uses the
  existing CSS contract.
- Public checks never sign in, send support email, follow provider OAuth,
  submit forms or inspect account data. They only read public documents.
- Preserve CSP and HSTS, canonical metadata, sitemap/robots consistency,
  bounded document/image sizes and the explicit third-party inventory.

## Verification plan

Walk every canonical sitemap route and its internal links/fragments; check
canonical/social metadata and app-link origin, crawl directives, OG image,
security headers and retired-route responses. Exercise representative public
pages with keyboard, 375 px layout, dark mode and axe. Capture local visual
evidence and run the same read-only checks against production. Record lab
performance separately from field Core Web Vitals and never treat an absent
field sample as a passing field score.
