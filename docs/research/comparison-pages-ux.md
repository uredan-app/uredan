# Public product visuals and comparison pages UX impact

Status: accepted

Last reviewed: 2026-08-10

## 2026-08-10 numbered public-step connector correction

### User outcome and frequency

Prospective users should be able to scan the landing page's three-step planning loop without the
connector looking interrupted or accidentally emphasized before steps two and three. This is a
passive visual aid in an occasional marketing journey. Success means the three desktop steps use
one quiet, continuous divider treatment, every number remains legible at the divider, and the
existing stacked mobile treatment remains coherent.

### Existing journey and regression surface

The standard journey remains landing page -> read How it works -> optionally continue to Features,
Pricing, or Start free. The section has no controls or focus transitions, so the standard-flow step
delta is zero. The adjacent regression surface is the How it works desktop and mobile layout,
light/dark website themes, 200% reflow, reduced motion, and the two other public numbered-list
patterns: the bordered three-step connection explanation on `/ai` and plain numbered comparison
rows.

### Current pattern evidence

The production screenshot supplied on August 10, 2026 and the deterministic local website at
1280 x 800 show that each landing step owns a quiet top border while the first two steps also paint
a darker four-rem segment immediately before the next number. Those darker fragments create the
appearance of a broken or partly selected connector. At 375 x 812, the fragments are suppressed
and the stacked one-rule-per-step treatment reads coherently. The local `/ai` sequence and
comparison group were also inspected: their number badges are contained inside complete bordered
cards or rows and do not overlay a changing-weight connector. The accepted public-product visual
research already covers this exact passive marketing surface and responsive matrix, so additional
external workflow research would not change this narrow correction.

### Options and rejected alternatives

1. Keep the darker fragments and adjust only their width. Rejected because any second line weight
   still implies progress or selection that the static explanation does not have.
2. Remove all numbers and dividers. Rejected because the ordered planning loop would become less
   scannable and the mobile treatment is already sound.
3. Replace the section with bordered cards matching `/ai`. Rejected because that adds unnecessary
   surface weight and changes the landing hierarchy to fix a one-rule defect.
4. Retain one quiet border per step, remove the darker fragments, and let each number's fill match
   the tinted section behind it. Chosen because it restores one consistent connector while keeping
   the existing content, order, spacing, and responsive structure.

### Recommended integration and before/after steps

On desktop, all three step borders use the same semantic border token and no step paints a second
connector segment. Each numbered circle stays centered on its step border and uses the surrounding
tinted section surface so the line stops cleanly at the badge edge. Mobile keeps its current
single-column sequence and spacing. The `/ai` card sequence and comparison row ordinals remain
unchanged because the audit found no overlapping or mixed-weight connector there. Reading,
navigating, and starting alpha access keep the same zero additional steps before and after.

### State, responsive, accessibility, and data contract

- Desktop, tablet, 200% reflow, and 375 px layouts retain their current grid/stack breakpoints,
  content order, and document width. Long copy continues to wrap inside the existing columns.
- The ordered-list semantics and visible numerals remain intact. The section adds no pointer,
  touch, keyboard, focus, or screen-reader behavior and no color-only meaning.
- Light and dark appearances use existing semantic section, border, and text tokens. Reduced motion
  is unaffected because the section has no animation.
- Loading, empty, error, disabled, read-only, rollback, destructive, permission, and entitlement
  states do not apply to this static public content.
- No owner data, task data, persistence, authentication, billing, browser route, application
  capability, or MCP contract changes.

### Verification plan

- At 1280 x 800, assert that all landing steps have one equal-width, equal-color top rule, no
  generated accent segment, and a numbered badge centered on and cleanly occluding that rule.
- At 375 x 812, assert the three steps remain stacked, ordered, contained, and free of document
  overflow.
- Recheck `/ai` numbered cards and a numbered comparison group so a broad future selector cannot
  reintroduce an overlapping connector or alter their established borders.
- Inspect light-mode screenshots of the affected section at desktop and mobile, then run website
  tests, focused Chromium/WebKit layout coverage, formatting, architecture, MCP, lint, typecheck,
  and the web build.

## 2026-08-09 landing visual and current-product refresh

### User outcome and frequency

Prospective users should see a truthful, recognizable picture of the current
Uredan app on the landing page and compare against the product that is shipped
now, not the narrower July 28 launch snapshot. This remains an occasional
marketing and evaluation journey. Success means the landing preview reflects
the current Planner hierarchy and each comparison explains Uredan's current
capabilities and remaining limits without implying calendar automation, team
work, or rollout-gated services are universally available.

The entry points, trial actions, and completion paths do not change. The
homepage-to-alpha path remains one activation, and comparison discovery retains
the accepted hub, type, and competitor routes.

### Existing journey and regression surface

The landing hero currently contains a static, decorative app mock. It places
Braindump after three fixed days, shows a retired `My week` toolbar and
persistent drag grips, and omits Weekly Backlog, Tasks navigation, the current
composer/card anatomy, Timeline, and the mobile planning strip and bottom
navigation. The comparison templates and several records still describe
Uredan as having no recurrence, task library, Timeline, import, attachments, or
bounded AI help; two calls to action still promise a three-day trial despite
the accepted unlimited alpha policy.

The adjacent regression surface is the landing hero's height and overflow,
desktop and mobile visual hierarchy, website themes, comparison source-date
honesty, static metadata and sitemap freshness, table keyboard scrolling,
existing calls to action, and the 25-route comparison catalog. The
authenticated product, its navigation, and every task mutation remain
unchanged.

### Current pattern evidence

The deterministic local website and mock app were opened on August 9, 2026 at
1280 x 800 and 375 x 812. The Monday mock fixture first presented the accepted
weekly-review summary, which was useful evidence of the current product but
limited a clean direct Planner capture. The `agent-browser` CLI was unavailable,
so current Planner structure was additionally revalidated against the latest
`planner-client.tsx`, shared task-card and panel components, capability
manifest, accepted ADRs, and repository Playwright journeys. The current
desktop pattern is a compact authenticated header, collapsible left
Braindump, Weekly Backlog, continuous day rail, and optional Timeline; mobile
uses a planning strip, one selected day, contextual Plan/Add actions, and
Braindump/Planner/Tasks bottom navigation.

The July 28 comparison research from Sunsama, Reclaim, and Akiflow still covers
the exact static decision-guide pattern. This refresh adds no route, comparison
builder, workflow, or competitor claim, so repeating external pattern research
would not change the integration choice. Competitor first-party sources were
not re-reviewed and retain their July 28 source-review date. Uredan product
facts receive a separate August 9 update date.

### Options and rejected alternatives

1. **Use a screenshot from the authenticated app.** Rejected because a fixed
   image would age quickly, make mobile reflow weak, and require duplicated
   light/dark assets.
2. **Embed or import authenticated product components.** Rejected because it
   would cross application boundaries, add client behavior to a decorative
   surface, and risk hidden focusable controls and private-data assumptions.
3. **Keep each comparison's generic Uredan copy independent.** Rejected because
   the July snapshot already drifted across 20 records and shared templates.
4. **Rebuild the existing static mock and add one shared current-Uredan
   profile.** Chosen. It preserves the route and conversion structure, adapts
   to desktop and mobile, stays data-free, and gives generic comparison copy
   one maintained source of truth.

### Recommended integration and before/after steps

Recompose the existing hero preview as a non-interactive representation of the
current shell. Desktop shows the compact header, left Braindump, Weekly
Backlog, Today and Tomorrow with raised title-first composers and representative
task metadata, plus a quiet Timeline affordance. Mobile shows the week strip,
one Today list, Plan/Add actions, and the three accepted bottom-navigation
items. Remove grip glyphs and avoid implying an external calendar or automatic
scheduler.

Add a shared current-Uredan product profile for generic comparison snapshots,
FAQs, current feature summaries, product-update metadata, and remaining
limits. Update only Uredan-facing competitor statements that became false,
including recurrence, Timeline, task-library depth, AI boundaries, and Todoist
import guidance. Preserve competitor descriptions, source links, source-review
dates, route taxonomy, and balanced fit-first verdicts.

- Homepage to alpha: one activation before and after.
- Homepage preview: zero interactions before and after.
- Comparison discovery and guide selection: unchanged step count.
- Comparison source verification: unchanged one external-link activation.

### State, responsive, accessibility, and data contract

- **Desktop, tablet, and mobile:** the mock uses the existing preview frame and
  reflows at the website breakpoints. Desktop preserves a left-to-right work
  hierarchy; mobile renders one day and fixed bottom navigation. No document
  horizontal overflow is allowed at 375, 768, 1280, or 1440 px.
- **Keyboard, touch, and focus:** the complete preview remains `aria-hidden`
  with no focusable descendants; it demonstrates controls but implements no
  pointer, keyboard, drag, or touch behavior. Comparison links, disclosures,
  and the focusable scrollable table keep their existing native behavior and
  focus order.
- **Reduced motion:** no essential motion is added. Existing website
  reduced-motion and theme behavior remains authoritative.
- **Loading and empty:** the preview and comparison catalog are static. Typed
  data and tests prevent an empty current-product profile or catalog.
- **Error:** unknown comparison slugs keep the standard 404. An unavailable
  external source never prevents reading local content.
- **Disabled and read-only:** not applicable because the changed surfaces are
  public and non-mutating. Rollout-gated AI, MCP, and background reminder
  delivery are described as optional or configuration-dependent; browser
  notifications retain the explicit Account opt-in and are not implied by
  merely saving a reminder.
- **Rollback and destructive behavior:** there is no persisted or destructive
  action. Rollback restores the previous static markup and content registry.
- **Ownership and authority:** no owner, session, task content, file, token, or
  billing data enters `apps/web`. Shipped code and accepted product contracts
  are authoritative for Uredan facts; dated first-party sources remain
  authoritative for competitor facts.

### Verification plan

- Unit-test the shared Uredan profile, product-update date, current capability
  phrases, stable remaining limits, source-review separation, and existing
  catalog invariants.
- Extend browser assertions across the hub, one type route, and representative
  daily-planner, task-manager, calendar, and workspace guides.
- Add focused visual coverage for the landing preview itself at 1280 x 800 and
  375 x 812 instead of relying only on the top-of-page website screenshot.
- Inspect landing, hub, type, and representative competitor pages at 375, 768,
  1280, and 1440 px in light and dark-compatible semantic tokens; verify no
  overflow, source dates, table access, calls to action, and axe results.
- Run the website unit, lint, typecheck, build, architecture, formatting, MCP,
  and relevant product browser gates.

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
