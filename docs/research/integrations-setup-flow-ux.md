# Minimum-step Integrations setup flow UX impact

Status: implementation-ready UX contract and tested prototype

Last reviewed: 2026-08-27

Decision: [ADR 0040](../adr/0040-bounded-provider-integration-platform.md)

Issue: [#213](https://github.com/uredan-app/uredan/issues/213)

## User outcome and frequency

An authenticated Uredan owner can connect the external accounts that matter to
their planning, understand the exact benefit and access before leaving Uredan,
accept a safe recommended configuration, and later manage each account without
switching the whole product into a work or personal mode.

Connection, permission, resource selection, pause, reconnect, and disconnect
are occasional account-administration actions. Ordinary task capture, planning,
completion, navigation, AI access, import, and offline work remain more frequent
and gain no required integration step.

Success means:

- setup stays on canonical **Settings -> Integrations** and is grouped by the
  outcome the owner wants: **Calendars**, **Task and work sources**, **Capture**,
  **AI and automation**, and **Import and export**;
- a first account uses **Connect -> provider-owned account choice and consent ->
  one resource confirmation only when genuinely ambiguous -> done**;
- the standard safe-default path asks for one Uredan decision, **Connect**, in
  addition to provider-owned consent, while the ambiguous path asks for no more
  than one additional resource-selection decision;
- a later account uses **Add another account** plus the provider-owned chooser
  and consent, with no Uredan nickname, account-type, or global-switcher form;
- a stable provider issuer/tenant plus immutable subject is the account
  authority, while a verified email, login, or workspace label is the complete
  human-readable identity;
- recommended defaults are active on return and advanced controls stay inline
  and closed until requested;
- every account can be configured, paused, reconnected, or disconnected without
  changing another account; and
- healthy state stays quiet while one actionable problem appears once at the
  smallest account, resource, or permission scope.

The result is a UX contract and prototype. It does not add a provider,
credential, permission, live callback, persistence schema, or production route.

## Existing journey and regression surface

The authenticated account menu opens Settings at Profile. A direct link can
open `/settings/integrations`; otherwise the owner chooses **Integrations** once
from the persistent Settings sidebar or compact selector. The Settings heading,
navigation, authenticated shell, and mobile product navigation remain mounted
while only the selected section changes.

The current Google Calendar surface is the strongest functional prototype. It
already:

- explains **Show events beside your tasks. Uredan cannot change Google
  Calendar.** before handoff;
- supports zero, one, and many independently authorized accounts;
- places **Add another account** before optional calendar preferences;
- enables a primary-calendar default and keeps other calendars optional;
- scopes retry, reconnect, calendar configuration, and disconnect to the
  selected account;
- returns focus after callback cancellation, reconnect failure, and account
  removal;
- keeps one account usable when another is stale; and
- covers long labels, 375 px, 200% zoom, keyboard interaction, rollback, and
  destructive confirmation in focused tests.

The current GitHub Settings surface proves provider-owned installation,
independent account data, reconnect, refresh, repository-installation state,
and per-account disconnect, but its presentation is older: **Connect GitHub**
is always in the provider header, repeated accounts expose several peer actions,
healthy accounts say **Connected**, and callback outcomes use global
notifications. Implementation should converge GitHub on this contract rather
than copying those differences into a generic component.

### Current step baseline and regression surface

| Journey                                      | Current or accepted baseline                                                   | Contract after implementation                                        | Standard-flow delta                                              |
| -------------------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Open Integrations                            | Account menu -> Settings -> Integrations, or direct route                      | Unchanged                                                            | 0                                                                |
| Create, plan, edit, or complete a local task | Existing Planner, Braindump, Tasks, Quick Add, and details actions             | Unchanged                                                            | 0                                                                |
| Use AI access                                | Existing canonical `/settings/ai-access` journey when enabled                  | Unchanged; no setup control is copied into a provider card           | 0                                                                |
| Import tasks                                 | Existing canonical `/tasks/import` Choose -> Preview -> Commit journey         | Unchanged; one-time import is not represented as a connected account | 0                                                                |
| First safe-default account                   | Connect -> provider consent -> primary/safe default -> return                  | Same                                                                 | New occasional setup; one Uredan decision plus provider consent  |
| First ambiguous account                      | Connect -> provider consent -> choose the required resource scope -> done      | Same, with one bounded inline submission                             | New occasional setup; two Uredan decisions plus provider consent |
| Later account                                | Add another account -> provider chooser/consent -> safe default                | Same                                                                 | One Uredan decision plus provider consent                        |
| Configure                                    | Choose account when several -> open advanced configuration -> change exact row | Same inline account section                                          | 0 additional page or modal steps                                 |
| Pause or resume                              | Direct account-scoped action                                                   | Same                                                                 | 0                                                                |
| Reconnect                                    | Reconnect affected account -> provider chooser/consent -> return               | Same; wrong subject cannot replace the account                       | 0                                                                |
| Disconnect                                   | Account action -> named confirmation                                           | Same                                                                 | 0                                                                |

The adjacent regression surface is Settings route order and persistence; Google
Calendar and GitHub setup; provider flags and cleanup; ordinary task creation;
Planner navigation and Timeline; AI access; import; account deletion; offline
and read-only behavior; provider-side cancellation; callback replay; and
browser/MCP capability parity when implementation later changes authenticated
behavior.

## Current pattern evidence

### Uredan evidence

The current code, focused browser tests, accepted integration brief, and accepted
Calendar/GitHub ADRs were reviewed on 2026-08-27. The Google Calendar Settings
surface was exercised locally at desktop, keyboard-only focus-return paths,
375 px, and a 200% zoom-equivalent CSS viewport. The Storybook prototype below
then exercised the provider-neutral flow without contacting Google or storing a
credential.

- [Current Calendar Settings composition](../../apps/app/src/app/settings/calendar-integrations-section.tsx)
- [Current Calendar whole-journey browser coverage](../../apps/app/e2e/calendar-integrations.spec.ts)
- [Interactive provider-neutral prototype](../../packages/ui/src/components/integrations-setup-flow-prototype.stories.tsx), story title
  `Research/IntegrationsSetupFlowPrototype`
- [Accepted provider-neutral platform brief](./integrations-ux.md)

### External product evidence

Reviewed 2026-08-27 from current official documentation. No external app was
installed or authorized: a live install would change provider state, require an
account/admin choice, and add no evidence beyond the provider-owned screens
documented by their authors.

| Product | Current official evidence                                                                                                                                                                                                                                                                                                                                                                            | Applicable lesson                                                                                                                                                                                                   | Rejected part                                                                                                                                                                  |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Linear  | [GitHub setup](https://linear.app/docs/github) starts in Settings, hands organization and repository selection to GitHub, repeats the same flow for another organization, and keeps personal account connection separate.                                                                                                                                                                            | Keep setup in Settings, repeat one provider-owned add flow, and ask for repository scope only where the provider requires it.                                                                                       | Linear's broad write/code permissions, organization-level workflow automation, and separate personal/organization model do not match Uredan's read-only work-source authority. |
| GitHub  | [Third-party GitHub App installation](https://docs.github.com/en/apps/using-github-apps/installing-a-github-app-from-a-third-party) lets the user choose a personal or organization account, choose all or selected repositories only when repository permission exists, review exact permissions, and install or request administrator approval. The same app may be installed on several accounts. | Prefer the provider-owned account chooser, preserve provider-owned admin approval and partial installation as distinct states, and do not recreate repository selection in Uredan unless a later ambiguity remains. | Do not label a pending install as connected or ask Uredan to choose an organization before GitHub knows what the user may access.                                              |
| Notion  | [Connections management](https://www.notion.com/en-gb/help/add-and-manage-connections-with-the-api) groups capabilities by app in Settings, uses provider OAuth for workspace choice, and asks for page access only where resource scope is required.                                                                                                                                                | One provider entry should own its capabilities; resource access is progressive and scoped, not a mandatory nickname/setup wizard.                                                                                   | A permanent catalogue and page-level connection commands would create discovery and workflow surfaces outside Uredan's accepted bounded provider registry.                     |
| Slack   | [App installation](https://slack.com/help/articles/202035138-Add-apps-to-your-Slack-workspace) and [app requests](https://slack.com/help/articles/360024269514-Manage-app-requests-for-your-workspace) distinguish install, member account connection, admin approval, optional scopes, and later scope-change approval.                                                                             | Missing administrator permission and permission escalation are states of one attempted connection, not generic failures. Existing access remains usable when a later optional permission is not approved.           | Slack's workspace-wide app directory and approval administration are team-product surfaces and do not belong in single-user Uredan.                                            |

These products agree on the material pattern: the host explains the benefit,
the provider owns account and permission choice, ambiguous resource scope is
asked only when necessary, and later accounts repeat the same flow. None
justifies a Uredan nickname form, global active-account switcher, generic setup
wizard, or automatic task import.

## Options and rejected alternatives

1. **Flat provider catalogue ordered by protocol or vendor.** Rejected because
   it makes a person know whether their outcome is OAuth, webhook, API, MCP, or
   import before finding the relevant setup. Provider capability is not a user
   outcome.
2. **Five outcome tabs or a category picker before seeing providers.** Rejected
   because it adds an interaction to every visit, hides account health, and is
   unnecessary for the bounded registry. Semantic section headings are enough.
3. **A setup wizard or Uredan-owned consent modal.** Rejected because it adds
   host decisions around a provider-owned interruption, duplicates provider
   permission copy, makes cancellation recovery harder, and turns recommended
   defaults into required steps.
4. **A global work/personal account switcher.** Rejected because it makes one
   account selection alter unrelated providers, resources, Planner context, and
   failure state. Accounts must coexist.
5. **A separate Connected accounts card plus provider configuration.** Rejected
   because the same identity, health, actions, and resources would be repeated
   in two places.
6. **Outcome groups with one provider group, repeated account sections,
   provider-owned handoff, safe defaults, and inline advanced configuration.**
   Selected because it adds no navigation destination or normal-flow step,
   keeps every problem local, and reuses the proven Calendar interaction.

## Recommended integration and before/after steps

### Information hierarchy

Render the five outcome groups in this fixed order when they contain a
registered provider or canonical journey relevant to the route:

1. **Calendars** — read-only event projection and explicitly accepted calendar
   capabilities.
2. **Task and work sources** — selected external work observed in Available
   work and explicitly captured as linked tasks.
3. **Capture** — fixed provider-side or selected-item capture capabilities that
   do not fit a work-source projection.
4. **AI and automation** — registered clients and fixed capabilities accepted
   by ADR; never an arbitrary rule builder.
5. **Import and export** — canonical one-time journeys, never account cards or a
   claim of ongoing sync.

The taxonomy does not relocate a canonical journey. MCP client administration
remains `/settings/ai-access`, and task import remains `/tasks/import`. If the
Integrations route needs to expose either outcome, use one ordinary link to the
canonical destination; do not copy its fields, permission controls, or commit
actions. Empty categories are omitted instead of rendering five empty cards.
Their relative order remains stable as providers are enabled.

A provider appears once, under its primary user outcome. Its visible summary
may name other supported outcomes and links to their canonical configuration
inside the same provider group. Do not duplicate one provider under several
headings. The provider mark appears once beside the provider name and never as
an account avatar or health color.

### First account

1. The provider group explains the exact outcome and access before handoff.
   Example: **Show events beside your tasks. Uredan reads your calendar list
   and events and cannot change Google Calendar.**
2. The owner activates **Connect _Provider_**. This is Uredan decision U1.
3. Keep the provider group and every confirmed account mounted in a
   **Connecting…** state. Open the provider's chooser/consent synchronously from
   that activation. Prefer a same-tab redirect when the provider supports it;
   do not require a popup merely to keep Settings visible.
4. The provider owns account selection, consent, installation, and any provider
   administrator request. Those provider screens are not counted as Uredan
   decisions.
5. On a valid callback, use the stable provider subject and verified label. If
   one accepted safe default exists, create the account section, enable that
   default, announce the outcome, and focus the new account heading. Setup is
   done.
6. Only when ambiguity or least privilege prevents a safe default, focus one
   inline resource section immediately after callback. The owner submits the
   required resource set once; this is Uredan decision U2. Do not ask for a
   nickname, account type, capability tour, notification choice, or review of
   already accepted provider consent.

The recommended default is visible inside the collapsed account summary, for
example **Primary calendar enabled**. **Configure** progressively discloses
other resources and capability directions after connection. Finishing setup
never requires opening it.

### Later account

After one account exists, replace the first-connect action with **Add another
account** in the same provider group before the repeated account sections. The
action is U1 and repeats the same provider chooser/consent. Provider state
determines the new immutable subject; Uredan never asks whether it is work or
personal and never replaces an existing account merely because labels match.

A valid new subject focuses the new account heading. A callback for an already
connected subject adds nothing, announces **This account is already connected**,
and focuses that existing heading. One account's cancellation, admin wait,
partial install, or failure does not change the others.

### Configure, manage, pause, reconnect, and disconnect

- Render every account as a semantic section headed by its full verified label.
  A long label wraps in the section and may truncate only inside a constrained
  account chooser, where its complete accessible name remains.
- When one account exists, show its section directly. When several exist,
  repeated sections are the default. If provider resources make the page too
  dense, a desktop account list and mobile labelled Select may choose one detail
  section, but this is local presentation and never a global account mode.
- **Configure** opens inline advanced resources and named capability directions.
  Safe defaults are first. Changed rows save independently; failure restores
  only the last confirmed row, retains focus, and shows one inline retry.
- **Pause** and **Resume** are direct, reversible account-scoped actions. Pausing
  stops future provider work, retains last-confirmed data where allowed, and
  never disconnects, unlinks, or changes another account.
- **Reconnect** returns through the provider chooser for the expected immutable
  subject. A different subject cannot replace it; show the wrong-account error
  beside Reconnect and return focus there. The person may separately use **Add
  another account** for that different subject.
- **Disconnect account** uses one named confirmation because it interrupts an
  external connection and removes local credentials/configuration. Copy names
  what stays: provider data, Uredan tasks, task links under their retention
  contract, and other accounts. Cancellation returns focus to the invoking
  action. Local-purge failure keeps the account confirmed and focuses Retry.
  Success focuses the next account, previous account, Add, Connect, then the
  provider heading. Unconfirmed remote revocation gets one validated manual
  provider-access action after local cleanup.

### Provider-owned popup or redirect behavior

- Open a popup only when the provider requires it and only synchronously from
  Connect, Add, Reconnect, or Review permission. If the browser blocks it, keep
  all state, put one inline explanation beside the initiator, focus a normal
  **Continue to _Provider_** link, and do not duplicate a toast.
- A same-tab redirect records an opaque, expiring, one-use handoff intent with
  the initiating action, expected connection for reconnect, safe return route,
  and CSRF/replay protection. It contains no owner ID, token, provider content,
  or trusted display label.
- Cancellation returns focus to Connect, Add, or the affected Reconnect/Review
  permission control. Network loss keeps the attempt retryable at that scope.
  A replayed callback is idempotent and focuses the already-created or existing
  account rather than creating a duplicate.
- Provider admin approval and partial installation are not cancellation or
  success. Preserve an account/attempt section with **Waiting for administrator
  approval** or the exact partial resource state and one provider-owned recovery
  link.

### Permission copy contract

Before every handoff, name the benefit first, then exact access and any external
mutation:

- **Calendar observe:** “Show events beside your tasks. Uredan reads your
  calendar list and events and cannot change your calendar.”
- **Work-source observe/capture:** “Turn issues and pull requests into tasks.
  Uredan reads the title, state, repository, and your relationship. It creates a
  Uredan task only when you choose Add and cannot change the provider item.”
- **Permission escalation:** “Publish the reviewed update to _destination_ from
  _account_. This permission lets Uredan create that external post after you
  confirm its content.”

Do not say **sync** when the capability only observes, do not say **read-only**
when one requested scope permits a write, and do not hide an external mutation
inside generic **Improve integration** copy.

## State, responsive, accessibility, and data contract

### Flow map and state contract

```mermaid
flowchart TD
  A[Available: no account] -->|Connect U1| H[Provider-owned chooser and consent]
  C[Connected account] -->|Add another account U1| H
  C -->|Reconnect or review permission| R[Provider-owned handoff for expected subject]
  H -->|Cancel, blocked, or network loss| F[Return to initiating action with one scoped recovery]
  H -->|Admin approval required or partial install| W[Keep attempt/account section and provider recovery]
  H -->|Duplicate subject| D[Focus existing account; add nothing]
  H -->|Valid subject and safe default| C
  H -->|Valid subject but ambiguous resources| Q[One inline resource submission U2]
  Q --> C
  R -->|Wrong subject| E[Keep account; focus Reconnect with inline error]
  R -->|Expected subject| C
  C -->|Configure| G[Inline advanced resources and capability directions]
  C -->|Pause| P[Paused; last-confirmed state retained]
  P -->|Resume| C
  C -->|Disconnect and confirm| X[Disconnected; focus deterministic fallback]
```

| State or edge                    | Required presentation and recovery                                                                                                                                        |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Available                        | Outcome/access copy, one Connect action, no empty account shell.                                                                                                          |
| Connecting                       | Keep confirmed content and geometry; pending belongs to the initiating action. Do not show a second Connect.                                                              |
| Connected                        | Verified label and confirmed configuration make state clear. Healthy state has no persistent success badge, toast, or activity indicator.                                 |
| Syncing                          | Keep last-confirmed resources usable and show quiet account-scoped progress text. No focus move.                                                                          |
| Paused                           | Name Paused, preserve retained data, expose Resume and Disconnect, and leave other accounts unchanged.                                                                    |
| Needs attention                  | One account-scoped explanation plus the smallest Reconnect/Retry action. Do not repeat a page banner or toast.                                                            |
| Permission required              | Name the unavailable benefit and exact additional permission; keep already approved capabilities usable.                                                                  |
| Unavailable/provider outage      | Disable Connect/Add/configuration/provider work, retain account cleanup and last-confirmed data, and do not remove the route while credentials exist.                     |
| Disconnected                     | Remove the account only after local cleanup succeeds, announce once, and focus the deterministic fallback. A manual remote-revocation action appears only when necessary. |
| OAuth/install cancellation       | Preserve every confirmed account, announce cancellation once inline, and focus Connect/Add/Reconnect.                                                                     |
| Popup blocked                    | Preserve state and focus a normal provider link beside the initiating action.                                                                                             |
| Duplicate callback or replay     | Idempotently focus the existing account; never render a duplicate or a generic error.                                                                                     |
| Wrong-account reconnect          | Preserve the original account and every credential; explain the mismatch beside Reconnect and focus it.                                                                   |
| Missing administrator permission | Keep a pending-request or unavailable account section with one provider-owned recovery; do not claim connection.                                                          |
| Partial installation             | Show confirmed resources and the exact missing scope/resource separately; never collapse the whole account into Failed.                                                   |
| Network loss                     | Keep confirmed state, preserve the attempt, and retry with the same one-use/idempotent intent as applicable.                                                              |
| Zero resources                   | Explain that the provider returned no selectable resource and offer Reconnect or provider management as the smallest valid recovery.                                      |
| One resource                     | Select the accepted safe resource without another form when provider semantics and least privilege make it unambiguous.                                                   |
| Many resources                   | Ask one bounded resource submission only when no safe default exists; recommended choices appear first.                                                                   |
| Revoked/downgraded permission    | Retain last-confirmed bounded data, mark only affected capabilities/resources, and request exact permission just in time.                                                 |
| Loading                          | Preserve provider and account geometry. Skeleton only unknown labels/rows; never replace Settings or confirmed accounts.                                                  |
| Empty                            | One plain explanation and one Connect action. Do not render an empty category when it has no registered entry.                                                            |
| Disabled                         | Keep the action label and associate the reason. Disconnect remains available when cleanup is safe.                                                                        |
| Read-only                        | Preserve accounts and provenance, pause provider/task mutations, and keep safe Disconnect.                                                                                |
| Offline                          | Preserve cached connection/provenance context; disable provider handoff and writes with one explanation. Local task work follows its existing contract.                   |
| Rollback                         | Restore only the failed optimistic row/account presentation; a late response cannot overwrite newer confirmed configuration.                                              |
| Destructive                      | Only per-account Disconnect uses a confirmation here. Unlink, task delete, provider-item mutation, account disconnect, and Uredan account deletion remain distinct.       |

### Responsive, input, and focus behavior

- At 375 px, provider copy, verified labels, resources, states, and actions wrap
  without document overflow. Provider/account sections stack; Connect and Add
  become full width; action rows wrap; no horizontal table or account tab strip
  is required.
- At 200% zoom, use the same single-column behavior before content collides.
  Do not hide health, permission consequence, or destructive copy in a tooltip.
- Every touch target is at least 44 x 44 px. Desktop compact actions may use the
  accepted 32 px visual tier. No action depends on hover, drag, or provider
  color.
- Tab order is provider heading -> Connect/Add -> account heading content ->
  Configure/recovery/Pause -> Disconnect -> advanced resources. Repeated
  account sections use headings; provider marks are decorative when text names
  the provider.
- External return moves focus only after the callback outcome is known. New or
  duplicate success focuses its account heading; cancellation/failure focuses
  the initiator; resource ambiguity focuses the resource heading; disconnect
  follows the deterministic fallback above.
- Screen-reader and high-contrast output includes provider, verified account
  label, benefit, authority, resource, actionable state, and action in text.
  Healthy meaning never relies on a green icon; provider identity never relies
  on its mark.
- Reduced motion makes any section disclosure or account transition immediate.
  A connecting indicator may update text but cannot loop visually under reduced
  motion. Integrations add no celebration or sound.

### Ownership and data boundary

The server-validated Neon session supplies the Uredan owner. Provider callback
state never accepts an owner ID or display label as authority. A connection is
identified by provider issuer/tenant and immutable subject; verified labels are
bounded presentation. Credentials, permissions, resource selections, health,
pause, reconnect, and cleanup are connection-scoped. Exact external resource
identity remains connection-independent under ADR 0040.

The provider is authoritative for consent, installation, resources, and
external state. Uredan is authoritative for its task lifecycle and local
presentation. Browser and MCP adapters call the same owner-scoped application
capability for any authenticated workflow; OAuth/install and connection
administration retain their accepted exemption. No prototype state authorizes
a manifest, persistence, route, or permission change.

Logs and telemetry use bounded provider kind, operation, state, and allowlisted
reason codes only. They exclude account labels, owner/provider subjects, OAuth
state, tokens, resource names, event/work content, raw errors, and callback
URLs.

## Prototype and tested flow evidence

The Storybook prototype is intentionally story-local: it composes current
primitives but is not exported as a production component. Its external-provider
fixture is visibly labelled and owns account choice/consent; Uredan resumes only
from the fixture's callback outcome.

Automated interaction stories cover:

- safe-default first connect and focus on the new account heading;
- one ambiguous resource submission and the same completion focus;
- Add another account plus independent Pause without changing the first account;
- disconnecting the first of two accounts and focusing the next;
- wrong-account reconnect without replacement and focus on Reconnect;
- connecting, syncing, paused, needs-attention, permission-required,
  unavailable, read-only, disconnected, long-label 375 px, and reduced-motion
  variants.

The prototype does not claim provider usability or consent wording beyond the
official provider evidence. Provider-specific implementation still requires a
real callback/accessibility check, cancellation, popup/redirect behavior,
administrator approval, app review, and staged live smoke.

### Reusable UI boundary before implementation

Implementation should first model these provider-neutral presentation
components in `@uredan/ui`, because Calendar and GitHub will be a second
production use:

- `IntegrationOutcomeGroup`: semantic outcome heading, description, and
  provider children; no business logic or category tab state.
- `IntegrationProviderGroup`: one provider identity, exact access copy,
  Connect/Add state, provider-level availability, and repeated account content.
- `IntegrationAccountSection`: verified-label heading, quiet confirmed summary,
  scoped status/action slots, and inline advanced disclosure.
- `IntegrationHealthMessage`: named smallest-scope state plus one recovery slot;
  it must not publish notifications itself.

Reuse existing `Button`, `Checkbox`, `Dialog`, `InlineError`, `Select`, provider
mark, focus-ring, and notification primitives. Provider callback, identity,
authorization, resource validation, and mutations stay in the application and
route adapters; shared UI accepts validated provider-neutral view data and
callbacks only.

Required colocated Storybook coverage for the production primitives is the
prototype matrix above plus disabled/loading/empty/error, keyboard cancellation,
disconnect failure/retry, 375 px, 200% zoom, long labels, high contrast, and
reduced motion. Interactive stories must assert focus return and that one
account's state does not change another.

## Verification plan

- Keep the prototype interaction stories green and run Storybook accessibility
  checks. Inspect safe-default, ambiguous-resource, many-account, unavailable,
  and long-label stories at 375 px and 1280 px in light/dark and reduced motion.
- Re-run current Calendar Settings coverage for zero/one/many accounts, long
  labels, callback cancellation, wrong-account reconnect, no resources,
  immediate-save rollback, disconnect cancel/failure/success, 375 px, 200% zoom,
  and no overflow. Add equivalent provider-neutral primitive coverage before
  replacing Calendar/GitHub composition.
- Add implementation tests for popup blocking, same-tab return, duplicate and
  replayed callback, missing administrator permission, partial install,
  provider outage, permission downgrade, read-only, offline, final-account
  removal, and one failing account among several.
- Count Uredan decisions from the initiating provider group. Safe-default first
  connect and Add another must remain U1 only; ambiguous resources may add U2.
  Record a product decision before shipping any U3.
- Re-run existing Settings route persistence, task creation, Planner navigation,
  AI access, import, offline, read-only, account deletion, and Calendar/GitHub
  whole journeys. Compare controls, focus, and standard-flow action counts with
  the baseline table; integration setup must add zero steps to each.
- Verify long labels, repeated headings, accessible names, 44 px touch targets,
  200% zoom, keyboard-only operation, screen-reader output, high contrast,
  reduced motion, error deduplication, and deterministic disappearing-section
  focus at 375 x 812, 768 x 1024, 1280 x 800, and 1440 x 900.
- For later authenticated capability work, verify browser/MCP parity and run
  `pnpm mcp:check`, architecture, formatting, lint, typecheck, focused tests,
  Storybook build/test, app build, and provider-specific staged release gates.
