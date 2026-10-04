# MCP AI access UX impact

Status: Accepted implementation brief

Reviewed: 2026-10-03

## 2026-10-05 task capture order help correction

### User outcome, existing journey, and pattern evidence

A client can predict where an explicitly captured task appears from the tool
help. Source review found `tasks_create` still described append even though the
accepted August 7 [capture-order brief](exclusive-braindump-placement-ux.md#narrow-follow-up-terminal-placement-and-capture-order)
requires browser, MCP, repository, and offline creation to place the new task
first. The current repository and real PostgreSQL/browser/MCP lifecycle retain
that shared behavior. This exact accepted pattern is revalidated here; no new
workflow or competitor comparison is needed. Capture remains submit -> see the
new task at the top, with zero extra planning, connection, or confirmation steps.

### Options and integration

Correct the existing tool description and MCP reference to describe first
position, while retaining semantic move/reorder for a different destination
position. Reverting persistence to append would contradict the accepted capture
journey; silently reordering in the client would break authoritative parity.
This is a help correction with no mutation or schema change, and no duplicate
command or UI primitive. Existing brand, tokens, typography, logo, and shared
controls remain applicable.

### State, accessibility, and regression plan

No browser layout, keyboard, touch, focus, loading, empty, error, disabled,
read-only, reduced-motion, rollback, or destructive behavior changes. Existing
permission, entitlement, ownership, and rate-limit checks remain authoritative.
Extend the real PostgreSQL lifecycle to check first-position creation through
MCP and browser before semantic moves, and verify tool discovery describes that
order. Retain all eight operations, strict schemas, validated output, boundary
checks, root quality gates, and builds. Fresh provider OAuth and host acceptance
remain separate open release criteria.

## 2026-10-04 invalid tool arguments UX impact

### User outcome, journey, and evidence

An external client receives the accepted bounded `INVALID_INPUT` task-domain
result when a known tool has invalid arguments, instead of SDK exception text.
The real pinned handler and disposable PostgreSQL conformance test reproduced
SDK input validation before Uredan's handler, bypassing its audit and category
limit. Existing tool callbacks already validate canonical input and output;
accepted ADR 0012 requires that same boundary and stable errors. This is a narrow
correction of that exact contract, with zero extra connection or planning steps.

### Options and integration

Do not loosen the advertised schemas, patch SDK private methods, or classify
exception strings in HTTP responses. Register the generated tools as before,
then dispatch tools/call through the SDK's public request-handler API to those
same callbacks. Uredan records the audit start, consumes the category budget,
and validates arguments before application execution. Unknown tools and
unsupported experimental task requests remain bounded protocol failures.
No new workflow needs external competitor research; the pinned SDK source and
its documented public Server API provide current implementation evidence.

### State, accessibility, and data contract

Known-tool validation failures are retryable after correcting arguments and
never mutate tasks. Missing tokens, scope denial, read-only access, rate limits,
storage outages, rollback, destructive deletion consent, and valid structured
outputs retain their existing authority. No UI, focus, keyboard, touch, mobile,
loading, empty, disabled, or motion behavior changes. Existing brand, typeface,
logo, tokens, and primitives remain applicable. Canonical schema versions and
permissions remain unchanged, including strict rejection of owner IDs,
timezone overrides, and numeric sort keys. No raw SDK validation detail is
returned or logged by the dispatcher.

### Verification plan

Run the real `/mcp` protocol and database lane with invalid authority fields,
assert bounded errors and durable failed audit outcomes, and prove no task was
created. Exercise unknown tools and experimental task requests before any
mutation. Retain generated discovery/schema tests, scope/entitlement tests,
all eight task operations, atomic anchors, JSON responses, storage outage tests,
and root package-boundary checks. These local tests do not prove live WorkOS
OAuth or third-party host account controls.

## 2026-10-04 MCP disable and recovery UX impact

### User outcome and existing journey

An owner or external client sees the same availability decision for every
explicit `/mcp` method. This extends the accepted endpoint and Settings rollout
contract in ADR 0012; connecting, planning, and revoking access retain zero
additional steps. Current route inspection found that POST and Settings obeyed
the rollout gate while GET, DELETE, and OPTIONS always exposed the enabled
endpoint's method response. The public production discovery audit passes; it
cannot verify the protected kill switch without changing production.

### Evidence, options, and integration

The accepted endpoint-first research below remains applicable. Reuse the
existing availability resolver and content-free responses. Keeping unconditional
405 responses would leave a partial disable; changing the shared method-error
helper would also affect OAuth metadata routes. A dedicated `/mcp` method
boundary is the narrowest integration. No new product workflow or external
pattern comparison is needed. Brand, Figtree, Stone tokens, logo assets, and
shared primitives remain applicable; this change renders no UI.

### State, accessibility, and data contract

With the flag off, explicit GET, DELETE, and OPTIONS return no-store 404 and no
Allow header. Incomplete configuration returns no-store 503. Enabled methods
retain no-store 405 and Allow: POST. POST's authentication, permissions,
entitlement, origin checks, limits, auditing, and JSON transport are unchanged.
Settings loading, empty, read-only, error, copy, revocation confirmation,
rollback, keyboard, touch, focus, mobile, and reduced-motion behavior do not
change because no browser control or task mutation changes. Enabling again
restores the existing method response without a new owner action.

### Verification plan

Exercise enabled, disabled, and partially configured method handlers and assert
status, no-store, absent/present Allow, and no authentication or tool work.
Retain existing POST, Settings gating, metadata, and MCP configuration tests.
Run root architecture, environment, MCP, recovery, formatting, lint, typecheck,
tests, and product builds. Do not toggle the live production flag for this test.

## 2026-10-03 connection-page simplification UX impact

### User outcome and frequency

Occasional AI setup should lead directly to copying the endpoint, opening a
client guide, and recognizing an existing connection. The owner requested
removal of the entire validation-permissions section and redundant feature
explanations, plus client recognition icons.

### Existing journey and regression surface

The supplied production Settings screenshot and current `McpAccessSection`
show a permission grid, provider implementation details, validation notice,
deletion explanation, and alpha-access explanation between setup and clients.
Copy endpoint -> authorize in the external client -> return to manage clients
keeps the same actions and zero step-count delta. Clipboard fallback, setup
links, connection dates/scopes, loading, empty, refresh failure, unavailable
configuration, read-only state, disconnect confirmation, and focus restoration
are the adjacent regression surface.

### Current pattern evidence

Revalidated the accepted endpoint-first research below against the current
component, controller, and tests. This is a narrow presentation extension of
that exact journey; no new workflow needs external-product comparison. The
supplied live screenshot establishes the current hierarchy; local desktop and
375 px verification will cover the revised hierarchy with synthetic clients.
Authenticated provider authorization remains outside local mock verification.

Client marks come from the current official [OpenAI developer site](https://developers.openai.com/)
and [Claude site](https://claude.com/), reviewed October 3, 2026; use neutral,
decorative marks beside complete visible names under the existing brand rules.
The [OpenAI brand guidance](https://openai.com/brand/) keeps the mark subordinate
to Uredan. Display-name matching is recognition metadata, never a trust signal,
provider verification, or authorization allowlist.

### Options and rejected alternatives

- Retaining the grid or moving it into another setup step preserves unnecessary
  reading and was rejected by the owner's explicit product direction.
- Vendor-specific connect buttons or a new connection wizard would add actions
  to an existing client-initiated OAuth flow and are rejected.
- Keep one short endpoint instruction, client setup links, active client
  dates, granted permissions in an inline native disclosure, and existing
  disconnect controls. Add small ChatGPT,
  Codex, and Claude marks with a neutral generic-client fallback. Selected.

### Recommended integration and before/after steps

Remove the feature-description paragraph and the complete validation section,
including its protected-validation, permanent-delete, and alpha-access prose.
Keep a short read-only notice only when it describes the current planner state.
Keep disconnect consequences in the existing confirmation. Each connected row
starts with its name and dates; a keyboard-accessible **Permissions** disclosure
keeps exact granted scopes available without dominating the list. Reviewing
scopes adds one optional disclosure activation; setup adds zero steps. No navigation,
action, setup step, or authorization changes. This section supersedes earlier
requirements in this brief for preconnection validation explanations.

### State, responsive, accessibility, and data contract

At 375 px, endpoint/copy and client/disconnect rows still stack with 44 px
targets, wrapping names and permissions, and no overflow. Decorative icons are
hidden from assistive technology; visible client names and button names remain
the authority. Keyboard order, copy announcements, focus return, pointer/touch,
loading/empty/error/retry, disabled/unavailable, read-only, offline, rollback,
and destructive confirmation retain their existing semantics. Native disclosure
supports Enter/Space, retains focus, and keeps a 44 px touch target. No motion is
added. Existing Stone tokens, Figtree, logo assets, and shared Button/Dialog
primitives are confirmed; a client icon is used only in this production list
and needs no new shared export. Authorization, grants, rollout, and MCP
contracts are unchanged; a Claude mark does not enable that host.

### Verification plan

Update section coverage to assert absent validation prose, available endpoint
and guides, conditional read-only notice, client icons and unknown fallback,
permissions/dates, and existing failure states. Exercise copy and disconnect
confirmation/cancel/success/failure with synthetic grants on desktop and 375 px,
inspect light/dark screenshots and accessibility, then run repository gates and
the app build. Record any unavailable runtime/provider evidence in the PR.

### Local verification evidence

On October 3, Chromium checks of the real component with synthetic grants in
the local Settings shell passed at 1280 px and 375 px: no horizontal overflow,
all three client marks plus unknown fallback, collapsed permissions by default,
Enter/Space disclosure activation with retained focus, endpoint copy feedback,
disconnect Escape/cancel focus return, failure/retry, confirmed row removal,
and success focus at the section heading. Light/dark section and disconnect
dialog WCAG A/AA checks reported zero axe violations. Screenshots were visually
reviewed. The synthetic fixture was temporary and is not shipped.

The stock mock owner uses a non-UUID identity and cannot enter the existing MCP
owner gate; local connection-management checks therefore used synthetic
callbacks, not WorkOS revocation or a live OAuth grant. Production auth and
provider verification are outside this presentation change. Existing Next.js
development diagnostics on the unchanged Settings route were observed; the
production app build passed separately.

## User outcome and frequency

A signed-in Uredan user can understand and authorize an AI client to work with
their planner, copy the canonical MCP endpoint, review the exact access granted,
and revoke a connection later. This is an occasional setup and account-control
journey, not part of daily planning.

Success means a user can complete standards-based OAuth from their chosen
client without handling a token or secret, can tell which operations are
read-only or permanently destructive, and can disconnect a client without
affecting their Uredan session or other clients.

## Existing journey and regression surface

Desktop currently uses the account menu → Settings. Mobile uses the existing
Account item in bottom navigation. Settings is an authenticated, online-only
page containing Profile, Appearance, Subscription, and Delete account. It also
activates the current browser replica partition, so post-sign-in return to
Settings is already a safe account-bound destination.

The standard planner journey remains unchanged. The setup journey is:

1. Open the existing Account/Settings entry.
2. Find AI access, understand the endpoint, OAuth, scopes, and deletion rules.
3. Copy the endpoint and finish setup in the external client.
4. Return to the same Settings section to review or revoke the connection.

The delta to daily planning is zero steps. No planner control, navigation item,
wizard, or arrival modal is added.

Adjacent regression surfaces are Settings section order, mobile wrapping,
authenticated return paths, Google sign-in, offline replica activation,
read-only subscription state, account deletion, sign-out, clipboard failure,
feature-off and partial-configuration states, and focus return after a revoke
confirmation.

## Current pattern evidence

Reviewed from current official product and protocol documentation on
2026-07-29:

- [Claude custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
  start from the client, ask for a remote MCP URL, and then complete OAuth.
  This supports presenting one canonical endpoint in Uredan rather than adding a
  vendor-specific Connect button.
- [ChatGPT developer mode](https://help.openai.com/en/articles/12584461-developer-mode-apps-and-full-mcp-connectors-in-chatgpt-beta.svgz)
  and [ChatGPT apps](https://help.openai.com/en/articles/11487775-connectors-in)
  put connector creation and authorization in the consuming client. Uredan
  should explain the same server capabilities without branching its server or
  Settings layout by client.
- The [MCP authorization tutorial](https://modelcontextprotocol.io/docs/tutorials/security/authorization)
  uses protected-resource metadata, OAuth discovery, resource indicators, and
  PKCE rather than copied bearer credentials.
- The [MCP security guidance](https://modelcontextprotocol.io/docs/tutorials/security/security_best_practices)
  reinforces least privilege, exact audience validation, secure redirects, and
  explicit consent for sensitive tools.

Authenticated Claude and ChatGPT workspaces were not available, so their exact
current button labels, focus behavior, and narrow-layout rendering could not be
inspected. The decision uses their official setup hierarchy and the protocol's
security model, not copied branding or ornamental treatment.

## Options and rejected alternatives

1. A planner-header AI button was rejected because setup is occasional and
   would add noise to the highest-frequency surface.
2. A new AI top-level destination was rejected because existing Settings owns
   account integrations, access, and revocation.
3. Vendor-specific Connect buttons were rejected because OAuth starts in the
   external client and client branches would undermine provider neutrality.
4. Showing or generating a long-lived personal token was rejected because it
   creates copy/paste secret handling and weaker revocation.
5. Hiding scopes and permanent delete inside documentation was rejected because
   consent must be understandable before authorization.
6. An AI access section in existing Settings was chosen. Active connections
   remain inline; revocation uses one confirmation because it interrupts an
   external client immediately.

## Recommended integration and before/after steps

Add AI access after Subscription and before Delete account:

- a plain description that clients connect through the user's Uredan account;
- the canonical `/mcp` endpoint in a wrapping, selectable code surface;
- a labelled Copy endpoint button with polite success or inline failure
  feedback;
- grouped scope descriptions for task read, write, permanent delete, preference
  read, and preference write;
- explicit copy that expired trial or subscription data remains readable while
  task mutations are rejected;
- setup links for Codex, Claude, and a generic Streamable HTTP OAuth client;
- an active-connections list sourced from authorized WorkOS applications,
  showing only client label, Uredan scopes, and a last-used date when the client
  has made a local tool request;
- a Disconnect action with one confirmation and predictable focus return.

The user begins OAuth in the external client. If Uredan authentication is needed,
the guarded flow returns through the existing Google sign-in and back to
Settings before completing authorization. Cancellation returns control to the
external client without creating a local grant. Uredan never renders or copies
access tokens, client secrets, OAuth codes, provider identifiers, or an owner
ID.

## State, responsive, accessibility, and data contract

- Desktop: use the existing Settings content width and stacked section rhythm.
  Endpoint and actions may share a row only when the endpoint can still wrap.
- Mobile/touch: at 375 px, endpoint and actions stack with no horizontal page
  overflow; buttons keep at least a 44 px effective target.
- Keyboard: tab order follows heading, endpoint, copy action, documentation,
  connections, then disconnect actions. Copy retains focus. A disconnect dialog
  traps focus, closes with Escape, and returns focus to its invoking connection
  or the section heading if that row disappears.
- Reduced motion: no new ambient or looping motion. Feedback is immediate and
  uses the existing short state transition at most.
- Loading: the server-rendered endpoint and explanations preserve layout. The
  connection list uses a quiet labelled loading state only while refreshing.
- Empty: “No AI clients are connected” is sufficient; copying the endpoint is
  the next action.
- Error: clipboard failure selects the endpoint when practical and exposes an
  inline alert. Connection-load or revoke failure retains the last confirmed
  list, keeps focus, and offers retry.
- Disabled/unavailable: feature-off renders no AI access section and `/mcp`
  remains unavailable. Partial or unsafe server configuration fails closed and
  shows a generic unavailable message without environment detail.
- Read-only: the endpoint, OAuth setup, reads, preference access, and
  connection management remain available. Explain that task writes will be
  server-rejected; do not imply that the client can bypass entitlement.
- Offline: Settings and OAuth remain online-only. The cached planner continues
  its existing offline behavior and never queues grant changes.
- Rollback: copy has no data rollback. A failed provider revocation leaves the
  connection active and visible. The UI never optimistically claims that
  access ended; local grants are revoked only after provider revocation
  succeeds.
- Destructive: task deletion is a separately scoped permanent tool and is
  disclosed before authorization. Disconnecting a client revokes access but
  does not delete tasks or sign the user out.
- Ownership and authority: Neon session validation owns Settings and
  completion. WorkOS plus the local owner-scoped grant are jointly authoritative
  for MCP access. PostgreSQL remains authoritative for preferences and tasks.
- Account lifecycle: sign-out leaves grants intact. Account deletion revokes
  connected clients after billing cancellation and before deleting the identity;
  provider failure stops the destructive flow.

## Verification plan

- Unit-test safe endpoint rendering, feature gating, copy success/failure,
  connection-state parsing, revoke rollback, and secret exclusion.
- Test authenticated return handling, cancellation, unsafe redirect rejection,
  and replica activation across the Google sign-in continuation.
- Add keyboard, touch, 200% zoom, reduced-motion, and accessibility coverage at
  375 × 812 and representative desktop widths.
- Verify loading, empty, error, unavailable, read-only, and revoke-confirmation
  states without exposing configuration or identifiers.
- Re-run the unchanged planner, Settings Profile/Appearance/Subscription,
  sign-out, offline, and account-deletion journeys.
- Against an isolated non-production environment, follow the documented Codex,
  Claude, and generic-client setup and verify all clients discover the same
  tools, scopes, and domain semantics.

## Production OAuth completion payload correction

Reviewed: 2026-08-02

### User outcome and existing journey

An already signed-in user can complete the accepted external-client OAuth
journey instead of receiving the existing generic unavailable response after
WorkOS returns from the Uredan login URI. This remains an occasional setup
flow entered from the external client. The planner, Settings section, Google
sign-in continuation, consent screen, cancellation path, and connection
management remain unchanged, so the standard-flow step delta is zero.

Production runtime evidence showed that the validated Neon session completed
successfully and the subsequent WorkOS Standalone Connect completion request
returned HTTP 400. The current
[WorkOS Standalone Connect guide](https://workos.com/docs/authkit/connect/standalone)
documents `id` and `email` as the required user identity and accepts optional
`first_name`, `last_name`, and metadata fields; it does not document a `name`
field.

### Options and decision

1. Keep sending the undocumented `name` property was rejected because the
   provider rejects the completion request and the fail-closed UI cannot
   recover.
2. Split the existing display name into guessed first and last names was
   rejected because name structure is not required for authorization and the
   heuristic could misrepresent users.
3. Omit the optional display name and continue sending only the server-validated
   owner ID and email. This is the least disruptive option and preserves the
   owner claim, OAuth scopes, consent, and local-grant contract.

### State, accessibility, and data contract

There is no rendered layout or interaction change, so desktop, 375 px mobile,
keyboard, touch, focus, reduced motion, loading, empty, read-only, and
destructive behavior remain as accepted above. Provider failure still returns
the same generic unavailable response without exposing raw payloads or errors.
The validated Neon session remains authoritative; client input still cannot
provide an owner ID, email, or profile field. Rollback is the existing feature
flag, and the correction adds no stored data or migration.

### Verification plan

- Assert the WorkOS completion request contains only the validated owner ID,
  email, external authentication ID, and existing owner consent option.
- Re-run the WorkOS adapter and `/auth/mcp` route tests, architecture, MCP
  registry, lint, typecheck, formatting, and the app build.
- After the protected production release, complete a real PKCE authorization
  with read-only scopes and invoke authenticated task and preference reads.
- Reconfirm unauthenticated `/mcp` remains fail-closed and that no token,
  authorization code, raw provider body, or user content appears in logs.

## Production dynamic consent compatibility correction

Reviewed: 2026-08-13

### User outcome and existing journey

An authenticated Uredan owner can finish the existing external-client OAuth
journey when the WorkOS authorization session does not support dynamic user
consent options. The entry point, Google sign-in continuation, WorkOS scope
consent, cancellation, external-client return, Settings connection management,
and planner journey remain unchanged. The standard-flow step delta is zero.

Two production retries on the protected 2026-08-13 deployment reached the
server-validated Uredan session and failed at the WorkOS Standalone Connect
completion endpoint with HTTP 400 and the allowlisted
`user_consent_options_not_supported` code. The current
[WorkOS Standalone Connect guide](https://workos.com/docs/authkit/connect/standalone)
documents `user_consent_options` as optional resource or context choices and
separately states that AuthKit owns the ordinary OAuth scope-consent screen.
Uredan is single-user and offers only the already-authenticated account, so the
additional one-choice selector does not represent a user decision.

### Options and decision

1. Keep the dynamic one-choice account option. Rejected because the observed
   production authorization sessions reject it and it adds no meaningful
   choice.
2. Remove the option and trust the token `sub` without checking the active
   provider grant. Rejected because Standalone Connect signs the supplied
   Uredan owner ID into `sub`, but the current client, resource, scopes, and
   revocation still require provider-authoritative verification.
3. Depend on a dashboard-only JWT template for the owner claim. Rejected as the
   only path because it would make owner isolation depend on mutable external
   configuration that is not represented by the protected repository release.
4. Omit the optional dynamic option, validate the signed subject as the owner ID
   supplied during completion, resolve the WorkOS user by that external ID, and
   require its exact current authorized-application grant. Retain a matching
   namespaced owner claim when present. Selected because it removes only the
   incompatible presentation input while keeping owner and grant resolution
   server-authoritative and fail closed.

### State, accessibility, and data contract

There is no Uredan-rendered layout or interaction change. Desktop, 375 px
mobile, keyboard, touch, focus, reduced motion, loading, empty, disabled,
read-only, rollback, and destructive behavior remain as accepted above. WorkOS
continues to own requested-scope consent; Uredan does not silently broaden a
grant. Provider completion, user-resolution, JWT, exact provider authorization,
scope, and local-grant failures retain the same generic unavailable response and
disclose no identity or provider body.

The validated Neon session still supplies the owner UUID and email to
completion. Standalone Connect signs that supplied user ID into `sub`, and
WorkOS exposes the matching user by external ID. On MCP requests, the signed
subject must be a UUID, the resolved WorkOS user must retain that external ID,
and the signed client ID must match one exact active provider authorization.
The existing owner-scoped local grant remains required. No client input supplies
an owner, no stored Uredan data changes, and rollback remains the production MCP
feature flag.

### Verification plan

- Assert completion sends only the external authorization ID and validated
  owner identity, without `user_consent_options`.
- Assert a token without the custom owner claim validates its signed Standalone
  subject as the expected owner, resolves the WorkOS user by external ID, and
  checks the exact grant before local-grant authorization.
- Reject missing, malformed, or non-UUID signed subjects and mismatched
  namespaced claims; require the provider lookup and exact active grant in all
  cases.
- Re-run the WorkOS adapter, bearer verification, completion route, MCP parity,
  architecture, formatting, lint, typecheck, tests, and production builds.
- After protected production promotion, retry real authorization, confirm the
  callback no longer emits `user_consent_options_not_supported`, and complete
  an authenticated tool read before declaring the OAuth journey complete.

## Production bearer scope and refresh correction

Reviewed: 2026-08-14

### User outcome and frequency

An authenticated owner can connect Uredan to Codex once, use the granted MCP
capabilities immediately, and keep using them across normal access-token
refreshes. This is an occasional setup and recovery journey. Success means the
first authenticated MCP request succeeds after consent and an expired access
token refreshes without asking the owner to reconnect while the provider grant
remains active.

### Existing journey and regression surface

The existing journey remains external client -> Uredan OAuth -> existing Uredan
session or Google sign-in -> WorkOS consent -> external client. The standard
flow step delta is zero. Cancellation still returns control to the external
client, Settings still lists and revokes active connections, and the Planner is
unchanged. The regression surface is OAuth discovery, requested scopes, token
verification, owner resolution, exact resource and client binding, local grant
persistence, revocation, refresh, and unauthenticated failure behavior.

On 2026-08-14, production discovery returned the canonical Uredan resource and
WorkOS authorization server successfully. Uredan completed `/auth/mcp` with a
302 at 17:55:26 UTC, but every following `/mcp` request during the reported
Codex reconnect failure returned 401. The current
[WorkOS Connect token reference](https://workos.com/docs/reference/workos-connect/token/client-credentials-grant)
does not guarantee a `scope` claim on its documented access token, while the
[authorized-applications API](https://workos.com/docs/reference/authkit/user)
returns the active grant's `granted_scopes`, exact `oauth_resource`, and OAuth
client identity. The current
[Codex MCP guidance](https://developers.openai.com/codex/mcp) states that Codex
prefers protected-resource `scopes_supported`; WorkOS issues a refresh token
only when authorization requests include `offline_access`.

### Options and rejected alternatives

1. Keep requiring custom scopes only from the JWT. Rejected because WorkOS does
   not document that claim for Connect access tokens and production rejects the
   resulting bearer before a tool can run.
2. Treat an active token as permission for every Uredan tool. Rejected because
   it would erase least-privilege consent and the capability registry's scope
   boundary.
3. Infer permissions from the OAuth client registration. Rejected because
   configured application scopes are not the same as the owner's active grant.
4. Resolve the matching active WorkOS authorized application by the signed
   subject and client ID plus the exact resource, and use only its allowlisted
   `granted_scopes` when the token omits Uredan capability scopes. Also advertise
   `offline_access` for client token persistence while continuing to exclude it
   from application capabilities. Selected because it uses provider-authoritative
   consent without broadening a token, preserves revocation, and enables the
   refresh flow Codex already supports.

### Recommended integration and before/after steps

Before: complete the existing OAuth steps, return to Codex, receive an immediate
401 when the WorkOS access token omits a custom scope claim, then see Reconnect;
later token expiry also has no guaranteed refresh token. After: complete the
same OAuth steps, verify signature, issuer, audience, expiry, subject, session,
and signed client identity, resolve the exact active provider grant, persist the
same owner-scoped local grant, and continue. Codex requests `offline_access` with
the resource scopes and can refresh normally. No Uredan UI or external consent
step is added.

### State, responsive, accessibility, and data contract

There is no Uredan-rendered layout change, so desktop, 375 px mobile, keyboard,
touch, focus, reduced motion, loading, empty, disabled, read-only, rollback, and
destructive presentation behavior remains unchanged. The external client owns
its existing loading and reconnect presentation. Provider or network failure
remains a generic 401/503 without exposing credentials or identity.

JWT verification and exact client/resource provider authorization remain
mandatory. The lookup must match one WorkOS user, the signed OAuth client ID,
and the exact Uredan resource. Only known Uredan capability scopes enter the
application principal; `openid`, `profile`, `email`, and `offline_access` never
become tool permissions. The validated WorkOS external owner ID and the active
local grant remain required. Revocation stays server-authoritative, and rollback
remains `UREDAN_MCP_ENABLED=false`.

### Verification plan

- Assert protected-resource metadata includes `offline_access` alongside every
  Uredan capability scope, while capability parsing still ignores it.
- Accept a verified active WorkOS token without a custom scope claim only when
  its signed owner subject resolves one WorkOS external user and exactly one
  provider grant matches the signed client and resource with an allowlisted
  Uredan scope.
- Reject missing, mismatched, duplicated, revoked, wrong-resource, unknown-only,
  and provider-unavailable grants; retain the narrower intersection when the
  token and provider authorization both assert Uredan scopes.
- Re-run metadata, WorkOS adapter, bearer verification, MCP route and protocol,
  Settings revocation, parity, architecture, formatting, lint, typecheck, tests,
  and production builds.
- After protected production promotion, reconnect from Codex, invoke a read-only
  tool, confirm a non-revoked Settings connection, and verify privacy-safe logs.
  Do not claim refresh success until a controlled expired-token refresh or an
  equivalent provider/client test succeeds.

## Production reconnect failure diagnostics and recovery

Reviewed: 2026-08-16

### User outcome and frequency

An owner with an active Uredan connection can keep using MCP in Codex without a
repeating Reconnect message. This remains the same occasional setup and recovery
journey accepted above. Success means a fresh or refreshed provider token reaches
the existing MCP tools, while an actually invalid or revoked token receives the
standard protected-resource challenge and no Uredan data is exposed.

### Existing journey and regression surface

The existing journey and every visible step remain unchanged: Codex discovers
Uredan, the owner completes the existing WorkOS authorization, and Codex calls
`POST /mcp`. The standard-flow step delta is zero. Production evidence at
13:19:47 Europe/Zagreb on 2026-08-16 showed repeated discovery followed by
authenticated MCP requests. Codex persisted and rotated five-minute access
tokens, but Uredan returned 401 for a newly refreshed credential whose issuer,
resource audience, client, subject, and session were structurally present.

The regression surface is limited to JWT verification, exact client/resource
authorization, owner resolution, the owner-scoped local grant, the 401 discovery
challenge, revocation, and content-free operational logging. Planner, Settings
layout, consent, connection revocation, and task capabilities do not change.

The current [Codex MCP guidance](https://developers.openai.com/codex/mcp)
continues to support OAuth for Streamable HTTP servers and shared local MCP
credentials. The current [WorkOS MCP guidance](https://workos.com/docs/authkit/mcp)
requires a 401 challenge with `resource_metadata` and verifies MCP access tokens
as signed JWTs using exact issuer and audience. Its authorized-applications API
provides the exact current client, resource, and granted scopes. This is an exact
correction to the accepted MCP recovery pattern, so new external workflow
research would not change the integration.

### Options and rejected alternatives

1. Ask the owner to reconnect repeatedly. Rejected because live evidence shows
   Codex already refreshes and persists the credential before Uredan rejects it.
2. Accept every active WorkOS token or infer all configured client scopes.
   Rejected because either choice bypasses explicit least-privilege consent.
3. Log raw tokens, claims, provider bodies, client IDs, owner IDs, or exception
   messages. Rejected because those values are unnecessary and violate the
   existing content-free telemetry boundary.
4. Preserve every verification and grant requirement, add bounded stage and
   provider-operation reasons to the existing generic failure, and use that
   production evidence to correct only the failing authorization branch.
   Selected for diagnosis because it keeps the public response private and fail
   closed.
5. After live telemetry identifies the branch, verify WorkOS tokens according
   to the current MCP guidance, bind the signed `client_id` to exactly one active
   authorized application for the signed subject and exact resource, and remove
   the separate application-credential introspection gate. Selected for the fix
   because a dynamically registered public Codex client does not share its
   credential with Uredan, while JWT plus current exact authorization retains
   expiry, client, consent, scopes, owner, revocation, and local-grant checks.
6. Treat the signed subject as a WorkOS-internal user ID. Rejected after protected
   release 31947559178 because every fresh Codex request failed the User
   Management lookup with privacy-safe `get-user` 404 telemetry. Standalone
   completion receives Uredan's validated owner UUID as `user.id`; the resource
   server must validate that signed owner subject and resolve the WorkOS user by
   its external ID before checking the exact grant.
7. Require WorkOS to provide Uredan capability scopes for the current Codex CIMD
   client. Rejected after protected release 31948316122 because exact-resource
   authorization succeeded but every request failed with
   `provider_scope_missing`. Production WorkOS authorization-server metadata
   exposes only `openid`, `profile`, `email`, and `offline_access`; the current
   immutable Codex CIMD document declares no scopes, and the production Connect
   configuration supports registration-mechanism toggles but no custom CIMD
   scope policy.
8. Treat one exact current owner/client/resource authorization containing only
   WorkOS standard identity scopes and `openid` as the coarse resource grant,
   then map it to the fixed allowlisted Uredan adapter scopes. Selected because
   the signed JWT, exact resource audience, external owner mapping, signed CIMD
   client, current provider authorization, provider revocation, and local grant
   remain mandatory. Explicit Uredan provider scopes stay narrower and
   authoritative if WorkOS later supplies them; missing, unknown, mixed,
   duplicated, wrong-resource, or revoked grants still fail closed.
9. Keep a type-changing Zod transform in the shared IANA-timezone schema.
   Rejected after the authorization fix reached production: authenticated
   `POST /mcp` requests succeeded, but Codex rejected `tools/list` because eight
   task, preference, and calendar definitions could not be represented as JSON
   Schema. Use a schema-preserving overwrite for same-type timezone
   canonicalization and convert every production-registered tool definition in
   tests. This changes no accepted input, canonical output, capability, scope,
   or visible step.

### Recommended integration and before/after steps

The diagnostic merge was promoted through protected production release
31945726272 on 2026-08-16. Every current Codex request then recorded
`token_inactive`: the separate WorkOS application credential reported a freshly
refreshed, correctly signed, resource-bound Codex token inactive. Codex continued
to persist a replacement five-minute token, proving why another reconnect could
not recover the loop.

Before and after, the owner takes no additional action. The fixed server verifies
the token signature, exact issuer, resource audience, expiry, signed owner
subject, session, and client ID, resolves the WorkOS user by that external owner
ID, then requires exactly one active provider authorization for its internal
user, signed client, and resource. Explicit capability scopes retain the
token/provider intersection. A standard-only WorkOS identity grant must contain
`openid` and no unknown scope before it receives the fixed Uredan adapter policy.
External owner mapping and the local grant remain mandatory. A rejected bearer
records only the existing bounded event and returns the same generic invalid-token
challenge. No introspection credential, credential value, identity, provider
body, or exception text enters logs.

### State, responsive, accessibility, and data contract

There is no Uredan-rendered UI, so desktop, 375 px mobile, keyboard, touch,
focus, reduced motion, loading, empty, disabled, read-only, rollback, and
destructive presentation behavior does not change. Codex retains its current
loading and recovery presentation. Provider and local authorization remain
server-authoritative; no schema or stored task data changes. Failure is still
generic to the client, revocation still rejects immediately, and rollback is
the existing `UREDAN_MCP_ENABLED=false` production gate.

### Verification plan

- Unit-test every privacy-safe bearer failure category and assert that callbacks
  and logs contain no token, identity, client, owner, grant, provider body, or
  raw exception.
- Accept a signed token only when it contains the required client, subject,
  session, and expiry claims and exactly one current provider authorization
  matches that signed client and the canonical resource.
- Retain success, missing-scope, scope intersection, owner mismatch, provider
  failure, revocation, and local-grant coverage; assert the 401 challenge points
  to canonical protected-resource metadata.
- Accept the exact current standard-only WorkOS grant as the fixed Uredan
  capability policy; reject empty, missing-`openid`, unknown-only, and mixed
  unknown grants, while retaining explicit Uredan scope narrowing.
- Convert the input and output definition for every stable, task, and calendar
  tool to JSON Schema so authenticated `tools/list` cannot fail after the
  OAuth handshake.
- Run MCP parity, architecture, formatting, lint, typecheck, package and app
  tests, and production builds.
- After the protected release, use the current Codex connection to identify and
  correct only the observed failing branch, then prove an authenticated tool
  read and a controlled token refresh without another Reconnect loop.

## Explicit provider capability scopes

Status: Accepted security correction

Reviewed: 2026-08-25

### User outcome, frequency, and current journey

An owner authorizes only the task, preference, calendar, or work-source
capabilities that the external client requests and the authorization provider
records. OAuth setup remains occasional. For an authorization carrying explicit
Uredan capability scopes, the journey remains external client -> Uredan OAuth ->
client tool use, with no added step. A legacy identity-only authorization now
fails safely at the existing bearer-verification boundary instead of silently
receiving task write, permanent-delete, calendar-write, and preference-write
authority.

The standard-flow step delta is zero for a valid grant. An identity-only grant
changes from an over-authorized tool session to the external client's existing
authentication-required or reconnect presentation. The regression surface is
limited to provider-scope resolution, token/provider scope intersection, local
grant creation, the generic 401 challenge, content-free failure telemetry,
revocation, and the public readiness audit. Planner, Settings layout, consent
copy, task data, and application capability schemas do not change.

### Current pattern evidence and options

ADR 0012 already requires OAuth scopes, active provider state, and a matching
local grant before constructing a principal, and the accepted recovery pattern
above keeps invalid authorization generic and fail closed. The 2026-08-25
ChatGPT and Codex checks then showed that WorkOS rejects Uredan capability
scopes before consent, while its standard-only grant cannot prove requested
read-only consent or separate permanent-delete consent. This is a narrow
correction to those accepted Uredan patterns, so another external-product
comparison would not change the insertion point or authorization authority.

1. Keep mapping standard identity scopes to the fixed legacy capability set.
   Rejected because identity consent does not authorize task mutation or
   permanent deletion.
2. Trust a Uredan capability claimed only by the access token. Rejected because
   the current provider authorization is the revocable consent authority and
   must explicitly contain the same capability.
3. Map identity-only grants to a read-only subset. Rejected because even a read
   capability was not explicitly granted and the inferred subset would drift as
   tools evolve.
4. Admit only allowlisted Uredan capability scopes from the exact active
   provider authorization, intersect them with any capability scopes present in
   the token, and otherwise fail with `provider_scope_missing`. Selected because
   it preserves explicit least privilege and the existing generic recovery path.

### State, responsive, accessibility, security, and rollback

There is no new Uredan-rendered UI, control, focus transition, copy, motion, or
layout, so desktop, 375 px mobile, keyboard, touch, loading, empty, disabled,
read-only, error, and reduced-motion presentation remain unchanged. A rejected
grant returns the existing no-store generic bearer challenge and records only
the allowlisted content-free failure reason; it never reaches the owner-scoped
local grant store or an application tool. Revocation and owner/resource/client
binding remain mandatory. The current product UI and brand guidelines therefore
remain authoritative without a new component, Storybook story, token, asset, or
visual treatment.

No schema or stored task data changes. Existing identity-only provider grants
are not deleted; they simply stop authorizing Uredan capabilities. Once the
provider supports explicit capability scopes, the owner can use the existing
client reconnect flow to create a qualifying grant. The production rollback
boundary remains `UREDAN_MCP_ENABLED=false`; restoring inferred authority is
not an acceptable rollback.

### Whole-journey verification plan

- Unit-test that every standard-only identity grant, including one paired with
  a token-only Uredan scope, fails with `provider_scope_missing` before local
  grant authorization.
- Retain coverage for explicit provider scopes, omitted token capability
  claims, token/provider intersection, unknown scopes, owner mismatch,
  provider outage, revocation, and local-grant failure.
- Assert the public response remains the generic no-store 401 challenge and the
  telemetry contains only its existing allowlisted reason and provider fields.
- Run MCP parity, architecture, format, lint, typecheck, package tests, app
  tests, and production builds.
- After protected promotion, rerun the dynamic-client public readiness audit.
  An authenticated preconfigured-client smoke may proceed only when that exact
  client registration accepts and records explicit Uredan scopes; it does not
  make the generic CIMD/DCR audit green.

## Preconfigured OAuth client compatibility

Status: Accepted interoperability extension

Reviewed: 2026-08-26

### User outcome, frequency, and insertion point

ChatGPT, Codex, Claude, and Cursor users can connect Uredan without waiting for
WorkOS to add selective custom-scope support to dynamic clients. Setup remains
an occasional action that begins in the external host, passes through the
existing Uredan/WorkOS OAuth journey, and returns to that host. No Planner step,
Uredan navigation item, modal, duplicate command, or integration inbox is
added. The standard-flow step delta is zero after connection.

The registered application makes all eight current Uredan capability scopes
available so a host is not permanently limited to an arbitrary subset. The
host requests only the scopes required by the enabled tools, and WorkOS records
the granted subset. A later tool that needs another scope uses the host's
reauthorization flow. `tasks:delete` remains independently requested and
confirmed; standard identity scopes never imply any Uredan capability.

### Current-product evidence

- WorkOS support confirmed on 2026-08-26 that DCR/CIMD clients cannot currently
  request custom permissions selectively and recommended a separately
  configured OAuth application for clients that accept preconfigured
  credentials. WorkOS's current
  [OAuth application documentation](https://workos.com/docs/authkit/connect/oauth)
  supports public PKCE clients and additional-scope consent, while its
  authorized-application contract exposes the actual `granted_scopes`.
- ChatGPT's signed-in app builder exposed a **User-Defined OAuth Client** path,
  the generated callback URI, public or confidential token authentication, and
  explicit default scopes for the exact Uredan MCP resource. Codex CLI 0.149.0
  exposes `--oauth-client-id`, `--oauth-resource`, `--scopes`, and a selectable
  registration strategy. These are the same preconfigured-client pattern, not
  a new Uredan server behavior. See the current
  [OpenAI authentication guide](https://developers.openai.com/plugins/build/auth)
  and [Codex MCP guide](https://learn.chatgpt.com/docs/extend/mcp).
- Claude custom connectors accept an OAuth client ID and optional secret in
  Advanced settings. Claude Code 2.1.231 accepts `clientId`, a fixed callback
  port, and explicit scopes in its native MCP configuration. See
  [Claude custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
  and [Claude Code MCP](https://code.claude.com/docs/en/mcp).
- Cursor's current MCP configuration accepts a client ID, optional client
  secret, and explicit scopes, with documented desktop and web/Agent callback
  URIs. A thin Cursor adapter is therefore necessary because the portable Agent
  Plugins MCP schema intentionally cannot express OAuth fields. See
  [Cursor MCP](https://cursor.com/docs/mcp) and
  [Cursor plugin reference](https://cursor.com/docs/reference/plugins).

### Options and decision

1. Request only `openid`, `profile`, `email`, and `offline_access`, then infer
   Uredan permissions from roles or client identity. Rejected because consent
   would not authorize task, preference, calendar, or work-source access and
   would restore the over-authorization removed by the explicit-scope
   correction.
2. Wait for WorkOS to change DCR/CIMD before integrating any host. Rejected
   because every named host supports a bounded preconfigured-client path and
   waiting would unnecessarily block otherwise conforming integrations.
3. Replace the production authorization provider now. Rejected for this slice
   because it expands authentication, migration, revocation, and operational
   risk without being necessary for the named hosts; it remains an option if a
   required host cannot accept a preconfigured client.
4. Register one isolated OAuth client per host family and configure only the
   host adapter. Selected. Each client uses the exact Uredan resource, makes all
   current capability scopes available, requests explicit subsets, and reaches
   the unchanged owner-scoped application boundary. ChatGPT and Codex remain
   separately tested even if a distribution surface is shared.

### State, security, responsive behavior, and rollback

There is no new Uredan-rendered UI, layout, focus transition, motion, or
component. Existing desktop, 375 px mobile, keyboard, touch, loading, empty,
disabled, read-only, error, and reduced-motion behavior is unchanged. Host-owned
setup must cover cancel, callback mismatch, insufficient scope, expired or
revoked grant, permission expansion, reconnect, removal, and feature-off
states. A callback mismatch or unknown client fails before Uredan constructs a
principal. Removal does not fabricate task or session changes.

Client IDs and callback URIs may be checked into generated host configuration;
secrets, tokens, OAuth codes, owner identifiers, and reviewer credentials may
not. Public native/CLI clients use PKCE. A confidential host stores its secret
only in the vendor-managed configuration, never in the Uredan repository,
Vercel client environment, install link, or model-visible prompt. Production
and nonproduction clients remain separate.

Rollback disables `UREDAN_MCP_ENABLED`, revokes the affected WorkOS client
grants, and removes or disables the host configuration as separate actions.
The generic CIMD/DCR path remains enabled and visibly fails its strict scope
audit until WorkOS supports the advertised custom scopes; it is not treated as
evidence for or against a passing preconfigured-client path.

### Whole-journey verification plan

- Validate each checked-in host adapter against its current official schema and
  assert the canonical resource, public client ID, callbacks, and explicit
  scopes without exposing a secret.
- In isolated nonproduction first, then protected production, authorize the
  minimum read/workflow subset, list tools, perform a controlled read and write,
  expand permission for a separately scoped tool, refresh, revoke, reconnect,
  and verify feature-off and callback-mismatch behavior.
- Run the shared direct, indirect, follow-up, confirmation, unsupported,
  lifecycle, cross-client, and rollback fixtures separately in ChatGPT, Codex,
  Claude, and Cursor. Name exact builds and account-policy limitations.
- Verify Uredan receives the same signed resource, owner mapping, explicit
  provider scope, local grant, rate limits, content-free audit, and canonical
  application behavior for every host client. No host-specific server branch
  is permitted.
- Keep dynamic-client public audit, preconfigured-client OAuth, vendor review,
  publication, installation, deployment, and live smoke as separate evidence.

## 2026-08-26 OpenAI preconfigured-client validation follow-up

Status: Preconfigured OAuth authorization passed; ChatGPT read passed; the
metadata release and Codex native-client recovery remain open

Reviewed: 2026-08-26

### Environment and exact host evidence

| Surface                | Build or environment                                                                                                                        | Result                                                                                                                                                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Protected production   | `https://app.uredan.com/mcp`; Vercel deployment `dpl_EvYQ1DC8g5atHTPzqC8NMtdFFSLr`, SHA `964332a181060520e5f2cc7d9327dfb11b166566`, `READY` | Existing discovery, PKCE, resource binding, fail-closed bearer verification, and a ChatGPT read passed. This deployment does not yet contain the per-tool OpenAI security descriptors in the current change.        |
| WorkOS production      | Isolated production environment; separate public PKCE registrations for Codex and ChatGPT; all eight Uredan capability permissions          | Both predefined clients accepted the exact Uredan resource and capability scopes. No client secret, bearer token, OAuth code, user identity, or grant record was checked in or copied into a prompt.                |
| ChatGPT                | Signed-in ChatGPT web Pro profile, Developer mode, 2026-08-26; the web UI exposed no build number                                           | User-Defined OAuth Client authorization completed and the connection read daily capacity `30`. The current connection did not expose `tasks_create`; no write or delete was attempted and no task data was changed. |
| Codex                  | Codex CLI 0.149.0 on macOS; Uredan plugin 0.4.3 local adapter; fresh predefined-client login                                                | Browser PKCE authorization and credential persistence completed without a pasted credential. Native Streamable HTTP initialization still failed because Codex sent the retry without an effective bearer header.    |
| Isolated nonproduction | No isolated endpoint and synthetic owner were available in this run                                                                         | Not tested and not claimed.                                                                                                                                                                                         |

### Confirmed configuration and server contract

- WorkOS confirmed that dynamic DCR/CIMD clients cannot currently select custom
  Uredan permissions as OAuth scopes. The accepted workaround is a public PKCE
  OAuth application per host family, with resource-server enforcement still
  authoritative. The generic dynamic-client audit therefore remains red while
  these separately evidenced predefined-client paths can proceed.
- The Codex client uses callback `http://127.0.0.1:63600/callback`, the exact
  production MCP resource, `offline_access`, and all eight current capability
  scopes. ChatGPT uses the exact callback generated by its private developer
  app and the same explicit capability set. Both clients are public and use no
  secret.
- ChatGPT completed authorization, returned to the developer app, discovered
  the production MCP connection, and invoked a read-only preference tool. The
  missing write tool is consistent with the deployed tools lacking OpenAI's
  per-tool OAuth descriptor; it is not reported as a successful write smoke.
- Local protocol coverage now advertises each tool's exact OAuth scopes through
  `_meta.securitySchemes`. Authentication and permission domain failures also
  carry a privacy-safe `_meta["mcp/www_authenticate"]` challenge naming only the
  exact protected-resource metadata URL, bounded OAuth error, safe description,
  and required scopes. Signed token, resource, provider authorization, local
  grant, owner, and scope checks remain unchanged and fail closed.

### Codex native-client defect and bounded workaround decision

The plugin's portable `mcp.json` was auto-discovered by Codex and overrode the
native entry that owns the predefined OAuth client binding. Version 0.4.3
therefore uses a generated Codex-only marketplace adapter with no MCP file and
provides one secret-free native TOML template. This removed the configuration
collision and let `codex mcp login uredan` complete with the predefined client.

Authenticated startup still does not pass. Privacy-safe Codex logs show that it
loads the saved credential, refreshes the access token, and then receives
`401 invalid_token` with `No authorization provided` during MCP initialization.
The production wrapper emits that description only when it receives no usable
bearer value. Codex 0.149.0 pins `rmcp` 3.1.2; its published `AuthClient` path is
intended to supply the stored token, refresh once after a rejection, and retry
with the fresh token. Codex 0.149.1 changes no MCP, OAuth, HTTP, or `rmcp` source,
so an unreviewed CLI upgrade is not claimed as a fix.

Adding a repository bearer token, switching Codex to plaintext credential
storage, or embedding a client secret is rejected. A third-party stdio OAuth
bridge also remains an explicit fallback rather than the checked-in default:
it would add executable and credential-storage authority solely to route around
the current native host defect. Record and recover this shared transport issue
under MCP-08 rather than weakening or branching the Uredan server.

### Validation and required protected-release rerun

- `@uredan/mcp` tests pass with 84 cases, including exact per-tool security
  descriptors and insufficient-scope challenges. Plugin validation passes with
  the exact Codex adapter allowlist, byte-for-byte shared-skill alignment,
  public client ID, callback, scopes, and secret-pattern rejection.
- After the protected release, reconnect or rescan the existing ChatGPT private
  developer app, verify authenticated `tools/list`, repeat the read, and perform
  one controlled non-destructive task creation only if `tasks_create` is
  present. Keep permanent deletion uncalled.
- Re-run native Codex initialization on the exact released SHA. If the header
  path remains broken, attach the versioned, content-free evidence to MCP-08
  and upstream Codex tracking; do not claim Codex tool discovery or use a
  credential bridge without a separately reviewed decision.
- Exercise insufficient scope, permission expansion, refresh, revocation,
  reconnect, feature-off, callback mismatch, stale metadata, and content-free
  production logs after both hosts can list tools. Revoke the temporary smoke
  grants after the approved matrix. Public OpenAI submission and publication
  remain a separate AIC-OAI-03 action.

## 2026-08-26 Codex registered-app authorization handoff

Status: Accepted for local and team plugin testing; public publication remains
blocked by the existing OpenAI release gates

Reviewed: 2026-08-26

### User outcome, frequency, insertion point, and step delta

When a user installs Uredan in Codex or asks Codex to connect or authorize it,
Codex can resolve the existing registered Uredan app and own the browser OAuth
handoff. Setup remains an occasional host action. It adds no Uredan Planner
step, navigation item, modal, duplicate command, recurring prompt, or
integration inbox, so the standard Uredan journey step delta remains zero.

The plugin continues to distinguish installation, connection, authorization,
and tool availability. Loading Uredan skills does not prove that the app is
connected, a grant is current, or tools are available in the active
conversation. A successful host-owned callback is required before either the
plugin or the assistant may claim authorization.

### Current-pattern evidence

- The existing private Uredan developer app already identifies the registered
  OpenAI app used for the successful ChatGPT preconfigured-client read above.
  Its app ID is a public routing identifier, not a credential; OAuth secrets,
  codes, tokens, reviewer identities, and owner identifiers remain absent from
  the plugin package.
- Current OpenAI plugin manifests associate a Codex plugin with a registered
  app through a companion `.app.json` file and an `apps` manifest path. The
  repository marketplace already declares `authentication: ON_INSTALL`, so
  Codex, rather than a skill or Uredan page, owns the connection prompt and
  browser handoff.
- The accepted AI-access research already places authorization in the consuming
  client and keeps Uredan Settings responsible for inspection and revocation.
  This is the exact accepted pattern, revalidated for the Codex plugin adapter;
  it is not a materially new Uredan workflow.

### Options and decision

1. Add only a skill that tells the user to authorize Uredan. Rejected because
   skills can guide model behavior but cannot register an app dependency or
   create a host-owned authorization surface. It would repeat setup copy while
   leaving Codex unable to initiate the correct connection.
2. Add portable or native URL-only MCP discovery to the Codex plugin. Rejected
   because the current Codex adapter deliberately avoids that configuration:
   it overrides the predefined OAuth client binding and recreates the
   authenticated-startup failure documented above.
3. Add an anonymous Uredan tool that starts authorization. Rejected because an
   unauthenticated MCP tool cannot establish the trusted principal, grant, or
   host callback and would duplicate OAuth authority inside the application.
4. Reference the existing registered Uredan app from the Codex manifest while
   retaining the secret-free native MCP template as a CLI fallback. Selected.
   The app dependency is Codex-specific distribution metadata; browser and MCP
   capability semantics and the Uredan server remain unchanged.

### States, input modes, security, and rollback

Codex owns the responsive layout, keyboard and touch input, focus restoration,
loading, cancellation, callback, and retry presentation. There is no new
Uredan-rendered UI, so Uredan mobile, desktop, reduced-motion, empty, disabled,
read-only, and destructive-control behavior is unchanged. The relevant host
states are app available but disconnected, authorization in progress,
cancelled, callback failed, connected, insufficient scope, expired or revoked
grant, tools awaiting conversation reload, and MCP feature-off. Every failure
leaves task data unchanged and must not request a pasted token or secret.

Removing or disabling the plugin stops future plugin loading. Disconnecting the
registered app and revoking the Uredan grant remain separate host and Uredan
Settings actions; neither deletes tasks. Rollback removes the manifest app
binding without changing the native MCP template or server authorization
contract.

### Whole-journey verification plan

- Assert that the Codex manifest points to one closed `.app.json` mapping for
  the exact registered Uredan app, that the generated Codex adapter copies it
  byte-for-byte, and that no MCP URL, OAuth secret, token, code, owner identity,
  or reviewer credential is added to the app mapping.
- Validate the plugin and its deterministic adapter from a clean checkout;
  verify the portable Claude and Cursor distributions still omit Codex app
  metadata and retain their closed allowlists.
- From a fresh Codex profile, install Uredan through the local marketplace,
  observe the host-owned authorization handoff, cancel once, reconnect, and
  open a fresh conversation. Verify a bounded read only after tools are
  available; do not infer authorization from skill discovery alone.
- Revoke the grant and confirm Codex returns to authentication-required without
  changing Uredan data. Recheck feature-off and plugin removal independently.
  Keep this local/team evidence separate from public OpenAI submission,
  approval, publication, and production-host parity.

## 2026-08-25 OpenAI host interoperability follow-up

Status: Blocked by the MCP-05 authorization-scope contract

Reviewed: 2026-08-25

### Environment and exact host evidence

| Surface                | Build or environment                                                                                                                   | Result                                                                                                                                                |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Protected production   | `https://app.uredan.com/mcp`; Vercel deployment `dpl_6u7D2nXbK31jNhBVv66G2oTbYzNL`, `READY`, created 2026-08-25 00:28:47 Europe/Zagreb | Public discovery and fail-closed anonymous access passed; the deployment API did not expose an exact Git SHA.                                         |
| MCP Inspector          | `@modelcontextprotocol/inspector` 2.3.0 on Node.js 22                                                                                  | The unauthenticated `tools/list` attempt reached the endpoint and returned the expected authorization-required failure without task or identity data. |
| Codex                  | Codex CLI 0.149.0 on macOS, fresh Uredan OAuth state                                                                                   | CIMD, exact resource propagation, and PKCE S256 passed; the authorization server rejected the requested Uredan scopes before consent.                 |
| ChatGPT                | Signed-in ChatGPT web Pro profile, Developer mode, 2026-08-25; the web UI exposed no build number                                      | Endpoint and OAuth discovery passed. No connector or grant was created after the same scope mismatch was confirmed.                                   |
| Isolated nonproduction | No endpoint or synthetic host identity was available in this run                                                                       | Not tested and not claimed.                                                                                                                           |

### Confirmed contract

- `GET /.well-known/oauth-protected-resource/mcp` returned the canonical
  `https://app.uredan.com/mcp` resource, the WorkOS authorization server, bearer
  header support, and `offline_access` plus every Uredan capability scope.
- Anonymous `POST /mcp` returned a generic `401` with a
  `WWW-Authenticate` challenge pointing to the canonical protected-resource
  metadata. `GET /mcp` returned the expected `405` for the POST-only Streamable
  HTTP transport.
- The authorization-server metadata advertised authorization, token, and
  registration endpoints, CIMD, DCR, Authorization Code plus refresh grants,
  and PKCE S256. It advertised only `openid`, `profile`, `email`, and
  `offline_access` as supported scopes.
- ChatGPT discovered the exact resource, selected CIMD, generated its own public
  client metadata document and callback, and displayed all advertised Uredan
  scopes as default scopes in Advanced OAuth settings. Developer mode was
  available under the signed-in account policy.
- Codex selected its public CIMD client, preserved the exact resource, and sent
  an S256 challenge without a manually pasted credential.

### Failed authorization boundary

Codex requested the least-privilege set `offline_access`, `tasks:read`, and
`preferences:read`. WorkOS returned `invalid_scope` before showing consent.
Codex remained **Not logged in** and stored no Uredan OAuth credential or grant.
The protected-resource metadata therefore promises scopes that the current
authorization server does not accept for a dynamically identified OpenAI
client.

Retrying with only the four WorkOS identity scopes is not valid evidence for
this gate. The current resource server maps that standard-only grant to a fixed
legacy policy containing task write and permanent-delete authority, so it
cannot demonstrate requested read-only consent, separate delete consent, or
permission-change reauthorization. The shared defect is recorded against
[MCP-05 issue 40](https://github.com/uredan-app/uredan/issues/40#issuecomment-5408333079),
as AIC-OAI-01 requires; this validation change does not duplicate its fix.

### Required rerun

- Resolve MCP-05 so CIMD and DCR clients can obtain only the advertised Uredan
  capability scopes, or accept a separate authorization-provider architecture
  decision that preserves per-client consent and separate delete authority.
- Re-run fresh ChatGPT and Codex OAuth, authenticated `tools/list`, read-only
  calls, controlled expiry/refresh, revocation, reconnect, insufficient scope,
  permission-change reauthorization, and privacy-safe log inspection.
- Repeat the same matrix in an isolated nonproduction environment with a
  synthetic owner before treating protected-production evidence as a release
  gate.
- Do not mark AIC-OAI-01, the plugin marketplace blocker, or public OpenAI
  publication complete from the successful discovery checks alone.

## 2026-08-25 Claude host interoperability follow-up

Status: Package lifecycle passed; authenticated connector validation blocked by
the MCP-05 authorization-scope contract

Reviewed: 2026-08-25

### Environment and exact host evidence

| Surface                | Build or environment                                                                   | Result                                                                                                                                             |
| ---------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code            | Claude Code 2.1.231 on macOS and Node.js 22                                            | Strict catalog validation and the complete isolated user-scoped package lifecycle passed.                                                          |
| Isolated profile       | Fresh temporary `CLAUDE_CONFIG_DIR`; no existing Claude or Uredan state                | Added the repository marketplace, installed 0.4.1, discovered four skills and one remote MCP server, and left no project configuration.            |
| Remote MCP declaration | `plugin:uredan:uredan` at `https://app.uredan.com/mcp`                                 | Claude reported `Needs authentication`, proving package-to-endpoint discovery without claiming an OAuth grant or authenticated tools.              |
| Update and removal     | User-scoped disable, enable, no-op 0.4.1 update, uninstall, reinstall, catalog refresh | Every operation passed; final uninstall and marketplace removal left the temporary profile empty, after which the temporary directory was removed. |
| Claude web connector   | Signed-out Claude web session; exact plan and administration state unavailable         | Not tested and not claimed.                                                                                                                        |
| Isolated nonproduction | No endpoint or synthetic host identity was available in this run                       | Not tested and not claimed.                                                                                                                        |

### Confirmed package contract

- `claude plugin validate .claude-plugin/marketplace.json --strict` passed on
  Claude Code 2.1.231. A duplicate Claude plugin manifest is not required for
  this catalog shape.
- A clean user-scoped install loaded package version 0.4.1, the shared
  `capture-work`, `plan-day`, `review-work`, and `work-on-task` skills, and the
  production remote MCP declaration. The exact runtime identifier is
  `plugin:uredan:uredan`, not the shorter marketplace or server name.
- Disable removed the plugin from active use, enable restored it, update
  correctly reported the installed version as current, and uninstall removed
  the MCP declaration. Reinstall plus marketplace refresh reproduced the same
  package, and final removal left no configured marketplace or plugin.
- The lifecycle used an isolated host configuration and did not alter the
  repository or the operator's ordinary Claude settings. No token, grant,
  account identifier, task data, or OAuth response was captured.

### Authentication boundary

Claude's package lifecycle stops at `Needs authentication`. Authenticated
connector proof was not attempted because the production protected resource
advertises Uredan capability scopes that the shared WorkOS authorization server
does not accept. The already-observed `invalid_scope` boundary applies before a
host-specific consent screen; requesting only WorkOS identity scopes would fall
back to the same over-broad legacy policy described in the OpenAI follow-up.

This run therefore does not claim fresh OAuth, authenticated `tools/list`,
read-only tool calls, refresh, revocation, reconnect, changed-permission
reauthorization, Claude web connector availability, Team or Enterprise
administration, or marketplace publication. Those remain blocked by
[MCP-05 issue 40](https://github.com/uredan-app/uredan/issues/40#issuecomment-5408333079)
and the unavailable authenticated Claude web workspace.

### Required rerun

- After MCP-05 is fixed, repeat the lifecycle from a fresh Claude Code profile,
  authorize only the requested Uredan scopes through `/mcp`, and prove
  authenticated discovery, reads, expiry or refresh, revocation, reconnect,
  insufficient scope, and permission-change reauthorization.
- Run the same matrix in isolated nonproduction with a synthetic owner before
  protected production, and inspect only content-free diagnostics.
- In a supported signed-in Claude web plan, verify add, connect, per-chat
  enablement, removal, re-addition, individual-account boundaries, and any
  Team or Enterprise owner controls that are actually available.
- Do not close AIC-ANT-01 or advance its publication and lifecycle dependents
  from package discovery alone.

## 2026-08-25 Cursor host interoperability follow-up

Status: Portable package and isolated HTTP fallback passed; authenticated and
account-level validation blocked

Reviewed: 2026-08-25

### User outcome, journey, and regression surface

A Cursor user should install one user-scoped portable package, authorize the
existing Uredan resource, and use the shared skills without committing
credentials or Uredan-specific configuration to every repository. Installation
is occasional and changes no Planner step, navigation, modal, focus path, task
authority, or browser/MCP capability. Success is a truthful host-owned setup
whose package, remote endpoint, OAuth grant, and Uredan task lifecycle remain
separate.

The adjacent regression surface is portable package discovery, user/project/
team precedence, explicit server approval, OAuth scope and resource binding,
skill availability, plugin and server disablement, Uredan grant revocation,
Cloud Agent credential isolation, work-session identity, and the existing
ChatGPT, Codex, Claude, and neutral fallbacks.

### Current pattern evidence

Reviewed from current official product documentation on 2026-08-25:

- [Cursor Plugins](https://cursor.com/docs/plugins) accepts Agent Plugins with
  a root `plugin.json`, lets a marketplace user choose project or user scope,
  and loads development plugins from `~/.cursor/plugins/local`. It manages
  installed plugins, MCP servers, rules, and skills in **Customize**; disabled
  servers do not load in chat.
- [Cursor's plugin reference](https://cursor.com/docs/reference/plugins)
  confirms that a conforming Agent Plugin needs no `.cursor-plugin` adapter and
  that public submission requires a public Git repository plus local testing.
- [Cursor MCP install links](https://cursor.com/docs/mcp/install-links) encode a
  reviewed server configuration in the link and prompt before installation.
  The Uredan fallback therefore contains only the `uredan` name, HTTP type, and
  canonical production URL.
- [Cursor Cloud Agent capabilities](https://cursor.com/docs/cloud-agent/capabilities)
  documents personal and team MCP configuration, per-user OAuth, and backend
  proxying for HTTP servers so refresh tokens, headers, and server
  configuration are not present in the agent VM. It does not establish that a
  locally loaded plugin skill is available in Cloud Agent.
- The accepted plugin-distribution brief below already compares the portable
  Agent Plugins standard with current OpenAI and Claude host packaging. Cursor
  is an exact extension of that external-client setup pattern, so no new Uredan
  destination or planner interaction is warranted.

### Options and decision

1. Commit `.cursor/mcp.json` to every project. Rejected because Uredan is an
   account-level planner connection, project precedence could shadow the
   intended resource, and repository configuration is the wrong place for an
   owner's grant.
2. Add a Cursor-specific plugin manifest. Rejected because the current host
   loads the portable Agent Plugin directly and Uredan needs no Cursor-only
   rules, agents, commands, hooks, or variables.
3. Use only an MCP install link. Rejected as the primary path because it omits
   the four shared workflows, though it remains a safe server-only fallback.
4. Keep the portable package authoritative, publish it for user-scope install,
   support the host's user-local development directory and one-run CLI
   `--plugin-dir`, and provide the secret-free MCP link as a labelled fallback.
   Chosen because it preserves the shared version and skills while adding no
   project configuration or host-specific server behavior.

### Environment and exact host evidence

| Surface                | Build or environment                                                                                            | Result                                                                                                                                      |
| ---------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Cursor Agent           | `2026.08.11-e8db854` on macOS; isolated `CURSOR_CONFIG_DIR`, empty temporary workspace, existing Cursor sign-in | `--plugin-dir` loaded Uredan 0.4.1, all four exact skills, and the portable `uredan` Streamable HTTP declaration without calling MCP tools. |
| Direct HTTP fallback   | Temporary project configuration containing only `uredan`, `type: http`, and the canonical production URL        | Initial state required approval; explicit local enable changed it to `requires_authentication`; `list-tools` refused until login.           |
| Disable and cleanup    | Same isolated configuration                                                                                     | Disable reported that the server would no longer load; the temporary profile and workspace were then removed.                               |
| Cursor Desktop         | 3.16.29 installed on macOS                                                                                      | Version confirmed only. User-scope local loading, Agent Window behavior, reload, removal, and account sharing were not tested or claimed.   |
| Add to Cursor fallback | Base64 config contains only `type: http` and `https://app.uredan.com/mcp`                                       | Shape reviewed against current official documentation; the install prompt was not opened or accepted.                                       |
| Cursor Cloud Agent     | No run or dashboard configuration was created                                                                   | Not tested. Only the documented HTTP proxy, redaction, per-user OAuth, and personal/team administration boundaries are recorded.            |
| Isolated nonproduction | No endpoint or synthetic host identity was available in this run                                                | Not tested and not claimed.                                                                                                                 |

The isolated Cursor Agent prompt was read-only and asked only for loaded plugin
metadata. It did not read the empty workspace, invoke Uredan, authenticate to
Uredan, or modify a repository. The local approval/disable exercise used a
temporary project file only to avoid touching the operator's global Cursor
configuration; it is evidence for the fallback state machine, not a
recommendation to commit project configuration.

### State, scope, and safety contract

- User scope is the ordinary personal install. Project scope is appropriate
  only for a deliberate repository-owned dependency; team marketplace modes
  and Cloud Agent administration remain plan- and role-dependent host policy.
- The primary package adds zero steps to Uredan. In Cursor, installation or
  local load is followed by explicit server approval and browser OAuth. Cancel,
  auth failure, disabled server, removed plugin, or feature-off leaves Uredan
  data unchanged and tools unavailable.
- The MCP-only install link must disclose that skills are absent. Its decoded
  config contains no header, token, secret, owner ID, client ID, environment
  value, or project path.
- A project entry must never silently replace the canonical user or team
  resource. Before approval, Cursor must show the effective server name, HTTP
  type, and URL; a mismatch is a stop condition rather than a reconnect target.
- Disabling the server, uninstalling a plugin, removing a marketplace, revoking
  the Uredan grant, and turning off the protected runtime are distinct controls.
  None completes, reopens, assigns, or deletes a task.
- Cursor Cloud Agent claims stop at the documented HTTP proxy boundary. Uredan
  must not claim that a local skill, IDE grant, CLI session, or work-session
  backlink automatically crosses into a cloud run.
- Keyboard, touch, focus, responsive layout, reduced motion, loading, and
  installation error UI are Cursor-owned. Uredan contributes concise package
  copy and existing square assets; no Uredan-rendered UI changes in this leaf.

### Authentication boundary and required rerun

Cursor reached `requires_authentication`, but OAuth was not started. The shared
production protected resource still advertises Uredan capability scopes that
the WorkOS authorization server rejects. Falling back to identity-only scopes
would activate the same over-broad legacy task write/delete policy recorded for
OpenAI and Claude, so it is not acceptable evidence for AIC-CUR-01.

After MCP-05 is fixed:

- repeat from a clean Cursor Desktop profile and a clean Cursor Agent config;
  install at user scope, review effective configuration, complete scoped OAuth,
  compare IDE/Agent Window and CLI tools and skills, then remove and reconnect;
- prove wrong resource and scope, cancellation, callback mismatch, expiry,
  refresh, revocation, stale metadata, feature-off, cross-client isolation, and
  exact-version upgrade against isolated nonproduction before protected
  production;
- separately configure a personal Cloud Agent HTTP MCP, prove backend tool
  proxying and per-user OAuth without VM/model credential exposure, and record
  whether the shared skill is actually present; test team administration only
  in a supported plan and role;
- do not close AIC-CUR-01 or advance its lifecycle/publication dependents from
  local package loading and authentication-required evidence alone.

## Plugin marketplace distribution extension

Status: Accepted implementation brief

Reviewed: 2026-08-08

### User outcome, frequency, and insertion point

A Codex or Claude user can discover Uredan in the marketplace they already use,
install one official package, authorize the existing Uredan MCP connection, and
start a bounded planner workflow without copying an endpoint. Installation is
occasional; the packaged planning workflows may be used daily.

The package is an additional external-client entry point to the accepted MCP
journey. It adds zero steps to the browser planner, does not add a Uredan
navigation destination or command, and does not replace Account -> Settings ->
AI access as the authority for scopes, connections, and revocation. The
adjacent regression surface is the existing endpoint and OAuth discovery,
least-privilege scopes, entitlement behavior, permanent-delete confirmation,
plugin metadata, and the provider-neutral language on `/ai`.

### Current pattern evidence

Reviewed from current official product documentation on 2026-08-08:

- [Vercel's Agent Plugins announcement](https://vercel.com/blog/introducing-agent-plugins)
  and the published [Agent Plugins 1.0 specification](https://agent-plugins.org)
  define a portable root `plugin.json`, fixed `skills/` discovery, and a
  schema-versioned root `mcp.json`. The standard intentionally leaves
  installation, marketplace distribution, permissions, updates, and OAuth UX
  to clients.
- The Agent Plugins
  [compatible-client registry](https://agent-plugins.org/compatible-clients)
  lists ChatGPT and Codex with Agent Skills plus Streamable HTTP MCP support.
  Portable components are validated independently so one unavailable MCP
  connection does not invalidate otherwise valid skills.
- [OpenAI plugin packaging](https://developers.openai.com/plugins/build/plugins)
  uses a `.codex-plugin/plugin.json`, optional packaged skills and MCP
  configuration, and a repo marketplace at
  `.agents/plugins/marketplace.json`. Public submissions are reviewed and then
  explicitly published to the shared ChatGPT and Codex directory.
- [OpenAI plugin submission](https://developers.openai.com/plugins/deploy/submission)
  requires a production HTTPS endpoint, install-surface metadata, skill and
  tool test cases, review, and an explicit publish action. MCP metadata and
  skills are versioned snapshots, so later changes require another reviewed
  version.
- [Claude plugins](https://code.claude.com/docs/en/plugins-reference) can
  discover skills and remote MCP servers from their default locations without
  a plugin-level manifest. The required
  [Claude marketplace catalog](https://code.claude.com/docs/en/plugin-marketplaces)
  can instead own metadata, version, and component paths with `strict: false`.
  Public third-party publication uses Anthropic's in-app official marketplace
  submission flow.

Authenticated marketplace screens and production OAuth were not exercised.
The implementation uses the vendors' documented schemas and validation paths;
an isolated non-production install and authenticated smoke remain release
gates.

### Options and decision

1. Publish only the raw MCP endpoint. Rejected because it omits discoverability,
   reviewed install copy, and reusable planning workflows.
2. Maintain separate Codex and Claude plugin source trees. Rejected because the
   workflows and MCP contract would drift while calling the same application
   capabilities.
3. Add vendor-specific controls inside Uredan. Rejected because installation
   and authorization belong to the consuming client, while Uredan Settings
   already owns connection management.
4. Package a shared `plugins/uredan` source with an Agent Plugins 1.0 portable
   core, native Codex and Claude adapters, portable and native remote MCP
   declarations, shared skills, and separate repo-marketplace catalogs. Chosen
   because it gives portable clients fixed discovery without discarding the
   richer metadata and publication paths each marketplace still requires.

The first package contains only frequent, explainable workflows: capture work,
plan a day, and review unfinished work. Skills must read before proposing a
plan, request clarification when task identity or dates are ambiguous, obtain
confirmation before writes unless the prompt already asks for the exact write,
and always obtain confirmation immediately before permanent deletion. They
must never accept or infer an owner ID, bypass read-only entitlement, or expose
OAuth credentials.

### States, inputs, and safety behavior

- Installation/loading: hosts own progress UI. A missing network connection or
  unavailable package must leave Uredan data unchanged and show the host error;
  the package has no install hook or background mutation.
- Authentication: the host follows protected-resource and authorization-server
  discovery. Cancellation or failure creates no grant and the skill explains
  how to retry without requesting a token or client secret in chat.
- Empty: a capture workflow can create the exact requested task; planning and
  review workflows report that no matching work exists and do not manufacture
  tasks.
- Error/conflict: retain the last confirmed server result, report the bounded
  failure, re-read when a version or anchor changed, and do not broaden the
  requested mutation while retrying.
- Read-only: reads and recommendations remain available. Writes surface the
  server rejection and never imply that the plugin can override entitlement.
- Destructive/rollback: prefer recoverable Trash. Permanent delete and List or
  label removal require an immediate, target-specific confirmation even when a
  broader workflow was requested. Failed mutations are not described as
  successful; restoration uses the canonical server capability when available.
- Keyboard, touch, focus, responsive layout, reduced motion, and 200% zoom:
  there is no new Uredan-rendered UI. Host marketplace and consent surfaces own
  these states; Uredan supplies concise text and existing square brand assets
  without vendor logos or animation.
- Offline: remote MCP work is online-only. The plugin does not interact with or
  alter the planner's existing offline outbox.
- Privacy and ownership: OAuth constructs the trusted principal. Skills never
  request owner IDs, tokens, secrets, raw grant records, or production test
  data. Submission fixtures use synthetic non-production accounts.
- Feature unavailable and rollback: while `UREDAN_MCP_ENABLED` is false or
  configuration is incomplete, `/mcp` remains unavailable and marketplace
  release must not proceed. Runtime rollback remains the same fail-closed flag;
  directory delisting or version rollback is a separate vendor operation.

### Whole-journey verification plan

- Validate the closed Agent Plugins manifest, portable Streamable HTTP MCP
  declaration, cross-client discovery, and schema-version alignment.
- Validate the Codex manifest, repo marketplace, skill metadata, native remote
  MCP declaration, legal links, semantic version alignment, and starter
  prompts.
- Validate the authoritative Claude marketplace entry in strict CLI mode and
  install the local package from a fresh host profile.
- Run at least five positive and three negative submission cases against an
  isolated non-production account, covering read, exact create, planned move,
  read-only rejection, ambiguous identity, foreign/missing IDs, and permanent
  delete confirmation.
- In fresh Codex and Claude conversations, verify OAuth discovery, scope copy,
  cancellation, reconnection, the three packaged workflows, tool annotations,
  and absence of owner IDs or secrets.
- Re-run MCP parity, configuration, route, authorization, audit, rate-limit,
  application capability, and existing browser journey tests. Confirm the
  browser planner and Settings gain no new step.
- Before public submission, prove the production WorkOS configuration and
  authenticated client smokes through the protected release workflow. A valid
  package or accepted marketplace review is not evidence that production MCP
  is enabled.

## 2026-08-25 Claude public distribution source

Status: Accepted implementation brief

Reviewed: 2026-08-25

### User outcome, frequency, and insertion point

A Claude user or reviewer can inspect and install the exact public Uredan
plugin source without access to the private application monorepo. Publishing a
source snapshot is occasional release work; install, update, disable, and
remove remain Claude-owned account actions. The package continues to add zero
steps, controls, focus stops, or destinations to Uredan's browser journeys.

Success means the public repository contains only the reviewed Claude catalog,
portable plugin metadata, remote MCP declarations, shared skills, public brand
asset, public instructions, and machine-readable provenance. It must not expose
private application code, internal operations documentation, evaluations,
credentials, owner data, or production data. Repository visibility, Anthropic
submission, approval, publication, OAuth, and authenticated tool use remain
separate evidence states.

### Current pattern evidence

Reviewed from current official documentation on 2026-08-25:

- [Claude marketplace distribution](https://code.claude.com/docs/en/plugin-marketplaces)
  recommends a Git repository containing `.claude-plugin/marketplace.json`,
  supports relative plugin sources within that repository, and treats an
  explicit version as the update boundary.
- [Claude plugin discovery](https://code.claude.com/docs/en/discover-plugins)
  installs a GitHub marketplace by `owner/repo` and keeps user, project, and
  local installation scopes distinct. Official Anthropic publication is a
  later in-app submission, not an automatic consequence of making a catalog
  public.
- [Cursor's current plugin reference](https://cursor.com/docs/reference/plugins)
  separately requires a public Git source and accepts the portable root
  `plugin.json`. This confirms that the two public sources can share one
  canonical package while retaining vendor-specific repository roots and
  review evidence.

The existing Claude Code 2.1.231 lifecycle evidence already validates the
authoritative `strict: false` catalog and exact shared package. This extension
changes distribution and review access only; it does not change a Uredan or
Claude interaction.

### Options and decision

1. Make the canonical Uredan monorepo public. Rejected because it would expose
   private application and operations source far beyond the submitted plugin.
2. Maintain a manually copied public Claude package. Rejected because package,
   skill, endpoint, and version changes could drift from the canonical release
   unit.
3. Publish one combined vendor repository. Rejected for the initial release
   because Claude and Cursor use different repository roots, submission paths,
   and clean-profile evidence; one listing update must not silently stand in
   for the other.
4. Generate an allowlisted `uredan-claude-plugin` repository deterministically
   from the canonical private package. Selected because the catalog stays
   directly installable while generated hashes and the exact source commit make
   every snapshot reviewable and repeatable by maintainers.

### Recommended integration and step delta

The private monorepo remains the editing authority. A checked-in builder takes
an explicit 40-character source commit and a new empty output directory, copies
only the closed Claude allowlist, rewrites public repository metadata, and
writes deterministic provenance with a hash for every distributed file. It
refuses an unknown target, an invalid commit, a nonempty destination, a
symbolic link, unexpected output, credential-shaped content, or metadata and
version drift.

The public source has one root marketplace catalog and one relative
`plugins/uredan` package. Its README states install, authentication, update,
disable, removal, support, and current rollout limitations without claiming
Anthropic review or production OAuth. An exact version tag is created only
after the generated commit passes clean-clone validation. Changes continue to
land in the private source first; generated public commits are never edited by
hand.

Before and after, the user adds a Claude marketplace, installs Uredan at the
chosen scope, and completes browser OAuth only when the protected scope gate is
available. The Uredan browser step delta remains zero. Public-repository
removal, plugin uninstall, Uredan grant revocation, runtime feature-off, and
Anthropic delisting stay distinct controls.

### State, responsive, accessibility, and safety contract

- Loading, install progress, repository failure, narrow layout, keyboard,
  touch, focus, reduced motion, and 200% zoom are owned by GitHub and Claude.
  The distributed text uses short headings, wrapping URLs, and no vendor logo
  or new Uredan visual treatment.
- An unavailable repository or failed clone installs nothing and changes no
  Uredan data. A loaded package may truthfully stop at **Needs authentication**;
  that is not an OAuth or tool-use success.
- Authentication cancellation, scope rejection, read-only entitlement, stale
  metadata, feature-off, and provider failure retain their existing bounded
  behavior. Instructions never request a pasted token, secret, owner ID, or
  private configuration.
- Update requires a new aligned semantic version, deterministic source commit,
  reviewed public commit and tag, Claude catalog refresh, and clean-profile
  verification. A no-op version must not be described as an update.
- Disable or uninstall stops the local package; marketplace removal controls
  its catalog; Uredan Settings revokes the grant; feature-off disables the
  server. None deletes tasks or substitutes for another control.
- The repository does not include evaluations or production fixtures. Vendor
  review uses separately governed synthetic data only.

### Whole-journey verification plan

- Build twice from the same source commit into separate empty directories and
  require identical paths and bytes, including provenance.
- Assert the exact file allowlist, public repository metadata, aligned package
  and catalog versions, canonical HTTPS MCP URL, absence of headers and
  credentials, absence of private code/docs/evaluations, and valid per-file
  SHA-256 provenance.
- Run `pnpm plugins:check`, focused builder tests, formatting, architecture,
  MCP parity, lint, typecheck, and the relevant root gates.
- Strictly validate the generated Claude catalog, then create the public
  repository from the exact merged private source and verify its visibility,
  default branch, commit, version tag, and clean-clone byte hashes.
- From an isolated Claude profile, add the public `owner/repo`, install the
  exact tag, verify four skills and the canonical remote server, exercise
  disable, enable, update, uninstall, reinstall, and marketplace removal, and
  leave the profile empty.
- Do not claim Anthropic submission, approval, publication, OAuth, authenticated
  tools, refresh, revocation, or protected-production success until each later
  gate is exercised and recorded separately.

## 2026-08-25 Cursor public distribution source

Status: Accepted implementation brief

Reviewed: 2026-08-25

### User outcome, frequency, and insertion point

A Cursor user or reviewer can inspect and locally load the exact portable
Uredan Agent Plugin without access to the private application monorepo.
Publishing a source snapshot is occasional release work; Marketplace install,
update, disable, and removal remain Cursor-owned actions. The package adds no
step, control, destination, or focus change to Uredan.

Success means the public repository contains only the portable manifest, the
Streamable HTTP MCP declaration, four shared workflow instructions, the public
icon, public lifecycle instructions, and machine-readable provenance. It must
not expose the Claude or OpenAI adapters, evaluations, private application code,
internal operations documentation, credentials, owner data, production data,
or project-specific Cursor configuration. Public visibility, an accepted
open-source license, Cursor submission, review, publication, OAuth, and
authenticated tools remain separate evidence states.

### Current pattern evidence

Reviewed from current official documentation on 2026-08-25:

- [Cursor's plugin reference](https://cursor.com/docs/reference/plugins)
  accepts Agent Plugins with `plugin.json` at the repository root, `skills/`,
  and `mcp.json`, requires public Git source for submission, and does not require
  a `.cursor-plugin/plugin.json` adapter for a conforming portable package.
- [Cursor plugin installation and management](https://cursor.com/docs/plugins)
  keeps project and user installation scopes distinct, manages installed skills
  and MCP servers in Customize, and states that every public Marketplace plugin
  must be open source and every update is reviewed.
- [Claude marketplace distribution](https://code.claude.com/docs/en/plugin-marketplaces)
  uses a different catalog root and update mechanism. This revalidates separate
  generated repositories while preserving one canonical versioned package.

The Uredan organization has no existing public repository or accepted license
convention, and the canonical private repository declares no license. Public
visibility can therefore proceed under the owner's explicit repository
authorization, but selecting and granting an open-source license is a separate
legal product decision and cannot be inferred by the builder.

### Options and decision

1. Make the canonical Uredan monorepo public. Rejected because the submitted
   plugin does not require private product or operations source.
2. Commit `.cursor/mcp.json` to Uredan or consumer projects. Rejected because it
   omits the skills, creates project precedence, and puts account setup in the
   wrong repository.
3. Add a `.cursor-plugin/plugin.json` wrapper. Rejected because the current
   Cursor host loads the existing Agent Plugins 1.0 root directly and Uredan has
   no Cursor-only component.
4. Hand-copy a public portable package. Rejected because version, skills, MCP
   URL, and safety instructions could drift from the canonical release unit.
5. Extend the deterministic allowlisted builder with a separate
   `uredan-cursor-plugin` target. Selected because reviewers receive the exact
   minimal portable root while maintainers retain one editing authority and
   per-vendor release evidence.

### Recommended integration and step delta

The private monorepo remains authoritative. The Cursor target takes an explicit
clean 40-character source commit and a new output directory, copies only
`plugin.json`, `mcp.json`, four `SKILL.md` files, the public icon, and public
instructions, rewrites repository metadata, and emits deterministic per-file
SHA-256 provenance. It reuses the Claude target's refusal of unexpected files,
symlinks, private-source references outside provenance, credential-shaped
content, identity-shaped UUIDs, version drift, and hash drift.

The public README distinguishes a complete plugin from the existing MCP-only
install link, states the current OAuth rollout limitation, and documents local
development loading, update/removal, grant revocation, source integrity,
support, privacy, and terms. It does not claim a Marketplace listing or an
open-source license. A license must be added only after the owner accepts its
exact terms; submission remains blocked until then even if the GitHub
repository is public.

Before and after, Uredan's browser step delta is zero. Cursor users choose a
scope in Cursor, approve the effective remote server, and complete browser OAuth
only after the protected scope gate is available. Plugin disable/removal,
personal or team configuration removal, Uredan grant revocation, runtime
feature-off, Marketplace delisting, and public-repository availability remain
distinct controls.

### State, responsive, accessibility, and safety contract

- Loading, install progress, repository failure, narrow layout, keyboard,
  touch, focus, reduced motion, and 200% zoom are Cursor- and GitHub-owned. The
  source uses concise wrapping text, the existing square icon, and no Cursor
  logo or new Uredan visual treatment.
- A clone or local-load failure changes no Uredan data. A package or direct MCP
  fallback that reaches approval-required or authentication-required has not
  proved OAuth or tool access.
- No generated file may contain an MCP header, token, secret, owner ID, client
  ID, environment value, project path, private application code, or submission
  evaluation. The remote server is exactly the canonical HTTPS resource.
- Read-only entitlement, cancellation, disabled server, stale metadata,
  provider failure, feature-off, and OAuth scope rejection retain the existing
  server-authoritative behavior.
- A version update requires aligned canonical metadata, an exact generated
  commit and tag, Cursor re-index/review, and fresh-profile verification. One
  surface's success never proves IDE, CLI, Agent Window, or Cloud Agent parity.
- Removing the plugin or configuration stops local loading; Uredan Settings
  revokes its grant; runtime feature-off stops the server. None deletes tasks or
  substitutes for another control.

### Whole-journey verification plan

- Build the Cursor target twice from one exact source commit and require
  byte-identical trees and provenance.
- Assert the closed minimal allowlist, aligned version, public repository
  metadata, canonical header-free MCP URL, absence of private/vendor adapter
  files, absence of credentials and identity data, and valid SHA-256 hashes.
- Run focused builder tests, `pnpm plugins:check`, portable discovery,
  formatting, architecture, MCP parity, lint, typecheck, and relevant root
  tests.
- Create the public repository only from the exact merged canonical commit,
  then verify public visibility, default branch, commit, version tag, and every
  byte from a credential-free clean clone.
- Load the clean public source with an isolated Cursor Agent configuration,
  verify version `0.4.2`, the four skills, exact MCP resource, no project
  configuration, and clean disable/removal behavior without starting OAuth.
- Record the accepted license independently from vendor submission. Do not
  claim review, publication, OAuth, tools, IDE, CLI, Agent Window, or Cloud
  Agent success until each applicable gate has separate current evidence.

## 2026-08-25 MIT licensing decision

The owner explicitly selected the MIT License for both generated public plugin
repositories. Package `0.4.2` therefore adds one identical root `LICENSE` file
to the Claude and Cursor closed allowlists, includes it in deterministic
provenance, and updates the public instructions to link to the license. The
canonical private monorepo remains the editing authority; the license applies
to the allowlisted distributed plugin source, not to undistributed private
application or operations code.

This clears Cursor's source-license blocker only. Public visibility, license,
vendor submission, review, publication, OAuth configuration, authenticated
tool behavior, host-surface parity, rollback, and runtime deployment remain
separate evidence states. The standard Uredan planner journey and browser/MCP
capability contract do not change.

The resulting public `0.4.2` releases are:

- Claude commit `65555807a4a7c54a5b05132db7e425bcdc3c1360`;
- Cursor commit `e96b4bb026dc945f74d76bf7ed29d5db67782ad0`.

Both annotated `v0.4.2` tags resolve to those commits, both provenance records
identify canonical merge `79f74fcde3dc300a3c37fe1ddd69374a3a732cec`,
GitHub identifies both repositories as MIT, and credential-free clones passed
the exact allowlists. Isolated Claude Code and Cursor Agent checks loaded
version `0.4.2` without starting OAuth or invoking an MCP tool.

## 2026-08-29 standard OAuth and signed-permission compatibility correction

Status: Accepted implementation brief

Reviewed: 2026-08-29

### User outcome, frequency, and insertion point

An owner can connect ChatGPT, Codex, Claude, Cursor, or another conforming MCP
host without that host requesting WorkOS-unsupported custom OAuth scopes. Setup
and reconnect remain occasional, externally initiated actions. Connection
administration stays in the existing Settings **AI access** section, and the
Planner, Plan, Timeline, task detail, navigation, and ordinary daily flow gain
no step or control.

Success means the host requests standard OAuth scopes, the token is still bound
to the exact Uredan MCP resource and active client grant, and every tool call is
authorized from signed Uredan permissions plus canonical owner and entitlement
checks. A successful OAuth connection is not authority for every tool: missing
permissions produce a bounded domain denial without triggering an OAuth retry
for a custom scope the provider cannot grant.

### Current-pattern and external evidence

The authenticated production Settings journey was inspected on 2026-08-29. It
already provides endpoint copy, setup guidance, connection status, and
revocation without interrupting planning. After an approved ChatGPT reconnect,
WorkOS completed the browser redirect and the host sent a bearer token for the
exact `/mcp` audience, but Uredan rejected the provider authorization lookup.
The same owner then saw no connected AI clients because WorkOS returned an
active authorization without the exact `oauth_resource` inventory value.

Current WorkOS guidance was revalidated on 2026-08-29:

- [MCP authorization](https://workos.com/docs/authkit/mcp) advertises standard
  authorization-server scopes and permits minimal protected-resource metadata.
- [Roles and permissions](https://workos.com/docs/authkit/roles-and-permissions)
  exposes assigned permissions in a signed token claim for resource-server
  enforcement.
- [JWT templates](https://workos.com/docs/authkit/jwt-templates) can add a
  namespaced signed permission claim when an environment needs an explicit MCP
  token projection.
- [JWT templates for Connect](https://workos.com/changelog/jwt-templates-in-connect-for-mcp-and-oauth-apps)
  confirms that the same template mechanism applies to Connect, MCP, and OAuth
  applications.

WorkOS support separately confirmed that dynamic DCR/CIMD clients cannot
currently select custom permissions as OAuth scopes. The supported route is to
request standard OAuth scopes and enforce tool access from roles and
permissions at the resource server.

### Options and decision

1. Keep advertising all Uredan permissions as OAuth scopes. Rejected because
   dynamic hosts fail with `invalid_scope` before Uredan can authorize a tool.
2. Treat a standard OAuth grant as all Uredan permissions. Rejected because
   authentication alone would silently become task write and delete authority.
3. Create a separate preconfigured OAuth application for every host. Retained
   only when a fixed callback or host policy requires it; rejected as the
   general solution because it limits compatible integrations and repeats
   configuration.
4. Request standard `openid` and `offline_access`, accept only an exact-resource
   access token and unambiguous active client grant, and derive tool authority
   from signed WorkOS permissions. Selected because it preserves one canonical
   server while keeping authentication, permission, entitlement, and application
   authorization as separate fail-closed checks.

An existing provider grant containing explicit Uredan capability scopes remains
compatible and acts as an upper bound. A resource-less authorization inventory
record is accepted only for the signed client ID after exact audience
verification, when no exact-resource record exists and exactly one such record
is active. A grant naming a different resource never matches.

### Recommended integration and standard-flow delta

Protected-resource metadata and per-tool OAuth descriptors advertise only
standard scopes accepted by WorkOS. Uredan capability names remain stable in
the capability registries and tool-specific Uredan metadata, but are described
as resource-server permissions rather than OAuth consent scopes. Missing or
invalid credentials return a standard `openid` authentication challenge;
insufficient Uredan permission returns a domain error without a reconnect
challenge.

Settings includes both exact-resource and WorkOS resource-less Uredan grants so
the existing connected-client row and revoke action recover. No text, layout,
focus order, route, modal, icon, theme token, shared UI primitive, or Storybook
surface changes. The browser step delta is zero before and after; the external
host's previously failing authorization step becomes a successful standard
OAuth connection when its signed permission configuration is present.

### State, responsive, accessibility, privacy, and safety contract

- Loading, empty, provider-error, and revoke states remain the existing Settings
  states. A resource-less active grant is displayed and revoked through the same
  row; ambiguous provider state fails closed and is not presented as connected.
- Desktop, 375 px narrow layout, keyboard traversal, touch targets, focus,
  reduced motion, 200% zoom, and screen-reader behavior are unchanged because
  no component or content changes.
- Missing, empty, unknown, or conflicting signed permissions fail before local
  grant creation. An explicit provider capability grant may narrow, never widen,
  signed permissions.
- Tool permission denial exposes no task existence or provider detail and does
  not advertise an unusable custom OAuth scope. Exact issuer, audience,
  expiration, client, owner, provider-active state, local revocation, rate
  limits, audit, and entitlement checks remain mandatory.
- Tokens, claims, permission lists tied to a person, OAuth codes, provider
  responses, task IDs/content, prompts, arguments/results, and user identity do
  not enter telemetry, checked-in configuration, screenshots, or fixtures.
- Runtime feature-off remains the immediate rollback. It disables the endpoint
  and Settings guidance without deleting grants or user data.

### Whole-journey verification plan

- Unit-test standard protected-resource and per-tool OAuth metadata while
  retaining every registry permission and application-level requirement.
- Verify signed generic and namespaced permission claims, their intersection,
  unknown/empty/missing claims, explicit-scope upper bounds, local grants, and
  safe authentication versus permission failures.
- Verify exact-resource preference, the single resource-less fallback,
  different-resource rejection, ambiguity rejection, Settings listing, and
  revocation targeting.
- Run MCP, architecture, environment, plugin, formatting, lint, typecheck,
  focused app tests, and production-readiness audit coverage on Node 22.
- After protected deployment, use a freshly confirmed reconnect action in each
  host, verify discovery and a read, then one controlled non-destructive write.
  Separately test refresh, revocation, reconnect, insufficient permission,
  provider outage, feature-off, and content-free production telemetry.
- Keep merge, deployment, WorkOS permission configuration, live host proof, and
  public marketplace publication as separate evidence. Publication remains out
  of scope without explicit approval.

## 2026-08-29 Google-data consent and external-client verification pause

Status: Accepted fail-closed rollout correction

Reviewed: 2026-08-29

### User outcome, current journey, and evidence

Google Calendar data does not leave Uredan through an external AI client while
its exact client-level consent and provider data-use boundary are unproven. The
ordinary Planner, Plan, Timeline, Calendar connection, and explicit
event-to-task journeys remain available and gain no step. The existing MCP
feature-off state removes **AI access** guidance from Settings and makes the
remote endpoint unavailable; it is an occasional integration pause, not a new
daily-planning interaction.

The signed-permission correction above was re-audited against the deployed
authorization shape. Dynamic clients request only standard identity scopes,
while Uredan capabilities come from WorkOS role permissions projected into the
token. Those role permissions are owner-wide, not a separate consent decision
for each client. The current Settings sentence saying that each client asks for
the listed Uredan permissions during OAuth is therefore not proven. An enabled
client could also use an account tier or privacy setting that permits provider
training, and Uredan neither selects nor observes that tier. A policy sentence
cannot enforce a third party's model-training behavior.

This is a narrow rollback of the exact existing MCP journey, so the current
external-client research above remains the relevant product evidence. No new
competitive workflow study would change the safest insertion point: the
existing fail-closed `UREDAN_MCP_ENABLED` boundary.

### Options and decision

1. Leave MCP Calendar access enabled and rely on policy text prohibiting client
   retention or training. Rejected because Uredan cannot enforce that promise
   for an arbitrary user-selected host, plan, workspace policy, or model.
2. Remove only Calendar permissions from the current WorkOS role. Rejected as
   the immediate recovery because it still would not establish per-client
   consent, would depend on mutable dashboard state, and has no repository-owned
   Calendar-specific rollout/readback contract.
3. Add a new Calendar-only MCP gate in this disclosure release. Rejected because
   it adds a second authorization configuration surface under time-sensitive
   review when the accepted global rollback already closes every external data
   path.
4. Set `UREDAN_MCP_ENABLED=false` in Production and keep every external client
   unavailable through Google verification, and pause the separate explicit
   assistant handoff actions under ADR 0033. Selected as the smallest complete,
   reversible, fail-closed control. Re-enabling requires a separately accepted
   per-client consent authority covering both Calendar projections and
   Google-derived fields copied into ordinary tasks, a durable lineage or
   exclusion rule through unlink/copy/derivation, and provider-plan controls
   that prove Google-derived data cannot train or improve a generalized or
   non-personalized model.

### State, responsive, accessibility, privacy, and rollback

Feature-off behavior is implemented and tested: Settings renders no AI access
or assistant-copy section, task menus/details omit **Copy for assistant** and
**Open in Codex**, their side-effect helpers fail before preparation or
transfer, and `/mcp` exposes no tools. Existing WorkOS authorizations and local
grant records are not deleted by the pause, so restoring or revoking a corrected
design remains possible; none can reach Uredan data while the endpoint is off.
Browser Calendar authorization, projections, dismissal, task capture,
reconnect, disconnect, cleanup, and ordinary provider-neutral task copy remain
separate and available.

The global pause is required rather than a Calendar-tool-only pause because a
task created from an event contains the copied title and planned date and, for a
timed event, planned start and duration in ordinary task fields. A client holding
`tasks:read` could otherwise receive those Google-derived values even without
`calendar:read`. Unlinking clears origin/source/event association without
clearing copied fields; disconnecting Calendar leaves the task and its
origin/source link intact; and duplicating it keeps ordinary copied
title/date/duration fields while dropping origin and planned start.

No new component, copy surface, focus transition, layout, touch target, motion,
empty state, error state, or destructive action is introduced. At 375 px,
desktop widths, keyboard, touch, screen reader, reduced motion, read-only, and
offline states, the already-tested MCP-disabled Settings result remains the
authority. The rollback is a protected release with the same global flag; a
configuration update without deployment is not live evidence.

### Whole-journey verification plan

- update the public privacy notice so it does not claim current external-client
  Calendar transfer or per-client Calendar consent;
- run MCP, architecture, environment, plugin, formatting, lint, typecheck,
  focused app/web tests, and production builds on Node 22;
- promote the exact reviewed commit through the protected release after both
  `UREDAN_MCP_ENABLED=false` and the separate built-in-suggestion flag are in
  the Production environment;
- verify anonymous production `/mcp` and protected-resource discovery are
  unavailable, authenticated Settings omits AI access, and existing clients
  cannot list or call tools;
- verify authenticated task menus/details omit **Copy for assistant** and
  **Open in Codex**, assistant-copy Settings are absent, side-effect helpers fail
  closed, and ordinary task copy remains available;
- verify public **/ai** and Support present the unavailable state without a
  Settings setup action or active connection instructions;
- verify the authenticated Production payload still reports Calendar enabled,
  Calendar remains usable inside Uredan, and built-in suggestions report
  disabled; and
- keep the Google reply, MCP reconnection, permission-role changes, and any
  future re-enable action separate until their exact evidence and confirmation
  gates pass.

## 2026-08-30 protected ChatGPT/Codex owner-cohort validation

Status: Accepted narrow superseding rollout brief

Reviewed: 2026-08-30

### Outcome, frequency, and insertion point

The approved production owner can reconnect ChatGPT and later validate Codex
without reopening MCP to every Uredan owner or every client provider. Connection
setup remains an occasional, externally initiated action. The only browser
insertion point is the existing Settings **AI access** section; Planner, Plan,
Timeline, task detail, navigation, and the standard daily flow gain no step.

The protected ChatGPT account's **Improve the model for everyone** control was
inspected in current Data Controls and verified off account-wide before this
implementation. The production WorkOS Member role was separately read back with
the eight canonical Uredan permissions. Those are distinct controls: the first
bounds the approved host account's training setting, while the second supplies
signed resource-server authority.

### Current pattern and external evidence

The exact Uredan Settings journey, feature-off state, WorkOS standard-scope
limitation, signed-permission fallback, and ChatGPT/Codex OAuth path were already
traced in the preceding August 25-29 briefs. WorkOS support confirmed that
dynamic DCR/CIMD clients cannot selectively request custom permissions as OAuth
scopes and recommended standard scopes plus role/permission enforcement at the
resource server. The current ChatGPT account exposes one account-wide model-
improvement control rather than a per-plugin control. Revalidation therefore
does not justify a global or label-based host allowlist.

### Options and decision

1. Restore MCP globally after turning off one ChatGPT account control. Rejected
   because other owners and providers would not inherit that account setting.
2. Trust the client display name as a ChatGPT/Codex allowlist. Rejected because
   DCR client labels are display metadata, not a trustworthy authorization
   boundary.
3. Add a new recurring consent modal to ordinary planning. Rejected because the
   flow is occasional and already starts in the client and authenticated
   Settings; a recurring Planner step would not compensate for WorkOS's scope
   limitation.
4. Re-enable the existing transport only for a protected owner cohort, reuse
   the narrower Google verification cohort until a dedicated MCP cohort is
   configured, and require both cohorts when both exist. Selected because it
   preserves host-neutral server behavior while failing OAuth completion,
   bearer use, and Settings access closed for every non-cohort owner.

The selected owner explicitly accepts the complete role-derived permission set
for this validation. Settings names all eight permissions and explains that a
dynamic client cannot select a smaller subset. Only the approved ChatGPT/Codex
account is in scope. Claude, Cursor, generic hosts, public setup, marketplace
publication, built-in suggestions, **Copy for assistant**, and **Open in Codex**
remain unavailable.

### Responsive, accessibility, state, privacy, and rollback contract

- The existing responsive card, focus order, endpoint copy, loading, empty,
  error, read-only, disconnect confirmation, touch targets, and narrow layout
  remain unchanged. The permission grid adds two missing entries and continues
  to wrap at the existing breakpoint.
- Available cohort owners see the endpoint, eight permissions, the protected-
  validation notice, and connected clients. Non-cohort owners see no AI access
  navigation or section and receive a content-free not-found response from
  connection administration.
- A malformed, missing, duplicate, oversized, or disjoint Production cohort
  makes MCP configuration unavailable. A valid non-cohort token is rejected
  before provider authorization lookup, and the bounded telemetry reason
  contains no owner, email, client, grant, token, or task content.
- Settings derives displayed effective permissions from the verified local
  grant after a standard-scope client initializes. Before first use, a provider
  authorization with only standard scopes does not fabricate Uredan authority.
- Disconnect remains the destructive boundary for a client grant and retains
  its existing confirmation and focus restoration. This change adds no new
  destructive action.
- Rollback sets `UREDAN_MCP_ENABLED=false`. Removing both accepted cohort
  sources while the flag is on also fails Production closed. Existing grant and
  audit rows remain for revocation or a forward fix.

### Whole-journey verification plan

- Cover cohort parsing, Google-cohort bridge, intersection, missing/disjoint
  fail-closed behavior, OAuth-completion denial, bearer denial before provider
  lookup, Settings visibility, standard-scope connection display, and all eight
  permission labels in automated tests.
- Run formatting, architecture, environment, MCP, recovery, lint, typecheck,
  focused app/web/package tests, plugin checks, and product builds on Node 22.
- Promote the exact tested merge through the protected release after the
  sensitive existing Google cohort is present and `UREDAN_MCP_ENABLED=true` is
  configured. Verify public metadata and unauthenticated challenge behavior,
  exact deployment SHA, the protected authenticated Settings state, and
  content-free logs.
- Reconnect ChatGPT only after live readback is green. Record connection and
  tool discovery separately from any later read, write, refresh, revocation, or
  Codex proof. Do not close #475 until its complete host matrix passes.
- Keep Google approval, nonproduction proof, other-host validation, public
  publication, and cohort removal as separate gates.

## 2026-09-01 Google approval follow-up

Google approved Uredan's read-only Calendar data-access review on August 31, 2026. The current owner role contains nine canonical Uredan permissions; earlier
eight-permission snapshots above are historical evidence from their recorded
review dates. This
completes the external Calendar review gate recorded above, but it does not
change the protected MCP journey or its standard-flow step count. Production
MCP remains limited to the approved ChatGPT/Codex owner cohort with account-wide
model improvement off. Public setup, Claude, Cursor, generic hosts, marketplace
publication, **Copy for assistant**, and **Open in Codex** remain unavailable
until their separate consent, durable-lineage, provider-policy, host-
conformance, and protected-release evidence is accepted.

The current protected-cohort implementation and the existing host research were
revalidated because no interaction is being added, moved, or renamed. Before
the Calendar cohort is removed for global Calendar availability, Production
must carry the same protected owners in the dedicated
`UREDAN_MCP_ROLLOUT_OWNER_IDS` variable so Calendar approval cannot widen or
disable MCP accidentally. At 375 px through desktop widths, keyboard, touch,
focus, loading, empty, error, read-only, offline, destructive disconnect, and
rollback behavior remains the accepted protected-validation contract above.
Whole-journey verification requires hosted configuration audit, an exact-SHA
protected release, authenticated cohort and non-cohort readback, endpoint and
Settings checks, content-free logs, and rollback proof; factual public copy is
verified separately and is not runtime authorization evidence.
