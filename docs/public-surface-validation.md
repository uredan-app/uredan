# Public surface validation

Issue: [#25](https://github.com/uredan-app/uredan/issues/25). Reviewed 2026-11-08.
The [UX brief](./research/public-surface-validation-ux.md) records the unchanged
journey and the keyboard skip-link repair.

## Domains and hosted configuration

Authenticated Vercel reads on 2026-11-08 confirmed:

| Surface          | Project      | Project-domain verification            | DNS configuration                    |
| ---------------- | ------------ | -------------------------------------- | ------------------------------------ |
| `uredan.com`     | `uredan-web` | Verified                               | `misconfigured: false`, no conflicts |
| `www.uredan.com` | `uredan-web` | Verified, 308 redirect to `uredan.com` | Live redirect verified               |
| `app.uredan.com` | `uredan-app` | Verified                               | `misconfigured: false`, no conflicts |

Cloudflare remains authoritative DNS. No domain attachment or DNS mutation was
needed. Successful HTTPS requests verified TLS, the website 200 response, the
`www` redirect and the app's entry redirect. HTTP-to-HTTPS redirects and a
`www` request for `/privacy` also returned 308 while preserving their paths.
This does not require transferring registration or nameservers to Vercel.

Repeat authenticated reads without printing secrets:

```sh
pnpm exec vercel api /v9/projects/uredan-web/domains --scope uredan
pnpm exec vercel api /v9/projects/uredan-app/domains --scope uredan
pnpm exec vercel api /v6/domains/uredan.com/config --scope uredan
pnpm exec vercel api /v6/domains/app.uredan.com/config --scope uredan
```

The website's public URL variables currently resolve to `https://uredan.com`
and `https://app.uredan.com`; its default Preview variables use those same
canonical public destinations. Isolated browser builds override both origins
with their local pair. The app's Production origin remains pinned by the
environment contract; Preview's runtime origin and Neon isolation continue to
be supplied by the existing preview build/release logic. A public URL-variable
inventory is not proof of a Google OAuth callback or trusted-origin dashboard
setting. Hosted Google configuration was accepted separately in
[#13](https://github.com/uredan-app/uredan/issues/13); retain its separate
production/nonproduction credentials and repeat its sign-in acceptance after
any provider or origin change.

The normal production controller had stopped on obsolete, manually configured
environment entries. On this review date, the release owner removed 15 unused
Neon/Postgres convenience aliases and retired `UREDAN_BILLING_MODE`, preserving
canonical `DATABASE_URL`, `DATABASE_URL_UNPOOLED` and `NEON_AUTH_BASE_URL`.
The existing hosted contract audit then reported zero violations for both
projects (app: 64 entries and 12 distinctness proofs; web: four entries).
Inaccessible sensitive values remain explicitly unverified by that audit;
zero violations does not mean every secret comparison was possible. No source
guard was relaxed and no migration was applied manually.

## Executable whole-surface checks

`apps/app/e2e/public-surface.spec.ts` walks every sitemap route, then checks
discovered same-site links and fragment targets. It checks canonical and Open
Graph URLs, descriptions, social images, security headers, robots/sitemap,
retired payment routes, app calls to action, and the app sign-in page's return
links to Terms and Privacy. Representative Home, AI, Compare, Support, Terms
and Privacy pages receive keyboard, 375 px layout, light/dark and WCAG A/AA
axe smoke checks in Chromium and WebKit.

The normal local e2e command includes this suite:

```sh
pnpm test:e2e public-surface.spec.ts --project chromium-desktop-1280 --project chromium-mobile-375 --project webkit-desktop-1280 --project webkit-mobile-375
```

The required Chromium smoke command also includes these public checks, so
route, image-generation and keyboard regressions fail the existing CI gate.

For public production checks, the separate config disables local servers and
uses an empty unauthenticated browser context. It does not sign in, create an
account, submit OAuth, send support mail, or mutate planner data:

```sh
UREDAN_PUBLIC_WEB_URL=https://uredan.com \
UREDAN_PUBLIC_APP_URL=https://app.uredan.com \
pnpm --filter @uredan/app exec playwright test \
  --config playwright.public.config.ts --workers=1 \
  --project chromium-desktop-1280 --project chromium-mobile-375 \
  --project webkit-desktop-1280 --project webkit-mobile-375
```

Use only the canonical production pair for the public-origin command. Preview
protection, preview canonical policy and isolated app sign-in belong to their
existing acceptance checks. Native `www` and HTTP-to-HTTPS redirects are
verified independently with `curl -I`; Playwright otherwise follows redirects.

## Budgets and analytics decision

| Measurement                        | Initial budget                 | Evidence type                          |
| ---------------------------------- | ------------------------------ | -------------------------------------- |
| Decoded HTML per canonical route   | <512 KiB                       | Executable HTTP/browser assertion      |
| Open Graph image                   | <1 MiB                         | Executable HTTP assertion              |
| Page title                         | 1–100 characters               | Executable rendered metadata assertion |
| Description                        | 1–320 characters               | Executable rendered metadata assertion |
| WCAG 2 A/AA and 2.1 A/AA axe smoke | Zero violations                | Rendered browser checks                |
| Document overflow at 375 px        | None                           | Rendered browser checks                |
| Field LCP / INP / CLS              | ≤2.5 s / ≤200 ms / ≤0.1 at p75 | Requires a sufficient field sample     |

Browser lab samples and structural budgets do not establish field Core Web
Vitals. The Vercel project metadata currently reports Speed Insights
`hasData: false`; there is no qualifying field result to claim from it.
No analytics or performance-collection SDK is added in this change. Existing
Vercel Analytics/Speed Insights project identifiers alone do not establish
that a browser SDK sends events. Client source currently contains no such
SDK. Adding collection remains gated on a concrete data inventory, retention
and consent decision; never enable it merely to obtain a launch score.

An initial Chromium lab observation of the deployed homepage on 2026-11-08
(fresh page contexts, no throttling, three seconds of observation after load)
recorded LCP 336 ms / CLS 0.00385 at 1280×800 and LCP 168 ms / CLS 0.00341 at
375×812. Only same-origin resources were observed in this pre-release sample.
This is a lab observation of the then-current production artifact, not a p75
field measurement or evidence of the subsequently added feedback toolbar. No
interaction sample was collected, so INP remains unmeasured. The
[Core Web Vitals definitions and field thresholds](https://web.dev/articles/vitals)
remain the acceptance reference.

After the normal protected release of `19895387` (run `42428503736`), a fresh
Chromium observation repeated the same lab setup with the UIER toolbar loaded:

| Viewport | LCP     | CLS     | FAQ click to next animation frame |
| -------- | ------- | ------- | --------------------------------- |
| 1280×800 | 1088 ms | 0.00377 | 34.5 ms                           |
| 375×812  | 172 ms  | 0.00340 | 36.4 ms                           |

Requests reached only `uredan.com` and `uier.io` in those page-load/FAQ samples,
with no failed requests or browser-console errors. No feedback submission was
made; this does not inventory the additional upload/frame paths used after
explicit feedback interaction. The frame timing is a lab interaction sample,
not INP. Both retired payment routes now returned 404, and icon/social PNGs
returned 200. The legal and skip-link fixes still require their later release.

The separately added UIER feedback toolbar is an actual third-party browser
request and belongs in the privacy inventory even though it is not a pageview
analytics SDK. Its processing and user guidance are covered by
[privacy operations](./privacy-operations.md), not excluded from review by the
absence of analytics. Browser inspection must include CSP-blocked requests and
the toolbar's real network activity after its deployment.

## Local verification of this change

With the legal metadata fix from #764 in the source tree, the complete suite
passed against an optimized production website build and an isolated mock-auth
app on separate local ports: **10 passed, six intentional viewport-duplicate
skips** across Chromium and WebKit at 1280×800 and 375×812. Every sitemap page
and internal fragment passed, as did all six representative pages in light
and dark modes, keyboard focus, axe, app-entry and legal-return links, actual
PNG responses and retired-route 404s. Safari's default link navigation uses
Option+Tab; the tests exercise that native setting rather than force focus.

Website unit tests (26 after #764), the production website build, root lint
and typecheck, and formatting/architecture/environment/MCP/recovery guards
passed. Generated `next-env.d.ts` and agent-file heading noise were restored
after local servers stopped. No schema, task or account record changed.

The final copy audit refreshed Terms/Privacy/Support sitemap dates to
2026-11-08 and corrected stale Uredan-side comparison claims denying Calendar
connections. Uredan's profile now distinguishes optional read-only Google
Calendar and selected linked GitHub work, optional guided planning, and
protected-cohort MCP access from public connection setup. Allowlisted hosted
flag reads confirmed Calendar and GitHub enabled; per-account access still
applies and sensitive MCP flag values were unavailable. Free alpha has no
time limit and no active pricing or payment destinations. Competitor claims
and their original review date remain unchanged; only Uredan's review date
advances. Focused website tests after this refresh: 27 passed.

## Acceptance limits

The first live audit correctly detected release drift: retired `/refunds`
still returned 200, Terms inherited the home Open Graph URL, and several
skip-link targets could not receive keyboard focus. The first two content
and release findings require their actual production release; the skip-link
repair in this change uses the existing AI-page `tabIndex={-1}` precedent.
Re-run the public command after the final protected release and record its
result before closing #25. A merged PR, a staged Vercel build and a production
readback are separate facts. Qualified legal review tracked in #24 and a
sufficient field Core Web Vitals sample remain separate launch evidence.
