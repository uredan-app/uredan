# Comparison pages UX impact

Status: accepted

Last reviewed: 2026-07-28

## User outcome and frequency

The target user is a prospective solo planner evaluating Uredan against a tool
they already know or a broader planning approach. This is an occasional
pre-purchase journey, not part of daily task planning.

The outcome is successful when the visitor can identify the relevant planning
type, understand the meaningful workflow tradeoffs, verify claims at a
first-party source, and either try Uredan or leave with a clear reason that
another product fits better.

Entry points are organic search, direct links, the sitemap, the desktop
`Compare` navigation link, and the product footer. Completion is opening the
Uredan trial or an official competitor source. Visitors cancel by following a
breadcrumb, returning home, or using browser Back; all are ordinary links with
browser-native focus history.

## Existing journey and regression surface

Before this change, the website primary navigation linked to four homepage
sections: How it works, Features, Pricing, and FAQ. The standard conversion
journey was one activation from the homepage to `Start free`; the legal and
product footer offered secondary navigation. Under 900 px the primary
navigation was already hidden, leaving the logo, trial action, page content,
and footer.

The comparison catalog adds one optional desktop navigation focus stop and one
footer link. It does not add a modal, interstitial, account requirement,
recurring step, or redirect. Existing homepage-section links and trial actions
keep the same labels, destinations, and one-activation step count.

The new comparison journey is:

1. Open Compare from desktop navigation or the footer.
2. Choose a planning type or one of 20 competitor guides.
3. Verify the fit and source, then start Uredan or leave through an ordinary link.

The adjacent regression surface is website navigation density, footer layout,
homepage visual baselines, mobile overflow, keyboard order, sitemap accuracy,
metadata inheritance, unknown-route handling, and the authenticated app URL
used by comparison calls to action. The planner, authentication, trial,
billing, and task journeys are otherwise untouched.

## Current pattern evidence

Evidence was reviewed from public first-party pages on 2026-07-28. Authenticated
competitor products were not accessed, so the investigation is limited to
their public comparison information architecture and language.

- [Sunsama Compare](https://www.sunsama.com/compare) groups alternatives around
  workflow dimensions and explicitly explains when products complement rather
  than replace one another. This supports leading with planning model and fit,
  not a winner badge.
- [Reclaim Compare](https://reclaim.ai/compare) uses a comparison hub that
  routes to dedicated alternatives, while its
  [Motion comparison](https://reclaim.ai/compare/motion-alternative) combines a
  quick summary with a detailed feature table. This supports a searchable hub,
  a concise answer, and progressively deeper evidence.
- [Akiflow versus Sunsama](https://akiflow.com/blog/akiflow-vs-sunsama-comparison)
  separates product philosophy, feature comparison, ideal user, and verdict.
  This supports matching the choice to a user's working style before migration
  guidance.

Uredan rejects competitor patterns that use unsupported ratings, volatile pricing
as the main verdict, aggressive winner language, or exhaustive feature grids
without explaining the day-to-day workflow.

## Options and rejected alternatives

1. **Publish unlinked search pages only.** Rejected because it creates weak,
   disconnected destinations and gives visitors no understandable catalog.
2. **Publish one monolithic alternatives article.** Rejected because 20
   products and four planning models become difficult to scan, link, maintain,
   and match to distinct search intent.
3. **Add a new application or interactive comparison builder.** Rejected
   because it adds maintenance, loading, empty, and error states without
   improving the occasional decision journey.
4. **Use a static hub with group and competitor guides.** Chosen because it
   gives every visitor a concise route into the relevant workflow, keeps all
   content server-rendered, and reuses the public website's existing link and
   CTA patterns.

The explicit product decision for the new destination and desktop navigation
entry is recorded in ADR 0008.

## Recommended integration and before/after steps

Use a statically generated `/compare` hub, four type guides, and 20 competitor
guides backed by one typed registry. Keep one `Compare` link alongside existing
desktop navigation and one product-footer link. Do not add another homepage
banner, popover, modal, floating action, or authenticated-app destination.

- Existing homepage to trial: one activation before and after.
- Existing homepage section navigation: one activation before and after.
- New desktop comparison discovery: one activation to the hub.
- New product decision: one additional activation from the hub to a specific
  guide, followed by an optional trial or official-source activation.
- Compact homepage: no header step is added; the comparison footer link and
  direct/search entry remain available.

Guide hierarchy is quick answer, product snapshots, workflow table, who should
choose each product, switching considerations, FAQ, source disclosure, related
guides, and trial CTA. Breadcrumbs preserve context on detail pages.

## State, responsive, accessibility, and data contract

- **Desktop and mobile:** layouts reflow from multi-column sections to one
  column; actions become full-width where needed. Page-level horizontal
  overflow is prohibited.
- **Keyboard and focus:** all actions are native links or disclosures. Focus
  follows DOM order. Wide comparison tables use a labelled, focusable scroll
  region so keyboard users can reach horizontally clipped content.
- **Touch:** links and CTAs use the existing website control treatment. There
  is no drag or gesture-only action.
- **Reduced motion:** the pages introduce no essential animation and inherit
  the website's reduced-motion rules.
- **Loading:** not applicable because the catalog and guides are statically
  generated and contain no client fetches.
- **Empty:** prevented by typed-registry tests requiring populated groups and
  complete competitor records.
- **Error:** unknown slugs return the standard 404. External-source failure
  leaves the comparison readable and does not alter local state.
- **Disabled and read-only:** not applicable because comparison content has no
  user-specific controls or mutations.
- **Rollback and destructive behavior:** not applicable; the pages are
  read-only and persist no data.
- **Ownership and server authority:** no owner, session, task, billing, or
  private product data crosses into `apps/web`.

## Verification plan

- Unit-test the minimum competitor count, relationship taxonomy, unique slugs,
  group membership, required decision content, first-party HTTPS sources, and
  review dates.
- Unit-test complete canonical, Open Graph, Twitter, and safely serialized
  JSON-LD metadata.
- Assert that the sitemap contains the hub, every type guide, and every
  competitor guide exactly once.
- Exercise the hub and a representative competitor guide in Chromium and
  WebKit at desktop and 375 px mobile widths.
- Check headings, internal links, canonical metadata, table semantics, source
  links, valid JSON-LD, real 404 behavior, page overflow, and axe accessibility.
- Visually inspect the hub and representative mobile guide, including the
  focusable comparison table.
- Re-run the existing website layout, reduced-motion, safe-area, and screenshot
  coverage plus the repository formatting, architecture, lint, typecheck, test,
  and build gates.
