# Public AI access page UX impact

Status: Accepted implementation brief

Reviewed: 2026-09-01

## 2026-09-01 post-approval protected-validation status

Google approved Uredan's read-only Calendar data-access review on August 31, 2026. This
removes the obsolete reviewer-pending message but does not turn `/ai` into a
public setup funnel: the existing protected ChatGPT/Codex owner cohort, host
account control, and separate MCP consent, durable-lineage, provider-policy,
host-conformance, and marketplace gates remain. Optional built-in task
suggestions are now described as a separate reviewed in-app capability instead
of being grouped with blocked external-client transfer paths.

The user outcome remains truthful current status with no new planner,
navigation, Settings, or setup step. The standard path is still **open AI access
-> understand the protected audience -> read Privacy or contact Support**. The
accepted Uredan status-page pattern and the current official host/protocol
research below were revalidated because this is a factual copy correction, not
a new workflow. Reopening public setup, adding a client action, or restoring an
explicit handoff would require its own product and release decision.

At 375 px through desktop widths, the existing static layout, semantic links,
touch targets, keyboard order, skip-link focus, light/dark themes, 200% zoom,
and reduced-motion behavior remain unchanged. Loading, empty, disabled, error,
read-only, destructive, and offline states do not apply to this static page;
the page still carries no account or user data. Rollback may restore the prior
copy without changing any authorization. Whole-journey verification checks one
H1, the approval statement, protected cohort and no-public-setup boundary,
separate built-in-suggestion statement, absence of Settings/client actions and
secrets, sitemap dates, desktop/mobile rendering, keyboard focus, privacy and
Support consistency, the website test suite, and the exact-SHA live readback.

## 2026-08-29 Google verification pause

The public page is temporarily a status surface, not a setup funnel. Its
standard journey becomes **open AI access -> see unavailable state -> read
Privacy or contact Support**, with no Settings or vendor-documentation setup
action. It states that MCP, its Settings setup, and the separate assistant
handoffs are unavailable; existing authorizations cannot reach Uredan data;
ordinary planning, read-only Calendar inside Uredan, and provider-neutral copy
remain. At 375 px and desktop widths, the existing static cards and semantic
links preserve the same wrapping, touch, keyboard, reduced-motion, empty/error,
and no-overflow contract. The original accepted setup content below remains the
design for a future separately reviewed re-enable, not current production
availability.

## User outcome and frequency

A prospective or signed-in Uredan user can understand what Uredan's MCP access
lets an AI client do, see concrete planning outcomes, understand the permission
and account boundary, and continue to the existing authenticated AI access
section when ready.

This is an occasional discovery and setup journey. Success means a person can
answer three questions without learning MCP terminology first: what their AI
client can help with, how the connection begins, and how they remain in control.
The page may explain MCP after the outcome, but it must not present Uredan as an
AI assistant or imply that Uredan supplies the external AI client.

## Existing journey and regression surface

The public website currently offers a quiet homepage with How it works,
Features, Pricing, Compare, and FAQ navigation. At 1280 x 800 the primary links
remain in one desktop header row. At 375 x 812 the primary navigation is hidden,
the logo and Start free action remain visible, and the same product links are
available in the footer. A production-mode local baseline on 2026-07-31 loaded
with no console errors, no framework overlay, meaningful main content, and no
horizontal overflow at 375 px.

Authenticated MCP setup already belongs to Account -> Settings -> AI access.
That accepted section owns the canonical endpoint, OAuth and scope detail, copy
feedback, active connections, and revocation. The public page must not duplicate
those account controls or expose an endpoint when the rollout gate is unavailable.

The new discovery journey is:

1. Follow AI access from the public header, footer, search result, or direct URL.
2. Understand supported planning outcomes, the shared browser/MCP contract, and
   the permission model.
3. Open the existing authenticated Settings journey and copy the canonical
   endpoint from there.
4. Add that endpoint in a compatible AI client and complete browser OAuth.

The public discovery path adds one page and one optional navigation choice. The
daily planner and existing Start free journey gain zero steps. Adjacent
regression surfaces are desktop header fit, mobile header simplicity, footer
hierarchy, sitemap uniqueness, public metadata, authenticated Settings ownership,
and claims made while the runtime feature is unavailable.

## Current pattern evidence

Reviewed on 2026-07-31:

- [Codex MCP documentation](https://developers.openai.com/codex/mcp/) and the
  installed Codex CLI both support remote Streamable HTTP servers, a URL-first
  add flow, and a separate OAuth login. This supports describing one endpoint
  and an external-client setup flow without publishing a bearer token.
- [Claude custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
  begin in Customize -> Connectors, accept a remote MCP URL, and normally
  continue through OAuth. Claude also tells users to review permissions and
  tool actions. This supports outcome-first examples followed by explicit
  access and deletion explanations.
- The current [MCP authorization guidance](https://modelcontextprotocol.io/docs/tutorials/security/authorization)
  uses OAuth authorization code with PKCE and authenticated requests rather
  than copied long-lived credentials. This matches Uredan's accepted WorkOS and
  local-grant boundary.

Authenticated Codex and Claude account screens were not used, so plan-specific
availability, exact button labels, and client narrow-layout rendering remain
owned by the linked vendor documentation. The page uses current official setup
hierarchy and Uredan's interoperable contract, not vendor branding or copied UI.

## Options and rejected alternatives

1. Add an AI card or control to the planner. Rejected because discovery and
   setup are occasional and would add noise to the primary daily surface.
2. Add a new authenticated AI destination. Rejected because Settings already
   owns account integrations, permissions, and revocation.
3. Put the complete explanation only inside Settings. Rejected because a
   signed-out visitor cannot understand this primary product capability before
   creating an account.
4. Add vendor-specific landing pages or Connect buttons. Rejected because MCP
   is provider-neutral and authorization begins in the consuming client.
5. Publish the raw endpoint as the public page's primary action. Rejected
   because the authenticated Settings section is the canonical rollout-aware
   source and can fail closed when configuration is incomplete.
6. Add one public `/ai` explanation page and link it from the existing website
   product navigation. Chosen because it makes the capability discoverable
   without changing the planner or duplicating account controls.

## Recommended integration and before/after steps

Add `/ai` to the public website. Use outcome-first language, followed by:

- concrete examples for reviewing today, capturing into Braindump, organizing
  and moving work, and maintaining task details;
- a three-step connection explanation that begins in the external client,
  continues through Google sign-in and scoped OAuth, and returns to the client;
- a concise statement that browser and MCP adapters call the same application
  capabilities and respect the same ownership, timezone, ordering, rollover,
  entitlement, and deletion rules;
- plain-language permission groups for reading, changing, permanent deletion,
  and saved planner preferences;
- links to current Codex, Claude, and protocol documentation; and
- one primary action to the existing authenticated Settings page plus a
  secondary in-page action to the examples.

The desktop header adds AI access after Features. The footer adds the same
destination inside Product. Mobile keeps the existing compact header and gains
no menu, overlay, or persistent control; the footer and direct/search routes
remain available. The page uses the established website shell, semantic Stone
tokens, Figtree, Uredan identity, and static Lucide icons. It adds no vendor
logos, AI gradient, illustration, or new design token.

## State, responsive, accessibility, and data contract

- Desktop: content uses the existing 72 rem shell, readable measure, open
  section rhythm, and flat bordered groups. The expanded header must remain on
  one row at representative desktop widths.
- Mobile/touch: at 375 px every grid stacks, code and examples wrap, actions
  become full width where needed, touch targets remain at least 44 px, and the
  page has no horizontal overflow.
- Keyboard/focus: semantic links follow the visual reading order. The skip link
  still reaches `main#main-content`. External documentation identifies a new
  browsing context in its accessible label or nearby copy; no focus is moved.
- Reduced motion: the page adds no animation. Existing theme transitions remain
  subject to the website reduced-motion contract.
- Loading and error: not applicable to the static page. It performs no runtime
  fetch and preserves the existing website shell if external documentation is
  unavailable.
- Empty and disabled: not applicable to the explanatory content. The page does
  not render account connection state or a disabled fake control.
- Feature unavailable: the public page may explain the accepted capability but
  directs setup to the rollout-aware authenticated section. It does not claim a
  connection is active or expose a public token or endpoint.
- Read-only: explain that task data remains readable while task mutations may be
  rejected by the same server entitlement policy. Preference access and
  connection management follow their existing contract.
- Rollback: the public page and navigation links can be reverted independently.
  Runtime rollback remains `UREDAN_MCP_ENABLED=false`, which disables `/mcp` and
  the authenticated setup controls without relying on marketing content.
- Destructive: permanent task deletion is named separately and requires its own
  scope. The examples do not normalize deletion as an unattended planning step.
- Ownership and privacy: the page contains no user data and no owner, grant,
  provider, token, secret, or environment identifiers. MCP derives the user only
  after validated OAuth and an active local grant.

## Verification plan

- Unit-test the page's single H1, outcome examples, three-step setup, permission
  disclosure, external documentation links, authenticated Settings action, and
  absence of secret/token copy.
- Update sitemap coverage so `/ai` appears once with a canonical URL and stable
  product last-modified date.
- Build the public website and inspect `/` and `/ai` at 1280 x 800 and 375 x 812
  in light and dark preferences. Check meaningful content, console/page errors,
  framework overlays, header fit, text wrapping, and horizontal overflow.
- Exercise keyboard navigation from the skip link through both calls to action
  and confirm visible focus at 200% zoom.
- Re-run public website tests, lint, typecheck, architecture, MCP parity, and the
  website production build. Recheck the unchanged homepage Start free, Compare,
  footer, legal, and appearance journeys.
- Treat live enablement separately: verify the complete WorkOS production
  configuration and the protected rollout smoke suite before changing the
  production flag. A green page/build is not production MCP evidence.

## 2026-08-30 protected-validation status amendment

The August 29 unavailable page is superseded by a protected ChatGPT/Codex owner-
cohort validation. The public page remains static and gains no setup link,
endpoint, account state, host control, modal, or new navigation destination. It
now explains three distinct facts: the approved cohort can validate ChatGPT and
Codex with account-wide model improvement off; every other owner and host stays
closed; and Google approval, public setup, assistant handoffs, and marketplace
publication remain separate gates. The Google approval gate completed on August
31, 2026; the other gates remain separate and incomplete.

This changes page copy only. The existing desktop/mobile shell, 375 px stacking,
keyboard order, skip link, focus treatment, light/dark themes, reduced motion,
loading/empty/error non-applicability, and no-user-data contract remain
unchanged. Tests must assert the cohort, host-account control, all-eight-
permission disclosure, lack of a Settings/setup action, and absence of secrets.
Live endpoint, OAuth, release, and connection evidence remains outside the page
test and must be read back independently.
