# Deployment guide

## Hosting requirement

Uredan is intended to become a commercial SaaS. The current deployment runs on
Vercel Pro with free alpha access. Keep both projects on a plan that supports
the checked-in release workflow and the app's one-minute reminder schedule
before accepting payments, inviting a public paid cohort, or otherwise
launching commercially.

- Vercel plans: <https://vercel.com/docs/plans>
- Vercel Schedules: <https://vercel.com/docs/schedules>

## Commercial scope and cost ownership

The `uredan` Vercel team owns the commercial hosting boundary and must remain
on an active Pro or Enterprise plan. The team owner is also the billing owner;
the billing contact stays in Vercel and must not be copied into this repository.
Both `uredan-app` and `uredan-web` belong to that team. Personal/Hobby scopes
must not retain a public `uredan-*` or legacy `nunc` deployment.

Keep Vercel Spend Management enabled for the team. The billing owner owns the
configured spend amount and the default web/email notifications at 50%, 75%,
and 100% of that amount. Keep on-demand usage notifications enabled as well.
The current Analytics spend limit is USD 500; changing it or any team-wide
spend action must leave an entry in Vercel's billing activity. See
[Spend Management](https://vercel.com/docs/spend-management) and
[Notifications](https://vercel.com/docs/notifications).

Verify this contract before a paid launch and at least once per billing cycle:

1. Run `pnpm exec vercel project ls --scope uredan` and inspect both projects;
   their account must be the `uredan` team, their roots must remain
   `apps/app` and `apps/web`, and their runtime must remain Node 26.
2. Check every personal Vercel scope available to the owner and confirm that no
   public Uredan or Nunc deployment remains there.
3. In the team Billing settings, confirm the plan is active, the billing owner
   is current, Spend Management is enabled, and the Analytics spend limit is
   USD 500.
4. In the billing owner's notification settings, confirm web and email delivery
   remain enabled for Spend Management and on-demand usage notifications.

Never record the billing contact, payment details, notification destination,
or Vercel credentials in this repository or an issue.

## Vercel projects

Both product root layouts load `https://uier.io/toolbar.js` after hydration
when the browser origin matches their configured public URL. Use
`NEXT_PUBLIC_APP_URL` for the app and `NEXT_PUBLIC_WEB_URL` for the website.
Vercel deployment aliases skip the background review install. The app uses project `8WJzlra5SC8zR3J_vliGb`; the public
website uses `NeT04bGmMYI3zzkaEG5_L`. These are public project identifiers, not
credentials. The checked-in CSP allows UIER's exact HTTPS origin for the
embed/API/frame/style/font and `wss://uier.io` for realtime. UIER
screenshots use the exact deployed storage origin
`https://uierimages95586b273e.blob.core.windows.net` (image/API access), and
both products permit `blob:` preview images. UIER project
permissions remain independently enforced by UIER. The app profile menu can
open its toolbar without navigation; no environment configuration is needed.
Rollback reverts these embeds, the menu action, and their CSP sources together.

Create two Next.js projects from the same repository.

| Project      | Root directory | Runtime |
| ------------ | -------------- | ------- |
| `uredan-app` | `apps/app`     | Node 26 |
| `uredan-web` | `apps/web`     | Node 26 |

Keep source files outside each root directory available because both
applications consume workspace packages. Enable Corepack so the
`packageManager` pin in the root `package.json` controls installs.

[ADR 0058](./adr/0058-production-only-vercel-deployments.md) limits Vercel to
Production. Set **Preview Deployments** to disabled on both projects and keep
`apps/app/vercel.mjs` and `apps/web/vercel.json` restricted to Git deployments from `main`.
Keep the existing project IDs connected to `uredan-app/uredan`, with automatic
custom-production-domain assignment and affected-project deployment skipping
disabled. Each `main` commit produces an exact-SHA staged Production pair
without changing public traffic. The protected release controller promotes
that pair after migration and verification.

Pull-request CI compiles each affected product using synthetic configuration.
After reconnecting the Vercel GitHub App, check the project roots and Git
connection, verify that a feature branch creates no deployments, and confirm
that `main` produces both exact-SHA Production statuses.

### Service-worker build stamp and Skew Protection

`apps/app/next.config.ts` derives a service-worker build ID from platform values. It uses the
first valid one of `VERCEL_DEPLOYMENT_ID`, `VERCEL_GIT_COMMIT_SHA`, and `GITHUB_SHA`, and
falls back to `local`. These are not provisioned Uredan variables, so they are absent from
`.env.example` and the environment contract. `turbo.json` passes them to `@uredan/app#build`.

The ID is used in three places:

- it is inlined into the client;
- `/sw.js` returns it as `X-Uredan-Build`;
- the page registers the worker as `/sw.js?build=<id>`.

Each deploy therefore installs a new worker and a build-specific offline-shell cache. Open tabs
reload when idle. [docs/pwa.md](./pwa.md#update-behavior) describes the client behavior.

A staged ADR 0035 Production build keeps its deployment ID through promotion. A Vercel rollback
to an earlier deployment serves that deployment's ID again, so the worker follows the rollback
too.

Vercel Skew Protection was evaluated with this change and is recommended but not yet required:

- **Enable it in the `uredan-app` project settings** (Pro or Enterprise). Keep a maximum age of
  at least one day, and no longer than the project's deployment retention.
- **Do not hard-code `deploymentId`** in `next.config.ts`. With Skew Protection on, Vercel
  injects `NEXT_DEPLOYMENT_ID` at build time. Next.js then tags assets with `?dpl=`, sends
  `x-deployment-id` on client navigations, and hard-reloads on a mismatch. A different
  hard-coded value fails the build.
- **What it adds.** An old tab can still load lazy chunks and call Server Functions from its own
  deployment until it reloads. Without it, those requests reach the promoted deployment and can 404.
- **Production controller.** The ADR 0035 controller does not yet verify this setting. Treat it
  as project configuration until the controller does. The worker build stamp works with or
  without it.

### Function regions

#### User outcome and frequency

Every dynamic website and authenticated-app request should run in the same US
region as Uredan's production database so repeated backend calls do not cross
the Atlantic. This is deployment infrastructure used on every server-rendered
page, route-handler request, and server action; it does not add a product step
or control.

#### Existing journey and regression surface

Both projects currently configure `iad1` and `fra1`. Static assets remain
served globally by Vercel's CDN, so this change applies only to Vercel
Functions. The production Neon primary remains in AWS US East. The reported
production regression is concentrated in database-bound work entering through
`fra1`, where multiple sequential backend calls cross the Atlantic.

The planner, website, sign-in, task mutations, MCP tools, cron jobs, release
ordering, and rollback journey retain the same steps and server authority.

#### Current pattern evidence

Vercel recommends placing Functions near their data source and documents
`regions` in the checked-in project configuration:
<https://vercel.com/docs/functions/configuring-functions/region>. The production
Neon endpoint reports AWS US East, so `iad1` is the reviewed Function region for
both projects while the database remains in the United States.

#### Options and rejected alternatives

- Keep `iad1` and `fra1`: rejected because database-bound requests routed to
  `fra1` repeatedly cross the Atlantic to the US-East Neon primary.
- Keep `fra1` only: rejected because it places every database-bound request far
  from the authoritative production database.
- Configure regions only in the Vercel dashboard: supported, but it leaves the
  intended topology outside review and can drift between the app and website.
- Convert routes to the Edge runtime: rejected because Uredan's authenticated
  application uses the Node.js runtime and server-only database, auth,
  and application packages.
- Configure only `iad1` in both Vercel project configurations: chosen so the two
  public surfaces share one reviewable US Function topology while static
  delivery remains global.

#### Recommended integration and before/after steps

Set `regions` to only `iad1` in both project configurations. The normal user
journey has a zero-step delta: requests continue to use the same domains and
routes, while dynamic execution and the Neon primary remain in US East.

#### State, responsive, accessibility, and data contract

No layout, focus, keyboard, touch, responsive, motion, loading, empty, disabled,
read-only, destructive, or rollback UI state changes. The authenticated app
continues to derive ownership from the validated server session and uses the
same authoritative US-East Neon primary. Client optimism and failed-mutation
rollback remain unchanged. The existing production controller remains the only
normal production path and can restore the previous deployment if staging or
promotion fails. This does not provide European data residency; users in Europe
reach US compute, while static assets continue to use Vercel's global CDN.

#### Verification plan

- Check both Vercel project configurations with `pnpm check:architecture` and require the
  exact reviewed region set plus the enabled-`main` staged-build guard.
- Require each staged Production deployment's Vercel metadata to report only
  `iad1` before any alias is promoted.
- Keep the existing app authentication, migration-ledger, website, canonical
  domain, and rollback smoke checks unchanged.
- After release, read back both production deployment records and confirm their
  `regions` metadata is exactly `iad1`.

The app and website use:

```text
NEXT_PUBLIC_APP_URL=https://app.uredan.com
NEXT_PUBLIC_WEB_URL=https://uredan.com
```

The production project aliases remain `uredan-app.vercel.app` and
`uredan-web.vercel.app`. `app.uredan.com` is attached to the app project and
`uredan.com` is attached to the website project as their canonical production
domains. Pre-rebrand aliases may remain temporarily for inbound-link
compatibility, but Vercel aliases are implementation details and must not be
written into new public configuration or content.

`uredan.com` uses Cloudflare DNS. Authenticated project-domain and DNS reads on
2026-11-08 confirmed verified app, apex and `www` attachments, with no DNS
misconfiguration or conflicts. `www.uredan.com` redirects permanently to the
apex. See [public-surface evidence and repeatable checks](./public-surface-validation.md).

For future DNS repairs, read the project's current recommended record from
Vercel rather than copying a historical target. Keep Cloudflare proxying
disabled, preserve unrelated records, and require verified ownership plus
**Valid Configuration** and a successful HTTPS request before using the custom
domain as production evidence. External Cloudflare nameservers are expected;
they do not need to match Vercel nameservers.

The `app` subdomain also uses Cloudflare DNS with proxying disabled. Point its
CNAME to the target Vercel provides for the app project, publish Vercel's TXT
ownership challenge when requested, and require the project domain to be
verified with valid configuration before setting `NEXT_PUBLIC_APP_URL` to
`https://app.uredan.com` or promoting against that host.

## Neon isolation

Connect the Vercel-managed production Neon resource to `uredan-app` in
Production only. Enable Neon Auth and configure the Uredan-owned Google OAuth
client with the exact callback and trusted domains. GitHub uses its own
disposable PostgreSQL container. Local development defaults to mock auth.
Use a separately provisioned database and Auth project with synthetic data if
local live-integration testing requires them.

The managed Production connection supplies `DATABASE_URL`,
`DATABASE_URL_UNPOOLED`, and `NEON_AUTH_BASE_URL`. Uredan reads only those
three. The same store also writes aliases that the owner accepted on
2026-12-08 when the store was reconnected, so the environment contract declares
them as optional, Production-scoped integration records:

- Postgres aliases: `POSTGRES_URL`, `POSTGRES_URL_NON_POOLING`,
  `POSTGRES_URL_NO_SSL`, `POSTGRES_PRISMA_URL`, `POSTGRES_HOST`,
  `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DATABASE`, `PGHOST`,
  `PGHOST_UNPOOLED`, `PGUSER`, `PGPASSWORD`, and `PGDATABASE`;
- Neon platform values: `NEON_PROJECT_ID`, `NEON_DATA_API_URL`,
  `NEON_AI_GATEWAY_BASE_URL`, `NEON_AI_GATEWAY_TOKEN`, and
  `VITE_NEON_AUTH_URL`;
- S3-compatible storage values: `AWS_ENDPOINT_URL_S3`, `AWS_REGION`,
  `AWS_ACCESS_KEY_ID`, and `AWS_SECRET_ACCESS_KEY`.

They are environment-specific, and the credential-bearing ones are secret, so
the hosted audit still rejects a Production alias shared with a nonproduction
target. None is a Neon management credential: ADR 0054's deletion key remains
the only one. Application code must keep using the three canonical bindings
rather than an alias. After a Marketplace resync or credential rotation, check
the project environment inventory for provider-generated aliases outside the
environment contract. Either remove such a binding individually after
confirming its source and checking consumers, or declare it in the contract,
`.env.example`, and this section in one reviewed change. Keep the three required
bindings on the connected resource. Stage a fresh Git build after changing the
bindings so the release verifies an artifact built with the current
environment.

### Account deletion management access

[ADR 0054](./adr/0054-neon-management-account-deletion.md) records the owner's
explicit 2026-11-08 approval of a dedicated runtime project Editor key for
automatic, authenticated owner-requested account deletion. This amends the
recovery contract: the key has standing provider-side branch, database-role
and restore powers, including recovery branches in its project. The adapter's
fixed API origin, exact endpoint allowlist and database/Auth/session binding
are application controls, not provider permission restrictions. Actual restore
and drill operations remain human-only; ephemeral drill database roles and
recovery data-plane isolation remain required. No broader runtime management
or automated recovery use is authorized.

Use a dedicated **project-scoped** organization key for
`lively-firefly-04728120` only in Production. Configure
`UREDAN_ACCOUNT_DELETION_NEON_PROJECT_ID` and the server-only
`UREDAN_ACCOUNT_DELETION_NEON_API_KEY`. Local live-integration testing needs a
different project and dedicated key. The environment contract pins the
Production project and requires distinct readable secret digests when
nonproduction entries exist. Store the key using Vercel's encrypted value type
so the private hosted audit can compare digests. Keep the key private.
[Account deletion credential conformance](./account-deletion.md#replacement-credential-rollout--2026-11-08)
records the historical rollout.

No branch ID is configured. Before cleanup, the adapter resolves the exact
integration-provisioned Auth endpoint inside the pinned project, matches its
compute host to the application database URL and the optional unpooled URL, and verifies that branch's Auth URL
and database name. It revalidates a nonexpired, uncached owner/session created
within 24 hours before deleting exactly that user. A mismatch or missing
configuration fails before disconnection; stale sessions receive an inline
sign-out/Google-sign-in instruction. See [deletion and uncertainty recovery](./account-deletion.md).

Provision through Neon's organization API-key interface with `project_id`
explicitly set. Keep the one-time token private. Validate metadata access and
an attempted read of the opposite project (must be denied), then test new
synthetic owners in an isolated development project. Production provisioning follows
review of that evidence and the exact release configuration. Rotation creates
a replacement scoped key, updates only its matching environment, validates the
adapter, then revokes the old key; exposure revokes first. The Vercel team
owner owns this lifecycle and privately records each key's name, ID, creation
date, scope and next rotation date. Neon keys do not expire automatically;
rotate at least every 90 days and after a production restore, project/scope/
secret-owner change, or suspected exposure. Retiring the adapter revokes its
keys without replacement. Exposure revokes first and triggers private
inspection of the key's broader branch/role/restore and Auth activity under
the human incident procedure. Replace the key with narrower provider-supported
Auth authority when available.

### Backup, restore, and recovery

Production recovery has its own contract in [docs/recovery.md](./recovery.md),
accepted by [ADR 0045](./adr/0045-neon-backup-restore-and-recovery-evidence.md):
region, Postgres version, pooling, history retention, point-in-time recovery,
RPO, RTO, the drill procedure, the recorded drill ledger, and the limits a
restore cannot undo.

Two rules bind this guide. A drill restores into a new recovery branch created
from history, never over the production branch, and that branch lives in the
production project. No deployment database/Auth URL or app data-plane route
may target that branch. Keep any local live-integration resources separate
from Production and recovery.
`pnpm recovery:audit:hosted` proves the configured database/Auth endpoint
exclusion, not absence of control-plane authority. Drill database roles are
ephemeral and revoked at teardown. ADR 0054's dedicated production Editor key
is the accepted standing control-plane exception; it does not authorize using
its recovery powers or exposing the recovery branch to an app.

## Environment map

`uredan-app`:

Production is the only required hosted target. The Development column covers
optional isolated development configuration.

| Variable                                     | Production                      | Development                           |
| -------------------------------------------- | ------------------------------- | ------------------------------------- |
| Neon connection variables                    | production resource             | isolated synthetic resource if needed |
| Neon store aliases (see Neon isolation)      | integration-managed, unread     | omit                                  |
| `UREDAN_ACCOUNT_DELETION_NEON_PROJECT_ID`    | pinned production project       | isolated synthetic project            |
| `UREDAN_ACCOUNT_DELETION_NEON_API_KEY`       | dedicated production scoped key | distinct nonproduction scoped key     |
| `NEON_AUTH_BASE_URL`                         | production Auth                 | isolated synthetic Auth if needed     |
| `NEON_AUTH_COOKIE_SECRET`                    | production-only secret          | separate nonproduction secret         |
| `RATE_LIMIT_SECRET`                          | production-only secret          | separate nonproduction secret         |
| `CRON_SECRET`                                | production-only secret          | separate nonproduction secret         |
| `UREDAN_DUE_WORK_WAKEUPS_DISABLED`           | optional rollback switch        | omit                                  |
| `BLOB_READ_WRITE_TOKEN`                      | private production store        | separate private nonproduction store  |
| `UREDAN_AUTH_MODE`                           | `live`                          | `mock` by default                     |
| `UREDAN_MCP_ENABLED`                         | protected cohort only           | `false` unless isolated smoke enabled |
| `UREDAN_MCP_ROLLOUT_OWNER_IDS`               | protected owner IDs             | isolated owner IDs only               |
| `UREDAN_CALENDAR_PLATFORM_ENABLED`           | `false` until rollout           | `false` unless isolated smoke enabled |
| `UREDAN_GOOGLE_CALENDAR_ENABLED`             | `false` until rollout           | `false` unless isolated smoke enabled |
| `UREDAN_GOOGLE_CALENDAR_ROLLOUT_OWNER_IDS`   | omit at global release          | isolated owner IDs only               |
| `UREDAN_GOOGLE_CALENDAR_MODE`                | `live`                          | `live` in hosted environments         |
| Google Calendar OAuth credentials            | production-only client          | separate nonproduction client         |
| Calendar credential keyring                  | production-only keys            | separate nonproduction keys           |
| Calendar provider-identity keyring           | production-only keys            | separate nonproduction keys           |
| `UREDAN_GMAIL_PLATFORM_ENABLED`              | `false` until rollout           | `false` unless isolated smoke enabled |
| `UREDAN_GMAIL_ENABLED`                       | protected cohort only           | `false` unless isolated smoke enabled |
| `UREDAN_GMAIL_CAPTURE_ENABLED`               | protected cohort only           | isolated Apps Script smoke only       |
| `UREDAN_GMAIL_DRAFT_ENABLED`                 | `false` until review            | isolated reviewed-draft smoke only    |
| `UREDAN_GMAIL_ROLLOUT_OWNER_IDS`             | protected owner IDs             | isolated owner IDs only               |
| Gmail OAuth credentials                      | production-only client          | separate nonproduction client         |
| Gmail Apps Script OAuth client audience      | production-only add-on          | separate nonproduction add-on         |
| Gmail credential keyring                     | production-only keys            | separate nonproduction keys           |
| Gmail provider-identity keyring              | production-only keys            | separate nonproduction keys           |
| `UREDAN_SLACK_PLATFORM_ENABLED`              | `false` until rollout           | `false` unless isolated smoke enabled |
| `UREDAN_SLACK_ENABLED`                       | `false` until conformance       | `false` until isolated verification   |
| `UREDAN_SLACK_ROLLOUT_OWNER_IDS`             | protected owner IDs             | isolated synthetic owner IDs only     |
| Slack app ID, client ID, and secrets         | production-only Slack app       | separate nonproduction Slack app      |
| Slack credential keyring                     | production-only keys            | separate nonproduction keys           |
| Slack provider-identity keyring              | production-only keys            | separate nonproduction keys           |
| `UREDAN_WORK_SOURCES_ENABLED`                | `false` until rollout           | `false` unless isolated smoke enabled |
| `UREDAN_LINEAR_ENABLED`                      | `false` until conformance       | `false` until isolated verification   |
| `UREDAN_LINEAR_ISSUE_CREATE_ENABLED`         | `false` until conformance       | `false` until isolated verification   |
| `UREDAN_LINEAR_MODE`                         | `live`                          | `live`                                |
| `UREDAN_LINEAR_ROLLOUT_OWNER_IDS`            | protected owner IDs             | isolated synthetic owner IDs only     |
| Linear OAuth client ID and secret            | production-only app             | separate nonproduction OAuth app      |
| Linear credential keyring                    | production-only keys            | separate nonproduction keys           |
| Linear provider-identity keyring             | production-only keys            | separate nonproduction keys           |
| `UREDAN_GITHUB_ENABLED`                      | `false` until rollout           | `false` unless isolated smoke enabled |
| `UREDAN_GITHUB_ROLLOUT_OWNER_IDS`            | omit after verification         | isolated owner IDs only               |
| `UREDAN_GITHUB_MODE`                         | `live`                          | `live` in hosted environments         |
| GitHub App credentials                       | production-only app             | separate nonproduction app            |
| `UREDAN_AZURE_DEVOPS_ENABLED`                | `false` until rollout           | `false` unless isolated smoke enabled |
| `UREDAN_AZURE_DEVOPS_BOARDS_ENABLED`         | `false` until runtime           | `false` until runtime parity ships    |
| `UREDAN_AZURE_DEVOPS_REPOS_ENABLED`          | `false` until runtime           | `false` until runtime parity ships    |
| `UREDAN_AZURE_DEVOPS_PREPARE_ENABLED`        | `false`                         | `false`                               |
| `UREDAN_AZURE_DEVOPS_ROLLOUT_OWNER_IDS`      | protected owner IDs             | isolated owner IDs only               |
| Azure DevOps Entra client ID and secret      | production-only app             | separate nonproduction app            |
| Work-source credential keyring               | production-only keys            | separate nonproduction keys           |
| Work-source provider-identity keyring        | production-only keys            | separate nonproduction keys           |
| `UREDAN_TASK_SUGGESTIONS_AI_GATEWAY_API_KEY` | required dedicated key          | optional separate nonproduction key   |
| `UREDAN_SYNC_ENTITY_KINDS`                   | empty until Release C rollout   | empty unless isolated verification    |
| `UREDAN_SYNC_MUTATION_KINDS`                 | empty until each kind's turn-on | empty unless isolated verification    |
| `UREDAN_WEB_PUSH_ENABLED`                    | `true`                          | `false`                               |
| `UREDAN_REMINDER_DELIVERY_SCHEDULED`         | `true`                          | `false`                               |
| `UREDAN_REMINDER_DELIVERY_MANUAL`            | `false`                         | `false`                               |
| `WEB_PUSH_VAPID_PUBLIC_KEY`                  | production key                  | separate nonproduction key            |
| `WEB_PUSH_VAPID_PRIVATE_KEY`                 | production-only secret          | separate nonproduction secret         |
| `WEB_PUSH_VAPID_SUBJECT`                     | Uredan contact URI              | Uredan contact URI                    |
| both `NEXT_PUBLIC_*_URL`s                    | public canonical URLs           | public canonical URLs                 |

`uredan-web` receives only both public URLs.

Connect a private Vercel Blob store to `uredan-app` in each environment before
enabling task attachments. Production and nonproduction must use separate
stores. The injected `BLOB_READ_WRITE_TOKEN` is server-only and must never be
copied into a public variable, log, browser payload, or another environment;
use an isolated store for any live development tests.
Missing Blob configuration fails attachment upload, ingestion, delivery, and
cleanup closed without affecting ordinary task capture.

`RATE_LIMIT_SECRET` also signs domain-separated, opaque offline Quick Add
account-binding tokens. It never grants owner authority: the task route first
validates the browser session, derives that session's owner, and then compares
the supplied binding. Keep the secret environment-specific and stable. Do not
rotate it while device-local captures may be pending without a reviewed
dual-key migration and recovery plan; a replacement token cannot enumerate
items bound by the prior key.

Keep `UREDAN_MCP_ENABLED=false` unless the accepted OAuth verifier,
production task-application composition, and applicable interoperability,
rate-limit, privacy, and rollout gates in `docs/mcp.md` pass. A reviewed global
Calendar release may remove its cohort only after Google approval and when the
remaining protected-release, smoke, and rollback gates are ready. Production
MCP continues to require its own sensitive `UREDAN_MCP_ROLLOUT_OWNER_IDS`
cohort; the Calendar cohort is never fallback MCP authority. Non-cohort OAuth
completion, bearer use, and Settings access fail closed. The transport has no
runtime test principal or browser-session fallback.

### Environment contract checks

[ADR 0044](./adr/0044-hosted-environment-contract-checks.md) accepts an
automated check for hosted configuration.
`scripts/check-environment-contract.mjs` is the machine-readable form of the
map above. It never prints, logs, or writes a configured value: every finding
names a variable, a deployment target, and the rule it broke, and the script
refuses to emit a message that repeats a configured secret.

Two modes exist:

- `pnpm env:check` runs offline with no credentials and no network. It proves
  that the contract, `.env.example`, the environment map, and the canonical
  production origins pinned in the release workflow still agree. CI runs it in
  the quality lane on every pull request.
- `pnpm env:audit:hosted` reads the Vercel environment inventory for both
  projects through the Vercel API and validates the hosted configuration. It
  needs `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_APP_PROJECT_ID`, and
  `VERCEL_WEB_PROJECT_ID`. The protected production release runs it after
  provenance verification and before any migration or promotion, so a missing,
  mis-scoped, or contradictory hosted variable aborts the release instead of
  reaching production.

The hosted audit enforces the following, in addition to the required names and
URL formats in the map:

- production never selects a mock or test auth mode;
- `NEON_AUTH_COOKIE_SECRET`, `RATE_LIMIT_SECRET`, and `CRON_SECRET` are proven
  distinct between Production and each nonproduction target by comparing
  SHA-256 digests. The audit fails closed when a value it must compare cannot
  be read, so keep these three variables encrypted rather than sensitive;
- no environment-specific variable shares a single Vercel entry between
  Production and a nonproduction target, and no target carries two
  contradictory entries for one name;
- only Production has required values and rollout checks. If existing
  nonproduction entries are present, format and isolation checks still apply;
- a rollout flag is only accepted with the credentials, keyrings, and provider
  mode it depends on, and no hosted value reuses a checked-in `.env.example`
  placeholder.

A variable that is neither in the contract nor in `.env.example` fails both
modes. Add it to `.env.example`, to the map above, and to the contract in the
same change.

### Hosted environment reconciliation

Reconcile the hosted inventory against the contract before rotating or removing
records. Classify every rejected record by key, target, and owning integration,
then require the planned deletion set to match that classification exactly.
Remove only undeclared or targetless project records; retain targeted canonical
database, storage, OAuth, and provider records even when an integration has
also created aliases or targetless duplicates.

Vercel does not allow an existing Sensitive Environment Variable to change
type. When one of the three cross-environment comparison secrets above must
move from `sensitive` to `encrypted`, replace the record with a newly generated
value at the same target instead of attempting an in-place type edit. Verify the
replacement's key, target, and encrypted type before discarding the generated
value, never print the value, and run `pnpm env:audit:hosted` immediately after
the replacement.

A successful hosted audit validates configuration state, not a running
deployment. Because Vercel environment changes apply only to deployments
created afterward, land a reviewed `main` merge after reconciliation and let
the protected release verify and promote the resulting exact-SHA Production
builds. For a protected rollout flag, reconcile the hosted value before the
release-candidate merge. If the value changes afterward, land another reviewed
`main` merge to create fresh Git-integration artifacts; CLI redeploys and
API-triggered builds intentionally do not satisfy the release provenance gate.
Refresh that release-candidate branch against the current `main` before its
final CI run so the recorded tested-merge base and tree match the actual merge.
Do not promote a deployment built before the reconciliation.

### Secret rotation ownership

The Vercel team owner owns every hosted secret and is the single accountable
rotation owner. Rotation happens in the system of record listed below and is
then applied to the matching Vercel scope; never rotate by editing only one
copy. Run `pnpm env:audit:hosted` after any rotation to prove isolation
survived it.

| Secret group                                 | System of record           | Rotation trigger                                                                                          |
| -------------------------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------- |
| Neon connection and Auth variables           | Neon project               | Neon credential reset, project move, or suspected leak                                                    |
| `UREDAN_ACCOUNT_DELETION_NEON_API_KEY`       | Neon organization API keys | At least every 90 days; production restore, project/scope/owner change, retirement or suspected exposure  |
| `NEON_AUTH_COOKIE_SECRET`                    | Vercel environment         | Suspected session-cookie exposure                                                                         |
| `RATE_LIMIT_SECRET`                          | Vercel environment         | Suspected exposure, under the dual-key plan above                                                         |
| `CRON_SECRET`                                | Vercel environment         | Suspected exposure or cron endpoint abuse                                                                 |
| `BLOB_READ_WRITE_TOKEN`                      | Vercel Blob store          | Store replacement or suspected exposure                                                                   |
| Web Push VAPID key pair                      | `pnpm push:keys`           | Suspected private-key exposure; invalidates subscriptions                                                 |
| Google Calendar OAuth credentials            | Google Cloud console       | Client rotation or verification change                                                                    |
| Gmail OAuth credentials                      | Google Cloud console       | Client-secret rotation, verification change, or suspected exposure                                        |
| GitHub App credentials and webhook secret    | GitHub App settings        | App rotation or suspected exposure                                                                        |
| Calendar and work-source keyrings            | Vercel environment         | Scheduled key retirement; keep historical keys until the authenticated retirement inventory reports ready |
| Gmail credential and provider-identity rings | Vercel environment         | Scheduled key retirement; keep historical keys until the manual blocking inventory below is ready         |
| WorkOS API key and introspection client      | WorkOS dashboard           | MCP rollout, client rotation, or suspected exposure                                                       |
| `UREDAN_TASK_SUGGESTIONS_AI_GATEWAY_API_KEY` | Vercel AI Gateway          | Suggestion rollout or suspected exposure                                                                  |
| `VERCEL_TOKEN`                               | Vercel account tokens      | Release automation change or suspected exposure                                                           |

Rotate immediately, outside any schedule, when a credential reaches source
control, build output, logs, screenshots, support content, or a preview
environment. A production restore also ends in rotation; see
[secret rotation after a restore](./recovery.md#secret-rotation-after-a-restore).

### Read-only Google Calendar rollout gate

The calendar platform and Google provider are independently disabled by
default. Keep both flags `false` until the additive calendar migration has
landed and the isolated environment has all of the following:

1. `NEXT_PUBLIC_APP_URL` set to the canonical HTTPS app origin in the same
   production environment as the Calendar flags and secrets; the strict
   resolver fails closed when this value is absent or non-HTTPS;
2. a Google OAuth web client whose only callback is the exact derived
   `/api/integrations/calendar/google/callback` URL on `NEXT_PUBLIC_APP_URL`;
3. a verified consent screen, privacy policy, support contacts, and only the
   accepted `openid`, `email`, CalendarList read-only, and Events read-only
   scopes;
4. one active 32-byte AES-GCM credential key, any still-required historical
   credential keys, and a separate active-plus-historical 32-byte
   provider-identity HMAC keyring;
5. a public HTTPS notification endpoint on the same application origin, with
   content-free channel health and alerting;
6. personal Google and Workspace smoke accounts that contain no production
   calendar data in the isolated test environment; and
7. verified first connect, Add another account, primary-calendar default,
   selection rollback, exact shared-event deduplication, incremental reset,
   wrong-account reconnect, per-account disconnect, and all-connections account
   deletion, including the ten-minute provider-subject quarantine and deletion
   claim recovery path.

Enable `UREDAN_CALENDAR_PLATFORM_ENABLED=true` first while the Google flag stays
off. This keeps existing cleanup reachable without allowing new grants. Enable
`UREDAN_GOOGLE_CALENDAR_ENABLED=true` only after the real-account smoke and
Google verification gates pass. The provider kill switch is the Google flag:
turning it off suspends new authorization and synchronization while retaining
Settings access for per-account disconnect. Turning the platform flag off is
allowed only after every local connection is purged or the cleanup surface has
an independently reviewed emergency path.

For Google's required production-flow recording, set the server-only
`UREDAN_GOOGLE_CALENDAR_ROLLOUT_OWNER_IDS` to the smallest comma-separated set
of authenticated owner UUIDs before enabling the Google flag. Provider workers
run, while non-cohort owners retain the provider-unavailable Settings state and
cannot authorize, select, or manually retry. Never log or expose the IDs and
never use an email address as rollout authority. Existing accounts and
Disconnect remain visible outside the cohort. Keep the cohort until Google
approves the sensitive scope and the remaining protected-release, smoke, and
rollback gates are ready. Then remove the variable immediately before the
reviewed `main` merge whose protected release makes Connect global, verify an
arbitrary previously non-cohort owner after promotion, and restore the cohort
through another protected release if that smoke fails. An absent or empty
cohort means global availability, so do not remove it early.

Vercel environment-variable changes apply only to deployments created after the
change. Set each rollout flag immediately before a reviewed `main` merge and let
the protected production workflow stage, verify, and promote the resulting
deployment. Do not activate a Calendar flag with a direct `vercel --prod` or
production redeploy that bypasses the serialized release and rollback ledger.

`GET /api/cron/sync-calendar-integrations` runs every minute under
`CRON_SECRET`. When a persisted deadline is due or the wakeup record needs repair, it
performs retention, up to four atomically claimed CalendarList
rediscoveries, up to eight owner-fair due-calendar claims in two just-in-time
waves of four workers, and two watch renewals. Those provider groups run
concurrently. Google requests abort after four seconds, each event claim accepts
at most three total requests or 7,500 events, and the owner-wide selection limit
is 100 calendars across at most 25 connected accounts. Treat 15-minute healthy
freshness as a monitored rollout target, not a universal load-independent
guarantee. Keep provider flags off until freshness percentiles, due backlog,
open circuits, and repeated discovery/sync/renewal failures are alerted and
scaling is ready; never log provider response bodies, calendar labels, event
titles, or credentials.

After successful event sync, schedule the next routine check on the following
UTC quarter hour. Healthy CalendarList discovery uses the same boundary from
the actual claim time. Both allow at least one full worker minute before
repeating, so a late worker cannot immediately rediscover its own batch.
The deadline is never more than 15 minutes after the recorded time.
First discovery is due immediately. Unhealthy connections keep the rolling
15-minute discovery interval, and reconnect-required accounts stay excluded.
Existing event deadlines, validated pushes, manual sync, retries, lease
recovery and watch renewal keep their own timing.

Each available-provider database sweep records one content-free
`calendar_integration_cron_health` event and returns the same aggregate health
snapshot. The snapshot contains counts and ages only: selected/due/unconfirmed
sources, p50/p95 freshness, open circuits, status totals, storage-limit parking,
bounded retention work, and per-run discovery/sync/watch outcomes. Initial or
replacement channel creation failures contribute the
`watch_setup_failures` reason and a bounded `watchSetup` attempted/created/failed
count; renewal failures remain `watch_renewal_failures`. It contains
no owner, connection, provider-resource, calendar, or event identifiers. The
route returns HTTP `503` and emits the event at `error` level when any provider
group fails, an open circuit or storage limit is present, the oldest due source
exceeds 15 minutes, p95 freshness or the oldest initial sync exceeds 30 minutes,
or retained content is more than five minutes past its 30-day cutoff. Healthy
runs return HTTP `200` and emit the event at `info` level.

Each failed channel-creation attempt additionally emits one structured
`calendar_watch_setup_failed` error with only an allowlisted `stage` (`lookup`,
`provider_create`, or `persist`) and `reason`. Do not add owner, connection,
account, calendar, channel, resource, URL, token, credential, provider body, or
raw error fields. Search this event first when selected calendars remain
healthy but `calendar_watch_channels` is empty. The next authoritative
reconciliation retries setup automatically; do not disable polling while
diagnosing push delivery.

Before enabling the provider, inspect the Vercel alert rules for `uredan-app`
and confirm that an active rule notifies project owners/admins for `error` or
`critical` runtime events. The default Vercel rule is sufficient when it keeps
`autosubscribeOwnersInKnock` and `autosubscribeProjectAdminsInKnock` enabled.
After deployment, confirm at least two consecutive database sweeps are HTTP
`200`, have `health.healthy=true`, and contain no nonzero alert reason. Teams
with custom-alert capacity may additionally alert on repeated HTTP `5xx`
responses for `/api/cron/sync-calendar-integrations`; this is defense in depth,
not a substitute for the error-level health event.

An unsuccessful OAuth callback records one content-free
`calendar_authorization_failed` event with only the bounded setup phase, the
allowlisted provider or lifecycle failure class, and whether the connection was
already persisted. It never includes an owner or connection identifier, account
label, authorization code, token, query parameter, provider body, or raw error
message. Use this event to distinguish client-secret/token-exchange failures
from discovery, persistence, and post-persistence setup failures during a
cohort smoke; do not broaden it into account-level telemetry.

Five consecutive transient calendar failures open the affected circuit for one
hour before an automatic half-open probe; a writable user may schedule an
earlier account-scoped probe with **Try sync again**. Monitor open circuits and
manual retry outcomes without recording account labels or provider identifiers.
Retention also prunes expired, content-free provider-subject quarantines. Every
connection or owner purge requires an active ten-minute quarantine created
before remote revocation; monitor rejected active-quarantine callbacks and
expired-quarantine cleanup as bounded counts only. Account deletion uses one
leased owner claim, aborts remote cleanup at its shared deadline, waits for all
started provider calls to settle, and releases only its own claim on a
recoverable pre-identity failure.
Event and destructive-mutation responses carry an ordered `generation:uuid`
projection epoch; alert on parse or equal-generation UUID conflicts because a
client must reject those responses rather than repopulate purged event data.

#### Calendar key rotation and retirement

Calendar key names are content-derived: `sha256-` followed by the first 16
base64url characters of the SHA-256 digest of the decoded 32-byte key. The
runtime rejects any key whose configured name does not match its bytes. A key
name is therefore immutable and must never be reused for replacement bytes.
The credential ring is configured by `UREDAN_CALENDAR_CREDENTIAL_ACTIVE_KEY`
and `UREDAN_CALENDAR_CREDENTIAL_KEYS`; the provider-identity ring uses
`UREDAN_CALENDAR_IDENTITY_ACTIVE_KEY` and
`UREDAN_CALENDAR_IDENTITY_KEYS`. Each `*_KEYS` value is a JSON object with one
to eight content-derived key IDs mapped to canonical base64url key material.

Rotate either keyring in three deployments:

1. Add the new key to the relevant `*_KEYS` JSON object while the old key stays
   active. Deploy this overlap configuration everywhere and wait for the prior
   deployment to drain. Every live instance must know both keys before the
   active key changes.
2. Change the relevant `*_ACTIVE_KEY` to the new content-derived key ID while
   retaining both entries. The minute cron re-encrypts a bounded batch of OAuth
   payloads and refresh tokens under the active credential key using their
   exact owner and transaction/connection context. Provider-identity hashes are
   different: raw Google subjects are deliberately not retained, so an old
   identity hash migrates atomically only when that exact account reconnects.
3. Call the authenticated deployment gate with
   `GET /api/cron/sync-calendar-integrations?key-retirement=credential` or
   `?key-retirement=identity` and `Authorization: Bearer $CRON_SECRET`. HTTP
   `409` means at least one required reference still uses a historical or
   unavailable key; HTTP `200` means the requested inventory is entirely on the
   active key. Run the credential gate repeatedly until its bounded rewrap is
   complete. Require two successful checks at least 15 minutes apart after the
   old deployment drained, then remove only that historical key and deploy.

The scheduled minute path performs only indexed, bounded rewrap work for the
historical key IDs present in configuration. The cross-table retirement
inventory is a manual gate operation and does not run on every cron tick. Its
six grouped counts share one read-only, repeatable-read snapshot; a successful
snapshot is still an operational gate rather than a permanent assertion about
writes after that transaction commits, which is why the drained-deployment and
two-check rule above is mandatory.

The identity gate counts connected accounts, unexpired OAuth session and
reconnect bindings, and unexpired provider-subject quarantines. It cannot become
ready merely by waiting while a connected account still uses the historical
identity key: that account must reconnect, disconnect, or retain the old key.
This is intentional. Replacing `UREDAN_CALENDAR_IDENTITY_*` bytes in place would
otherwise bypass duplicate-account ownership, wrong-account reconnect, OAuth
session binding, and the late-revocation quarantine. No raw issuer or subject is
stored to make eager identity rehashing possible. `?key-retirement=all` requires
both independent inventories to be ready.

Production uses `UREDAN_GOOGLE_CALENDAR_MODE=live`.
Mock mode is local/test only and fails closed when `VERCEL_ENV` is present or
`NODE_ENV=production`. Never copy production OAuth clients, encrypted tokens,
event projections, credential keys, or provider-identity keys to nonproduction.

### Read-only GitHub work-source rollout gate

The provider-neutral work-source platform and GitHub provider are independently
disabled by default. Keep both flags `false` until migration `0032` has landed
and migration `0047_simple_maria_hill` is present before observing Discussions.
The isolated environment then needs all of the following:

1. `NEXT_PUBLIC_APP_URL` set to the canonical HTTPS app origin. Configure the
   GitHub App callback as the exact derived
   `/api/integrations/github/callback` URL and its webhook as the exact derived
   `/api/integrations/github/webhook` URL;
2. a separate GitHub App for the environment, with issue, pull-request, and
   Discussions metadata read access and only the repository/account metadata
   needed to list installations and repositories. Do not grant content or write
   permissions;
3. Authorization Code with PKCE, expiring user access tokens, webhook delivery,
   and installation access enabled on that App;
4. one active 32-byte AES-GCM credential key, any still-required historical
   credential keys, and a separate active-plus-historical 32-byte
   provider-identity HMAC keyring;
5. a high-entropy, environment-specific `GITHUB_APP_WEBHOOK_SECRET`, with the
   App ID and private key restricted to the application runtime;
6. personal and organization smoke accounts with selected-repository and
   all-repository installations, including pending-approval behavior; and
7. verified first connect, Add another GitHub account, reconnect, repository
   access change, issue and pull-request refresh, webhook authoritative refetch,
   Add/Add to/drag/Quick Add conversion, duplicate prevention, unlink, stale
   rendering, per-account disconnect, and read-only entitlement cleanup.

Enable `UREDAN_WORK_SOURCES_ENABLED=true` first while the GitHub flag remains
off. Existing Settings cleanup stays reachable, but new GitHub authorization,
synchronization, and task conversion remain unavailable. Enable
`UREDAN_GITHUB_ENABLED=true` only after the real-account smoke and permission
audit pass. The GitHub kill switch suspends new authorization, refresh, and
conversion while retaining per-account disconnect. Turn the platform flag off
only after all local connections are purged or an independently reviewed
cleanup path is available.

Use `UREDAN_GITHUB_ROLLOUT_OWNER_IDS` for the smallest comma-separated set of
authenticated owner UUIDs during production verification. Non-cohort owners do
not see or invoke the integration. Never use emails or GitHub logins as rollout
authority and never log the allowlist.

GitHub App user tokens and refresh tokens are encrypted with
`UREDAN_WORK_SOURCES_CREDENTIAL_*`; stable provider identities are HMACed with
the independent `UREDAN_WORK_SOURCES_IDENTITY_*` ring. Key IDs use the same
content-derived `sha256-<16 base64url characters>` convention as Calendar.
Rotate credential keys with overlap, active-key switch, bounded re-encryption,
and retirement inventory before removal. Identity hashes cannot be eagerly
recomputed because raw GitHub identities are not retained; keep historical
identity keys until affected accounts reconnect or disconnect. Never replace
bytes under an existing key ID.

Production uses `UREDAN_GITHUB_MODE=live`. Mock mode is
local/test only and fails closed when `VERCEL_ENV` is present or
`NODE_ENV=production`. Production App credentials, encrypted tokens,
projections, webhook secrets, and keyrings are never copied to nonproduction.

Signed Issue, Pull Request, and Discussion deliveries atomically record the
deduplication receipt and at most one pending refresh per matching connection.
Installation, repository-access, and authorization revocation deliveries
promote the pending hint and may kick an immediate refresh for up to eight
targets. Both paths use the same claim eligibility and provider retry backoff.

`GET /api/cron/sync-github-work-sources` runs every five minutes under
`Authorization: Bearer $CRON_SECRET`. It claims at most one connection per
owner and eight accounts per invocation. Pending hints can advance a
connection's priority by up to 10 minutes for ordinary work and 15 minutes
for urgent work. Older scheduled work stays eligible without a webhook.
A claim covers hints already committed for that connection. A later hint
survives the claim, and the cron recovers abandoned claims and transient
failures. Ordinary changes can appear after the next eligible run depending
on backlog and provider backoff.

In Production, an authenticated tick can skip Postgres when the last sweep
found no work eligible before the next aligned repair slot. New or promoted
webhook hints advance the deadline after they commit. A missed signal is
recovered at the next ten-minute slot. Immediate installation and revocation
attempts run independently of the signal. See the [database wakeup
runbook](#calendar-and-reminder-database-wakeups).

The same job removes expired 30-day webhook and mutation receipts plus unlinked
projections not confirmed for seven days. The two nullable hint columns are
safe to retain on application rollback. Older application builds use the
existing authoritative schedule and leave pending hints available to drain
after a forward fix. Alert on a nonzero failed-refresh count or repeated HTTP
503 responses. Keep owner IDs, GitHub identities, repositories, titles, URLs,
and provider errors out of these logs.

Discussions follow `UREDAN_GITHUB_ENABLED`. Installations that have not accepted
Discussions read, repositories with Discussions disabled, or GraphQL `FORBIDDEN`
skip Discussion discovery without failing Issue/PR refresh. Rollback sets
`UREDAN_GITHUB_ENABLED=false` first. If provider access must be fully removed, disconnect each account so local credentials are deleted, then
set `UREDAN_WORK_SOURCES_ENABLED=false`. The additive tables and task-link
snapshots remain available for a forward fix; existing Uredan tasks and their
content are not deleted.

### Gmail protected capture and reviewed-draft gate

Gmail is independently disabled by default and uses a dedicated Google OAuth
client plus dedicated credential and provider-identity keyrings. It never
inherits the owner's Neon Auth sign-in or a Google Calendar connection. Enable
`UREDAN_GMAIL_PLATFORM_ENABLED=true` first, then
`UREDAN_GMAIL_ENABLED=true` only for the smallest environment-specific
`UREDAN_GMAIL_ROLLOUT_OWNER_IDS` cohort. Every Vercel deployment environment
and every other deployment running with `NODE_ENV=production` refuses an
unbounded Gmail cohort while provider verification remains protected. Only a
local nonproduction process may omit the allowlist. The exact callback is
`/api/integrations/gmail/callback` on the canonical HTTPS
`NEXT_PUBLIC_APP_URL`.

OAuth handshakes expire after 15 minutes. Physical deletion is asynchronous:
`GET /api/cron/purge-gmail-oauth-transactions` runs hourly at minute 40 under
`Authorization: Bearer $CRON_SECRET` and deletes a bounded batch of 100 expired
Gmail transactions. New authorizations also remove expired Gmail transactions
for that owner. The route returns one aggregate count and must never log the
state hash, session hash, encrypted verifier/nonce payload, authorization code,
or account identity. Outage or backlog can delay physical deletion after
eligibility, so this is not an exact 15-minute deletion promise.

The base connection grant is exactly `openid`, `gmail.addons.execute`,
`gmail.addons.current.message.metadata`, and `userinfo.email`. `openid` pins
the connection to the verified immutable Google subject; email remains a
bounded presentation label. The broader temporary current-message grant is
declared separately by the Apps Script add-on as
`gmail.addons.current.message.readonly`; it is accepted only for that runtime to
resolve the exact current message and obtain its provider-generated permalink.
Uredan never follows the thread, retains a body, scans a mailbox, or exposes a
generic Gmail read endpoint.

`UREDAN_GMAIL_CAPTURE_ENABLED=true` additionally requires
`GOOGLE_GMAIL_ADDON_OAUTH_CLIENT_ID`, the exact environment-specific Apps
Script OAuth client audience. The provider request verifies the Google issuer,
lifetime, audience, subject, connected-account mapping, bounded message
projection, and ADR 0050 staged-web backlink contract before one atomic task,
source, projection, and receipt commit. Capture remains cohort-protected and
there is no unlinked fallback. Gmail iOS and Android source-return behavior is
not claimed until separate physical-device evidence passes.

`UREDAN_GMAIL_DRAFT_ENABLED=true` exposes only the protected reviewed-draft
rollout. Each account requests the restricted `gmail.compose` grant just in
time; the provider adapter allowlists only `POST /gmail/v1/users/me/drafts` and
contains no send operation. A lost response after provider dispatch is recorded
as uncertain and is never automatically redispatched for the same idempotency
key. Keep this flag off until restricted-scope security review and the isolated
browser/MCP conformance smoke are complete.

Reviewed fields are held only in an owner-bound AES-GCM command envelope. The
current replay window is 24 hours and the application rejects any configuration
above seven days. Expiry ends replay eligibility; physical deletion is
asynchronous. Each creation opportunistically purges expired owner commands,
and `GET /api/cron/purge-external-draft-commands` runs hourly at minute 30 under
`Authorization: Bearer $CRON_SECRET`. Each invocation drains oldest-first
100-row batches across dormant owners, stopping after 5,000 rows or 45 seconds
so accepted protected-cohort ingress has owner-independent cleanup capacity
without exceeding the 60-second function bound. The aggregate response records
whether the sweep drained or reached a row/time limit. An unsuccessful run or
bounded backlog can delay physical deletion, so do not describe it as exact
24-hour deletion. Possible
prior dispatches become content-free uncertain receipts before the encrypted
command is erased; definitely pre-dispatch commands are erased directly. The
route returns aggregate counts only and must never log draft fields, provider
identifiers, command ciphertext, or account labels.

Disconnect settles and purges every command for that exact connection, deletes
the local encrypted grant, and then attempts Google's token revocation using the
already-decrypted token. A provider timeout is reported as unconfirmed rather
than as verified revocation; a local command or connection cleanup failure
retains the account and performs no remote revocation. Existing tasks, source
snapshots, Gmail messages, and Gmail drafts are never mutated by disconnect.

The capture kill switch is `UREDAN_GMAIL_CAPTURE_ENABLED=false`; apply it before
disabling the provider when capture must stop. Retained source provenance and
Settings cleanup remain readable. The additive source-link migration stays in
place for a forward fix and is never reversed during rollback.

#### Gmail OAuth credential and keyring rotation

The Vercel team owner rotates the Gmail OAuth client secret from the Google
Cloud console and applies the replacement to the matching Vercel environment.
Keep the old provider credential valid while the replacement deployment becomes
ready and every prior instance drains, then prove synthetic Connect, reconnect,
token refresh, and draft creation in the protected cohort before revoking the
old secret. Re-read Google's current rotation procedure before starting. If the
exact Google credential cannot overlap, stop new Gmail provider and draft work,
leave `UREDAN_GMAIL_PLATFORM_ENABLED=true` for local cleanup, and use a reviewed
maintenance change; never revoke the only working secret before the deployment
can use its replacement. Changing the OAuth client ID is an account migration,
not a secret rotation: it requires a separately reviewed reconnect/disconnect
plan and must not silently orphan grants issued to the old client.

Gmail key IDs are content-derived: `sha256-` plus the first 16 base64url
characters of the SHA-256 digest of the decoded 32-byte key. The runtime rejects
an ID whose bytes do not match and accepts at most eight entries in each ring.
The credential ring is `UREDAN_GMAIL_CREDENTIAL_ACTIVE_KEY` plus
`UREDAN_GMAIL_CREDENTIAL_KEYS`; the independent provider-identity ring is
`UREDAN_GMAIL_IDENTITY_ACTIVE_KEY` plus `UREDAN_GMAIL_IDENTITY_KEYS`. Never
replace bytes under an existing ID and never reuse Calendar or another
environment's key material.

Rotate either Gmail ring in three deployments:

1. Add the new content-derived key to the relevant `*_KEYS` JSON while the old
   key remains active. Deploy that overlap configuration to the exact
   environment and wait for every prior instance to drain. No active key may
   change until every live instance can read both versions.
2. Change only the matching `*_ACTIVE_KEY` to the new ID and keep both entries.
   Deploy again. New connection, OAuth-transaction, and draft-command envelopes
   use the active credential key. Reconnect and access-token refresh re-encrypt
   a connection grant, but base-only connections may never refresh. Provider
   subject/account hashes move to the active identity key only when that exact
   account reconnects. OAuth transactions can remain for asynchronous cleanup,
   and encrypted draft commands can remain through their bounded replay window.
3. Run the manual blocking inventory below from an authenticated read-only
   database session. Require two ready readbacks at least 15 minutes apart after
   the old deployment drained and both Gmail cleanup jobs succeeded, then remove
   only the proven-unused historical key and deploy. A nonzero, unknown, failed,
   or unavailable readback blocks retirement; keep the historical key.

There is deliberately no Gmail key-retirement HTTP endpoint or automated
ready signal. The operator runs this content-free, repeatable-read inventory in
the exact environment and records only timestamp, deployed SHA, active key IDs,
grouped counts, and verdict. Never record key bytes, ciphertext, owner IDs,
account labels, provider subjects, draft fields, or OAuth values.

```sql
begin transaction isolation level repeatable read read only;

with gmail_connections as (
  select connection.*
  from integration_connections connection
  join integration_provider_subjects subject
    on subject.owner_id = connection.owner_id
   and subject.id = connection.provider_subject_id
  where subject.provider = 'gmail'
    and subject.provider_instance = 'gmail.google.com'
)
select 'credential.connection' as reference_type,
       secret_key_version as key_version,
       count(*)::integer as reference_count
from gmail_connections
group by secret_key_version
union all
select 'credential.oauth_transaction', payload_key_version, count(*)::integer
from integration_oauth_transactions
where provider = 'gmail'
group by payload_key_version
union all
select 'credential.draft_command', command_key_version, count(*)::integer
from external_draft_commands
where provider = 'gmail'
group by command_key_version
union all
select 'identity.provider_subject', provider_subject_key_version, count(*)::integer
from integration_provider_subjects
where provider = 'gmail'
  and provider_instance = 'gmail.google.com'
group by provider_subject_key_version
union all
select 'identity.provider_account', provider_account_key_version, count(*)::integer
from gmail_connections
group by provider_account_key_version
union all
select 'identity.oauth_session', session_id_key_version, count(*)::integer
from integration_oauth_transactions
where provider = 'gmail'
group by session_id_key_version
order by reference_type, key_version;

commit;
```

Credential retirement is ready only when the retiring ID is absent from
connection secrets, OAuth payloads, and external-draft commands. Identity
retirement is ready only when it is absent from provider subjects, connection
account hashes, and OAuth session bindings. Do not infer readiness from expiry
alone: wait for physical cleanup. A base-only or dormant connection that still
references a historical key must reconnect, disconnect, or keep that key; the
manual inventory is not permission to delete or silently rewrite an account.

Migration `0043_remarkable_scarecrow.sql` is expand-only: it adds the command
fence and content-free receipt tables without changing a deployed reader or
writer. Rollback turns off the draft gate, then the provider gate, while leaving
the platform, keyrings, and additive tables available for cleanup or a forward
fix; do not drop those tables in the rollback release.
OAuth approval, Workspace Marketplace approval, listing visibility, staged
web/mobile/add-on behavior, exact-SHA release, and live production behavior are
separate evidence gates. Follow the executable
[Gmail provider review and rollout evidence](./gmail-provider-rollout.md)
runbook for the exact scope/endpoint inventory, synthetic reviewer package,
host smoke matrix, protected cohort sequence, kill-switch drill, and evidence
ledger. The runbook deliberately records every external state as unproven until
its own current evidence exists.

### Slack workspace connection gate

Slack is disabled by default. Only the Settings connection exists: installing
Uredan in a workspace, linking each person's own Slack account, health, and
disconnect. No message shortcut, mention, or posting runs yet. Enable
`UREDAN_SLACK_PLATFORM_ENABLED=true` first, then `UREDAN_SLACK_ENABLED=true`
only for the smallest environment-specific `UREDAN_SLACK_ROLLOUT_OWNER_IDS`
cohort. Every Vercel deployment environment and every `NODE_ENV=production`
process refuses an empty cohort.

Each environment uses its own Slack app (`SLACK_APP_ID`, `SLACK_CLIENT_ID`,
`SLACK_CLIENT_SECRET`, `SLACK_SIGNING_SECRET`) and its own Slack credential
and provider-identity keyrings, which must differ from each other and from
every other provider's keys. Configure the Slack app with:

- OAuth redirect URL `/api/integrations/slack/callback` on the canonical HTTPS
  `NEXT_PUBLIC_APP_URL`;
- bot scope `commands` only, with no user scope for installation. Sign in with
  Slack (`openid` only) is used to link coworkers;
- Events API request URL `/api/integrations/slack/events`, subscribed only to
  the scope-free `app_uninstalled` and `tokens_revoked` events.

Event requests are verified with the signing secret over the raw body and a
five-minute replay window before parsing. Bot tokens are stored only in the
AES-GCM credential envelope of the shared installation; installation and Slack
user identities are stored only as keyed hashes. OAuth handshakes expire after
15 minutes and are consumed once. Physical deletion is asynchronous:
`GET /api/cron/purge-slack-oauth-transactions` runs hourly at minute 50 under
`Authorization: Bearer $CRON_SECRET` and deletes a bounded batch of 100 expired
Slack transactions, whether or not Slack is enabled. Expired handshakes are also
deleted when the same owner starts another authorization and on account
deletion. The route returns one aggregate count, its `route_request` record adds
only `provider: slack` and the bounded `expiredOAuthTransactions` counter, and it
must never log the state hash, encrypted verifier or nonce, authorization code,
installation, Slack user, or Uredan owner identity. Outage or backlog can delay
physical deletion after eligibility, so this is not an exact 15-minute deletion
promise.

One owner's disconnect removes only their binding. Uredan purges the shared
bot credential and calls `auth.revoke` only when no other owner still depends
on that installation; an unconfirmed remote revocation is reported as such.
`app_uninstalled` and bot `tokens_revoked` purge the credential and revoke every
dependent binding idempotently. No path deletes a Uredan task or Slack object.

Rollback sets `UREDAN_SLACK_ENABLED=false`, which hides the Settings section and
fences new authorization and events. The additive `slack_installations`,
`slack_user_bindings`, and `slack_oauth_transactions` tables remain for a
forward fix.

### Azure DevOps Settings account-administration rollout gate

Azure DevOps is independently disabled by default. The current slices expose
authenticated Settings account administration (connect, callback,
account/resource readback, reconnect, manual resource refresh, versioned
resource selection, and local disconnect) plus default-off scheduled Boards and
Repos observation and the read-only `work_sources.available.list_v4` browser
route and MCP tool. Azure remains absent from the production provider registry,
while capture is explicit and local. With Boards or Repos on for an owner, the
Planner and Tasks Available work rail shows an Azure DevOps tab, capture uses
`work_sources.items.create_task_v3`, and task details read and unlink
provenance through the v3 source capabilities (migration 0056, additive).
Azure remains absent from the production provider registry. Keep Boards and
Repos `false` outside an explicitly reviewed cohort; Prepare is rejected by the
environment contract even if configured `true`. Turning a gate off hides the
tab and blocks new capture but keeps linked-task provenance and unlink.

Before an isolated Settings smoke, provide all of the following:

1. a canonical HTTPS `NEXT_PUBLIC_APP_URL` and the exact derived
   `/api/integrations/azure-devops/callback` redirect URI;
2. a separate multi-tenant Microsoft Entra application for the environment,
   restricted to organization-backed work or school accounts accepted by the
   Azure DevOps resource;
3. exactly the Azure DevOps delegated permissions `vso.profile`, `vso.work`,
   and `vso.code`, requested through the Azure DevOps resource `/.default`.
   Do not add Microsoft Graph, write/manage permissions, client credentials,
   PATs, legacy Azure DevOps OAuth, or Azure DevOps Server support;
4. the environment-specific work-source credential and provider-identity
   keyrings, with separate active 32-byte keys and any still-required historical
   keys; and
5. synthetic or isolated real-account evidence for first connect, partial
   consent followed by forced-consent repair, unsupported MSA return, duplicate
   callback, duplicate account, organization/project/repository selection,
   provider delay, resource disappearance, reconnect, read-only cleanup, and
   disconnect.

Enable `UREDAN_WORK_SOURCES_ENABLED=true` first, then
`UREDAN_AZURE_DEVOPS_ENABLED=true` only for the smallest comma-separated
`UREDAN_AZURE_DEVOPS_ROLLOUT_OWNER_IDS` cohort. A callback rechecks that cohort
before consuming its owner/session-bound transaction. Removing an owner or
turning off the provider therefore blocks callback, refresh, reconnect, and new
selection without making the callback a rollout bypass. After consuming a
fresh callback, the coordinator also rechecks writable entitlement and records
an error without exchanging the authorization code when access became
read-only. Disconnect remains an owner-scoped local cleanup route while the
provider gate is off or the planner is read-only.

Every connection receives the full fixed permission bundle. The Settings copy
must disclose that `vso.code` can read repository source even though Uredan's
adapter calls only its reviewed metadata endpoint and field allowlists and does
not retain source or diffs. Boards/Repos flags constrain only which allowlisted
resource calls and selections Uredan performs; they do not narrow the token.
Repos-only configuration still retains organization and project ancestors
because repository selection requires that hierarchy.
Every new selection revalidates the enabled direction, the complete healthy
selected ancestor chain, and current-revision repository omissions inside the
owner-locked database transaction. Deselect remains available when directions
are off, a claim is active, or a reconnect made the retained observation
revision stale.

OAuth credentials and PKCE/nonce payloads use the shared work-source
credential keyring. Entra object and Azure DevOps profile identities plus OAuth
session bindings use provider- and purpose-separated HMAC domains. Provider
labels, raw identifiers, authorization parameters, tokens, URLs, and provider
errors never enter telemetry. OAuth creation prunes expired Azure transactions
under the owner lock and rejects more than 20 retained transactions per owner;
the 15-minute expiry therefore remains bounded without depending on a cleanup
scheduler. Discovery begins in a persisted
Degraded/Syncing state; only a complete pass marks the connection Healthy.
Resource-scoped permission/unavailable failures stay on the smallest retained
resource. A repository-enumeration failure also retains a direction-scoped
organization/project omission, so a first-time Repos failure is not reported as
an empty healthy repository list and does not disable Boards. Connection-wide
permission, provider, and rate-limit failures remain connection health. A
future provider retry hint is persisted and manual refresh returns HTTP 429
with a bounded `Retry-After` until it expires. Callback, reconnect discovery,
and refresh acquire one database-backed connection claim before token or
provider work. A concurrent refresh returns HTTP 202 as coalesced without an
outbound request. Claim renewal, grant refresh, failure health, snapshot
confirmation, and cleanup are token-, expiry-, and revision-fenced; the
complete snapshot, omission replacement, Healthy transition, and claim
deletion commit atomically. Lease validity is decided from a fresh database
`clock_timestamp()` after the owner, connection, and claim locks are acquired,
not from a caller-captured time. Project enumeration stops before an eleventh
page for one organization and before the 500-resource connection cap can be
accumulated. Stored account labels use only the read adapter's validated Azure
profile label, never the broader Entra ID-token display name.

Rollback sets `UREDAN_AZURE_DEVOPS_ENABLED=false` first and leaves the shared
platform on while any Azure or GitHub account still needs Settings cleanup.
Disconnect purges the local encrypted grant and resource observations. Microsoft
Entra exposes no token-specific revocation endpoint for this flow, so the
response truthfully reports remote revocation as unconfirmed; operators and
owners must not interpret local cleanup as proof that tenant consent was
removed. Additive records remain available for a forward fix, and no Uredan
task or Azure DevOps resource is mutated.

### Azure DevOps scheduled work observation

Vercel registers `GET /api/cron/sync-azure-devops-work-sources` every two
minutes when `UREDAN_WORK_SOURCES_ENABLED`, `UREDAN_AZURE_DEVOPS_ENABLED` and
at least one of `UREDAN_AZURE_DEVOPS_BOARDS_ENABLED` or
`UREDAN_AZURE_DEVOPS_REPOS_ENABLED` are true in the staged Production build. The handler accepts only the exact
environment-specific Bearer `CRON_SECRET` (at least 32 characters) and no query
parameters. The trusted
`azure_devops.work_sync.run_v1` capability accepts no caller-selected owner,
connection or batch. It does nothing unless the shared platform, provider and
at least one of the Boards/Repos gates are on with valid configuration; when
`UREDAN_AZURE_DEVOPS_ROLLOUT_OWNER_IDS` is set, only that cohort is eligible.

A run picks at most four due connections, at most one per owner, ordered by
the oldest selected-scope confirmation. A connection is due when a selected,
available project or repository has no complete set confirmed in the last five
minutes, its persisted provider retry deadline has passed, no Settings or sync
discovery lease is active, and the owner is not being deleted. Each connection
takes the existing five-minute discovery lease, refreshes its Entra token if
needed, verifies the Azure DevOps profile, and processes scopes sequentially.
Boards lists work-item types and states, sends one category-aware WIQL query,
and hydrates exact fields in 200-item batches. Repos enumerates every active
pull request with bounded `$top`/`$skip` pages. Each complete scope set is
replaced under its exact grant revision and scope-chain versions; an omitted
item becomes stale and is never deleted, unlinked or allowed to change a task.

`Retry-After` on any response, including HTTP 200, stops the run before another
request. The deadline is persisted on the connection so manual Settings
refresh honors it too. Permission loss, removed resources, oversized scopes and
fenced write conflicts fail only their scope; the connection stays usable in
Settings. Reauthorization and identity mismatch use the existing Settings
recovery state. Failed or partial runs back off from five minutes, doubling to
a one-hour cap with ±20% jitter, in the separate
`azure_devops_work_sync_states` table (migration 0055, additive).

Responses and `job: sync-azure-devops-work-sources` records expose only
aggregate counts (attempted, processed, skipped, failed) and `healthy`; no
tenant, organization, project, repository, item, title, URL, WIQL or provider
body is logged. To retire the schedule, disable both Boards and Repos, or
disable the provider and all of its dependent capability gates. Release a
fresh Production build. An authorized call then exits as not configured.
Retained observations expire from Available work after their seven-day
retention deadline without touching tasks.

### Linear protected account-administration gate

Linear v1 is registered with an immutable canonical manifest fingerprint
`031ca367863cfa9e28f4049a4b786d6513bce2dc670929324760a4499d2fdbb5`.
Both provider gates remain default-off. Registration completes the manifest
prerequisite for the accepted synthetic-cohort sequence; it does not install
the publisher or establish full live certification. The OAuth adapter,
credential envelope, refresh repository and authenticated account coordinator
do not prove live provider conformance. Settings, the Available work panel,
desktop drag placement and versioned browser/MCP capture adapters are present;
configured-host synthetic verification is complete. The configured-default v2
review, minimal publisher and inline confirmation/retained-result composition
are implemented. Complete live provider and deployed connector certification
remain pending. Keep
`UREDAN_LINEAR_ENABLED=false` and `UREDAN_LINEAR_ISSUE_CREATE_ENABLED=false`
outside a recorded synthetic validation cohort until the complete live rollout
evidence passes. Do not enable these gates merely because registration, a
migration or a deterministic test passes.

The [2026-10-11 production validation amendment](./adr/0052-linear-work-sources-and-reviewed-issue-creation.md#production-validation-amendment-2026-10-11)
allows remaining implementation and a protected default-off deployment before
the second isolated workspace/user becomes available. The
[staged validation plan](./research/linear-production-validation-2026-10-11.md)
then permits only identified synthetic owners to validate the exact deployed
version, with read/create independently gated and separate production OAuth
credentials. Independent-identity evidence is deferred, not passed or waived;
complete it before expansion beyond that synthetic cohort. The separately versioned
`external_issues.publish_v2` browser route and `external_issue_publish_v2` MCP tool
install a fixed minimal dispatcher and reserved-UUID resolver with current
authority checks and the existing durable receipt coordinator. Frozen v1
publication remains unavailable. Preparation metadata remains uncertified;
the installed protocol relies on the bounded dated targeted-scope/default/exact
recovery evidence and the accepted synthetic-cohort sequence, not a digest or
flag alone. Task details now uses the separately versioned
`external_issue_reviews.prepare_v2` and `external_issue_review_prepare_v2` contract
to bind/disclose the configured team default or Triage. Frozen v1 remains exact;
preparation and metadata retain false publication/evidence flags. Task details
composes explicit Create and retained-result recovery through the installed v2
publisher; all production rollout gates remain default-off.

The owner's [final live-validation clarification](./adr/0052-linear-work-sources-and-reviewed-issue-creation.md#final-live-validation-sequencing-clarification-2026-10-11)
places remaining live tests and production setup after implementation. A test
owner is an ordinary authenticated Uredan account selected for the protected
allowlist and labeled test tasks; no new account type is required. Choose an
existing suitable account at that phase, with a disposable account for
account-deletion scenarios. Production account selection, OAuth app approval
and the deferred second Linear identity do not block code work, required PR
checks or default-off protected deployment. The
[implementation audit](./research/linear-production-validation-2026-10-11.md#implementation-readiness-audit-2026-10-11)
separates merged mechanisms from outstanding final evidence. Separate production
credentials/keys and individual consent remain required before the first live
cohort test; the current disabled deployment does not supply them.

V2 mutation fields are exactly the reserved UUID v4, team, optional project,
edited title and reviewed description including the Uredan backlink. There is
one create attempt, no automatic provider retry or attachment call. Current
browser/MCP principal, owner/write entitlement, account deletion, selected
team/project, immutable viewer/workspace, grant/scope revisions, policy and exact
configured-default review are checked before dispatch. Provider identity is read
before the mutation. Persist acknowledgement before local linking; any possible
mutation with an unconfirmed result retains Checking creation. Competing metadata
leases can stop a durable winner before mutation and return the authoritative
not-created result, requiring a fresh explicit review rather than a hidden retry.
Exact recovery reads only the stored reserved UUID through the original currently
authorized identity and recognized installed protocol fingerprint. New-create
disable permits that read; read-disable, missing access, changed tuple or unknown
fingerprint retains the hold. Acknowledged local linking requires only current
owner/write/deletion authority and survives both gates/disconnect. No migration
or environment variable is added; the existing additive content-free receipt
schema serves both versions. Rollback disables prospective gates, preserves
canonical tasks/links/receipts, and never repeats a provider mutation. Future
protocol changes must explicitly retain known resolver fingerprints rather than
interpreting an arbitrary persisted digest as certification.

The browser retains only the owner/task-scoped operation UUID in session storage
before sending one exact confirmed request. Closing the review, navigation or
reload never clears an uncertain result or triggers a second create. Null pending
discovery and failed exact reads do not prove noncreation. A canonical v2
preflight error may carry a strict task/operation-correlated `not_dispatched`
proof for that invocation only; after releasing that fresh reservation the client
rechecks pending state for a concurrent winner. Unmarked errors, malformed
responses and 5xx responses preserve the hold. Definitive noncreation requires a
fresh explicit review and UUID. The browser stores no review content, credential
or handle, and linking refreshes the task's retained source without changing its
title, notes, completion or placement. The
[confirmation impact brief](./research/linear-integration-ux.md#reviewed-linear-confirmation-and-retained-result-ux-impact-2026-10-11)
records the complete UI and recovery regression plan. Hosted synthetic smoke and
the deferred identity matrix remain outstanding rollout evidence.

The reserved configuration uses `UREDAN_WORK_SOURCES_ENABLED`,
`UREDAN_LINEAR_MODE=live`, an explicit environment-specific
`UREDAN_LINEAR_ROLLOUT_OWNER_IDS` cohort of at most 25 owners, and
`LINEAR_OAUTH_CLIENT_ID` / `LINEAR_OAUTH_CLIENT_SECRET`. Register the exact
`/api/integrations/linear/callback` URL on `NEXT_PUBLIC_APP_URL` in a separate
nonproduction OAuth application. Development/Preview use synthetic workspaces
and identities; never share production credentials or customer workspace data.
Only undeployed localhost may use HTTP. Every hosted callback uses HTTPS.

Prepare the isolated test application's public configuration with:

```sh
pnpm linear:oauth:manifest --environment development --origin http://localhost:3000 --output /tmp/uredan-development-oauth.json
```

Development mode rejects Uredan's canonical production hostnames and
registers only `/api/integrations/linear/callback` on the selected origin. Use
a separate OAuth application for each environment. Existing output files are
never overwritten.

For the accepted identified synthetic production cohort, prepare a separate
production application's public configuration:

```sh
pnpm linear:oauth:manifest --environment production --origin https://app.uredan.com --output /tmp/uredan-production-validation-oauth.json
```

Production mode accepts only the exact pinned app origin and registers only its
HTTPS callback. It names the app `Uredan Production Validation`, uses private
distribution by default and adds no client-credentials grant, webhook or scope.
Development/Preview output remains separate. Generation creates only a new
public file; it creates no application, production credential, consent,
deployment or rollout. Identify the synthetic Uredan owner and isolated Linear
target, review app creation, and keep all credentials/keyrings production-only
before enabling the staged cohort. A private app cannot be installed in another
workspace; explicit public distribution is a distinct administrator choice for
the deferred multi-workspace tests and never broadens the Uredan owner cohort.
Both runtime gates remain off until the recorded smoke sequence. The
[production setup impact brief](./research/linear-production-oauth-ux.md)
records the origin isolation and verification plan.

The developer homepage (`oauth.client_uri`) is always `https://uredan.com`.
Linear's live form rejects the HTTP localhost origin in that field, while
accepting the exact localhost callback. This public homepage metadata is
independent of callback isolation; it does not register a production callback
or grant production data access.

The manifest defaults to private distribution. Select `--distribution public`
only when the isolated multi-workspace tests require the same application to be
installable in another synthetic workspace. Public distribution is not an
Integration Directory listing or a user permission grant. Generate the matching
prefilled Linear administration URL by adding `--format setup-url` and choosing
a new output file. Open it only after checking the current synthetic workspace
and configuration; a maintainer completes login and reviews creation in Linear.
The generated app names are `Uredan Development`, `Uredan Preview` or `Uredan Production Validation`, because
Linear disallows its own name in OAuth application names.

The configuration includes only `authorization_code`; it contains no app actor,
client-credentials grant, scopes, webhook configuration, token or client secret.
The existing Uredan consent adapter still chooses individual-user PKCE, initial
`read` and the separate just-in-time `issues:create` upgrade. Keep generated
credentials in the environment-specific secret store using the existing
`LINEAR_OAUTH_CLIENT_ID` / `LINEAR_OAUTH_CLIENT_SECRET` keys; never add them to
the manifest, setup URL, issue, pull request or logs. Leave both Linear runtime
gates off. Successful manifest generation or schema validation does not prove
live OAuth, consent/refresh/revocation, field/default/UUID recovery conformance
or authorize runtime registration. See Linear's official
[manifest format](https://linear.app/developers/oauth-app-manifests).

Linear secrets use the provider-specific `uredan-linear-secret-v1` namespace,
owner/connection/purpose authenticated encryption, and independent
`UREDAN_LINEAR_CREDENTIAL_ACTIVE_KEY` / `UREDAN_LINEAR_CREDENTIAL_KEYS` and
`UREDAN_LINEAR_IDENTITY_ACTIVE_KEY` / `UREDAN_LINEAR_IDENTITY_KEYS` rings.
Generate separate 32-byte keys for each hosted environment; deterministic
`.env.example` values are local fixtures. Keep historical keys through a
reviewed rotation until all credentials and identity hashes have migrated.
Cleanup resolves credential material independently of rollout gates.

Initial consent requests only `read`, user actor, fresh consent and PKCE S256.
The separate reviewed-creation flow may request `read,issues:create`; the latter
also grants attachment authority at the provider, which Uredan must not use.
Token responses must contain exactly the requested scope set and a rotating
refresh token. The identity query projects only viewer and workspace UUIDs,
names and workspace URL key; GraphQL partial errors never confirm identity.

The additive `linear_credential_refresh_claims` table records a durable
connection-scoped 60-second lease and a digest of the expected encrypted grant
before any refresh request. Concurrent workers coalesce. An uncertain response
keeps the old encrypted token and original attempt deadline; retries may replay
that same token within 25 minutes, reserving five minutes of Linear's documented
30-minute grace for latency and clock skew. A worker may commit only while its
lease, credential digest, grant revision and owner remain current. Replay-window
expiry requires reconnect; it never starts another replay clock. Definitive
`invalid_grant`, refreshed scope mismatch and local replay exhaustion atomically
replace all encrypted-envelope fields with the non-secret `linear-erased-v1`
marker, clear token expiries, advance the grant revision and remove only that
account's refresh/discovery claims. Linear keyring versions are deterministic
`sha256-` IDs, so the marker cannot name a configured encryption key. Stale
workers cannot restore healthy status or store an old rotated token. Transient
and rate failures retain their credential, grant revision and original replay
deadline. Reconnect identity/selection, canonical tasks, source links and
uncertain/acknowledged publication receipts survive; acknowledged local linking
remains possible. No encryption key or remote revoke is needed for this local
erasure, and other accounts/providers are unaffected. Disconnect cascades local
claims without touching Linear objects. No schema/environment change is needed;
rollback keeps Linear off and requires explicit reconnect for an erased grant
rather than attempting to recover its former ciphertext.

Migration `0049_green_major_mapleleaf.sql` creates only this new table and its
constraints. Rollback leaves both gates off and retains the additive table for
a forward fix; no destructive migration or credential backfill is needed.
Remaining live consent/refresh/independent-identity and revocation blast-radius
cases remain part of LIN-08/LIN-12; bounded same-identity and issue-creation
evidence is recorded separately in the dated conformance records.

The private `linear-issue-provider-candidate` implements fixed candidate
`issueCreate` and exact UUID reads for protocol investigation. It is not
installed in the external-issue application runtime, and no configuration
flag, declared scope or digest installs it. Its five candidate fields and
individual creator/workspace/team/project/URL acknowledgement checks still
require the isolated live targeted-permission/default/identity/recovery verdict.
It makes one creation invocation per instance without retry; this supplements,
and cannot replace, the durable application dispatch fence. Production keeps
the unavailable protocol and preserves local acknowledged recovery. No live
provider mutation, certification or deployment enablement is established by
the candidate's deterministic tests or public-schema validation.

Migration `0051_linear_capture_receipts.sql` adds only the dedicated, minimal
Linear task-capture receipt table, its owner/link/resource/task foreign keys,
and a new-table index. Existing tables, constraints, and deployed GitHub/Gmail
writers remain unchanged. Capture resolves the exact owned resource and current
account grant/scope/observation under the connection and task-owner locks,
confirms only that resource, and commits its canonical task, local source link,
ordering and receipt together. A missing server entitlement/rollout assertion
keeps the writer unavailable. The versioned browser/MCP capture capability now
calls it after a bounded exact metadata refetch; hosted panel/drag certification
remains LIN-06/LIN-07 work. New capture still requires the exact registered
manifest, selected read grant and owner cohort. Registered v1 does not bypass
those runtime checks, and both provider gates remain default-off.

Capture handles use a ten-minute deadline minted from the database clock used
by resource resolution and the atomic writer. The app verifier allows at most
60 seconds of negative clock skew for its future-deadline sanity check, without
extending the signed deadline. PostgreSQL enforces that exact expiry before
resolution and again at the end of the task transaction. No clock tolerance
permits a late commit. Paging retains its original signed deadline.

Committed receipt replay returns the original local result without provider I/O
or task/projection writes; it remains owner- and entitlement-scoped and cannot
reuse a key for another request. Account disconnect preserves the receipt and
canonical task; permanent task/link or owner deletion cascades minimal receipts.
Rollback keeps both Linear gates off, leaves the additive table and retained
source/task information for a forward fix, and never rolls the database back
or writes a Linear issue/project. Live provider confirmation and rollout
certification remain unverified until LIN-08/LIN-12.

The protected coordinator provides connect, callback, account listing,
reconnect, targeted issue-permission and disconnect routes. OAuth state is
single-use, encrypted, owner/session bound and expires in ten minutes; expiry
is rechecked inside the atomic finalization transaction. A changed session,
read-only entitlement, unavailable cohort or disabled create gate cannot finish
an authorization handoff. The exact provider account and its initial empty
team selection commit together; no callback publishes a connected state with
missing workspace context. Reconnect preserves identity and prior selections.

Grant refresh failures update health only while their own credential digest,
claim and grant revision remain current. Transient failures persist backoff and
retain the original replay window; an older worker cannot revoke a newer
credential. Successful refresh restores a pending-discovery state when needed,
without claiming observed resources are fresh.

Disconnect and account deletion do not depend on rollout gates or writable
entitlement. They purge owned local credentials and OAuth/observation state
first, then attempt bounded remote revocation. Missing keys or unconfirmed
remote revocation never prevent local credential removal. Local purge failure
blocks Neon identity deletion. Minimal linked source identity remains on
connection disconnect; complete owner deletion removes owned Linear source
records, without issuing any Linear resource mutation.

An unretained duplicate or wrong-account consent handoff is not automatically
revoked: token revocation overlap across workspace grants remains unproven.
No such token is stored. LIN-08 must establish the shared grant/revocation blast
radius and recovery guidance before expanding hosted setup beyond the identified
synthetic validation cohort. Account
administration has explicit ADR 0052 exemptions in the capability manifest;
observation, capture and publication retain browser/MCP parity requirements.

### Linear scheduled read reconciliation

Vercel registers `GET /api/cron/sync-linear-work-sources` every minute when
`UREDAN_WORK_SOURCES_ENABLED` and `UREDAN_LINEAR_ENABLED` are true in the staged
Production build. The handler accepts only the exact environment-specific
Bearer `CRON_SECRET` (at least 32 characters), with no query parameters. The
separate trusted
`linear.reconciliation.run_v1` capability accepts no caller-selected owner,
connection or batch. Exact Linear manifest registration, both read flags, valid
Linear configuration and one to 25 unique `UREDAN_LINEAR_ROLLOUT_OWNER_IDS` are
required before any database or provider work, including on localhost. The
v1 registry entry is present, but registration alone starts no scheduled work;
both read flags and the explicit cohort remain required and default-off.

A run seeds at most 64 missing connection states and rotates at most four due
accounts by their last attempt. The queue gives selected accounts a two-minute
cooldown; the existing 120-second discovery lease owns actual provider work and
coalesces competing coordinators. A crash before acquiring that lease becomes
eligible after the cooldown. A crash during a read cannot commit progress and
recovers after the lease expires. Paused, disconnected, revoked, permission-
required, empty-resource and owner-deleting accounts are excluded; persisted provider backoff
and active discovery leases prevent requests. The route has a 180-second host
limit; each read retains the 110-second coordinator limit, 120-second provider
session, ten-second individual request limit, 250-request and 7,500-resource
budgets. Exact linked reads share those budgets. Exceeding a limit aborts the
entire account read and preserves its previous watermark. No provider cursor
is persisted or transferred between sessions.

Initial, grant/scope-changing and at-least-hour-old complete reads include
archived resources. Other confirmed accounts become due five minutes after
commit, requesting changes since the previous committed database lease start
minus two minutes. Complete absence stales only the current account's old
observations; incremental absence leaves unchanged observations alone. Up to
ten active source links are checked by exact provider UUID per pass, rotating
across completed and trashed tasks too. A validated null/out-of-scope response
stales only the current account's observation, retaining resource identity,
links and every local task field. Partial results, session/context or identity mismatch, stale
revision, expired/replaced lease, older projections and database failures never
advance progress. The final transaction commits observations, watermark,
complete-read time, rotation position, lease release and connection health
together. A changed scope/grant forces the next successful read to be complete.

Responses and `job: sync-linear-work-sources` records expose only bounded
aggregate counts and ages: attempted/confirmed/deferred/failed (zero to four),
resources (zero to 30,000 in responses), pendingConnections (zero to 1,000),
oldestSyncSeconds, oldestReconciliationSeconds, backlogLimited and healthy.
Ages use last committed progress, falling back to connection time for an
unconfirmed account. The bounded query inspects at most 1,001 eligible accounts,
clips counts and reports clipping. It includes backoff/leased accounts so a
persistent provider outage cannot look fresh. Excluded accounts need their
Settings recovery action and are not counted as eligible sync backlog. Numeric
telemetry rejects raw identities, URLs, text, fractions and out-of-bound values.

Each healthy run can serve four accounts per minute. Five-minute polling and
hourly complete reconciliation are eligibility targets, not unconditional
freshness promises: a large cohort, expensive pages, backoff or lock contention
can exceed them. Before enabling a hosted cohort, measure its account count,
resource/page sizes, rate-limit behavior and worst-case full-read duration. Keep
the cohort within verified capacity; do not enable larger cohorts merely
because the configuration allows 25 owners. Treat oldestSyncSeconds of at least
600 or oldestReconciliationSeconds of at least 7,200 for ten minutes as a ticket.
Page on failures, clipped backlog, a sync age of 3,600, complete age of 14,400,
or three missing one-minute ticks. The age/page thresholds return 503 with
healthy=false; ordinary deferral alone does not. Configure the checked-in alert
policy in the hosted log drain before enabling, then prove cadence and recovery
against a synthetic Linear workspace. Local tests prove neither live GraphQL
conformance nor production monitoring configuration.

To roll back Linear, disable `UREDAN_LINEAR_ENABLED` and its dependent
`UREDAN_LINEAR_ISSUE_CREATE_ENABLED` gate, then release a fresh Production
build. To roll back the entire work-source platform, disable its dependent
provider and capability gates along with `UREDAN_WORK_SOURCES_ENABLED`.
Authorized calls become inert, and local task access and retained provenance
continue.
Do not roll a watermark forward, bypass backoff, or delete a retained source
to clear an alert. Stop scheduling while
investigating oversized scopes, reduce the explicit cohort or selected read
scope through its supported controls, and retry after gates/permissions recover.
A new grant/scope receives a complete read. Migration
`0053_linear_connection_sync.sql` creates only the owned state table and its
indexes/constraints; disconnect and owner deletion cascade its rows. The older
application ignores that additive state. Forward-fix scheduled work without
renaming or dropping deployed columns. Optional webhooks and outbound
publication remain separately gated.

Exact project refetch keeps the fixed selected-team join. A complete empty join
with validated viewer/workspace, named UUID, project URL/kind and complete
team/member responses marks only that account's observation stale. It supplies
no replacement projection or provider-deletion claim and does not degrade other
confirmed resources. A later valid exact projection restores its availability.
Malformed, partial or foreign responses still fail the bounded refresh. Retained
tasks/links and prospective publication recovery authority are unchanged. See the
[scope-loss impact brief](./research/linear-integration-ux.md#exact-project-selected-scope-loss-ux-impact-2026-10-11).

### Linear scheduled retention

Vercel invokes `GET /api/cron/purge-linear-retention` every five minutes. It
requires the existing environment-specific `CRON_SECRET` as an exact Bearer
credential with at least 32 characters. Authorization precedes database access;
query parameters are rejected. Never put the credential in a URL or log it.
The route constructs the separate trusted internal principal and calls
`linear.retention.run_v1`; ordinary browser/MCP principals cannot run it. This
ADR 0052 internal-operations exemption authorizes only local retention.

An empty and healthy sweep can skip the intervening five-minute tick. The next
ten-minute repair slot discovers newly eligible rows directly in Postgres.
Nonempty batches, claims still in progress and degraded results keep the
five-minute drain cadence. OAuth and projection expiry predicates, the
physical-deletion grace and the 24-hour retention objective apply as before.

Each run discovers up to 64 candidate rows in each of three categories and
claims at most four queued owners. It removes up to 100 expired OAuth
transactions, 100 expired unlinked observations and 100 expired unlinked
metadata records per owner in one transaction. OAuth expiry remains ten
minutes, including consumed/result-replay rows. Unlinked content expires after
seven days; physical projection deletion has an eleven-minute grace to avoid
reusing observation authority while a ten-minute capture handle remains live.
Metadata is deleted only after all observations are gone. An active source link
protects provenance for active, completed and trashed tasks. No task, resource
identity, source link, capture receipt or credential is a retention target.

The new `linear_maintenance_owners` queue orders available owners by their last
attempt and owner UUID. Busy, failing and partially drained owners rotate
instead of holding a global batch open. Claims last two minutes; completion
requires the exact owner/token and an unexpired lease. A crash needs no manual
queue edit: a later run can reclaim it. Owner deletion clears the queue. Purge
transactions use a three-second statement timeout and 500 ms lock timeout;
discovery/completion use five-second statement timeouts and the same lock
timeout. Purge takes the existing owner locks without waiting and respects the
account-deletion fence. A failure rolls back that owner's three content
categories, while other owners may succeed. The route's maximum duration is
60 seconds.

Content-free `job: purge-linear-retention` database runs and responses contain
`attempted`/`claimed`, `processed`, `skipped`, `failed`, the three deleted-row
counts, `pendingOwners`, `backlogLimited`, `oldestPendingSeconds` and `healthy`.
The backlog count covers discovered queued owners, is capped at 1,000 and
signals clipping separately. The age measures the oldest queued demand's
initial eligible time and stays conservative while an owner remains queued;
it is not an inventory of every expired row or undiscovered owner. No owner
UUID, lease token, provider content or credential enters a response or log.
Any owner failure, clipped backlog or age of at least 24 hours returns 503 with
`healthy: false`; database/discovery failures return a generic 500. A busy owner
below that age remains queued and may return 200.

Alert on any failed run, missing records for two consecutive scheduled ticks,
no database attempt for 20 minutes, clipped backlog or queue age reaching
twelve hours. Treat 24 hours as the
retention objective breach and investigate before enabling new capture. Four
owner passes per five-minute tick give a theoretical ceiling of 1,152 owner
passes per day, with at most 100 rows per category per pass. This is a capacity
bound, not evidence of a deployed 24-hour purge guarantee: retries, large
owners, discovery scans and missed runs lower throughput. Before hosted rollout,
measure representative due-row/owner volume, query plans, duration, sustained
drain rate and the discovery backlog on an isolated synthetic database. Existing
table indexes are unchanged; a needed online index or capacity change requires
its own reviewed migration/design rather than disabling timeouts.

Recovery first restores the database/scheduler and checks content-free records.
An operator may repeat the same authenticated route without parameters. The
route log can report `database: skipped` on an idle tick. During an incident use the
rollback switch below to resume direct checks. Leases, owner locks and row
predicates make overlapping calls safe. Do not
extend deadlines, reset OAuth state, bypass deletion fences or bulk-delete
source records. Cleanup calls no Linear endpoints and needs no Linear keys,
registration or enabled rollout gates.
Run it when the connector is disabled as well as enabled. Verify actual hosted
Cron execution and alert delivery separately; deterministic route/PostgreSQL
tests prove implementation behavior, not deployment certification.

Migration `0052_linear_retention_queue.sql` creates only the new queue, its
foreign key/check and new-table indexes. Apply the checked-in chain through the
serialized release. Rollback may remove the schedule/route in a compatible
application release while preserving the additive table for a forward fix;
no table/index drop, credential backfill or destructive rollback is required.
Polling, access-loss reconciliation, publication-state retention and live
provider certification remain separate LIN-11/LIN-12 work.

### AI task-suggestion availability

Manual duration, existing-label, grouping-title, and automatic new-task
duration suggestions use `openai/gpt-6-luna` through Vercel AI Gateway whenever
the dedicated server-only `UREDAN_TASK_SUGGESTIONS_AI_GATEWAY_API_KEY` is
configured. Production requires this credential; Development may
omit it and retain complete manual controls. Use separate scoped keys, an
OpenAI-only provider route, bounded budget, provider-default API no-training
policy with data sharing off, and content-free application and Gateway logs.
Standard provider abuse-monitoring retention may apply; no ZDR claim is made.

`UREDAN_AI_TASK_SUGGESTIONS_ENABLED` is retired and ignored by runtime code.
Remove its hosted entries before the next release so the environment inventory
matches the checked-in contract. Existing immutable deployments retain their
captured environment. Never print credentials or copy them between environments.
The owner may still disable automatic new-task duration in Planning settings.

Use the protected exact-SHA release workflow. Verify its hosted environment
audit, promoted deployment and alias, authenticated
`aiTaskSuggestionsEnabled: true` payload, manual time/label/grouping controls,
automatic-duration bypass, read-only/offline absence, and synthetic
provider-failure/manual-fallback behavior. Read back content-free telemetry.
Configuration alone is not proof of a live release. Reverting the reviewed
change restores the previous runtime contract; an operational credential-removal
rollback also needs a compatible reviewed environment contract and exact-SHA
release, never a protected-gate bypass.

**Copy for assistant**, **Open in Codex**, and device-local Assistant copy
settings are available under ADR 0033's 2026-10-03 local-export amendment. They
prepare the selected task's visible Markdown for review; no prompt is submitted
and no client grant is created. Broader MCP/public-host access remains governed
by its independent cohort, consent, and provider-policy gates.

### Reminder delivery rollout gate

Reminder rules and delivery state may be deployed before Web Push, but the
notification channel stays unavailable unless `UREDAN_WEB_PUSH_ENABLED=true`
and exactly one delivery mode is active. Production uses
`UREDAN_REMINDER_DELIVERY_SCHEDULED=true` and leaves manual smoke delivery
disabled. Scheduled delivery requires `CRON_SECRET` and a separate `RATE_LIMIT_SECRET`, each at
least 32 characters, plus a valid matching VAPID key pair and contact subject.
Generate dedicated, environment-specific pairs with `pnpm push:keys`; never
copy a private key between environments or into logs. Rotation is a
delivery migration: disable the relevant mode, replace the pair, deploy, and
let each browser explicitly enable notifications again. Subscriptions record
the public key they were created with, so stale-key subscriptions never count
as available delivery channels.

The authorized endpoint is `GET /api/cron/deliver-reminders`. In Production,
`apps/app/vercel.mjs` registers it once per minute and Vercel supplies
`Authorization: Bearer $CRON_SECRET`; each invocation claims at most ten due
reminders on a due or repair sweep and retries failed browser handoffs only within one hour. The
authenticated scheduler rate limit allows three times the nominal cadence so
provider retries or overlapping invocations do not block the next minute.

The batch remains bounded at ten. Its first pass claims at most one oldest due
reminder per owner, then fills spare capacity with the remaining globally
oldest eligible reminders. `task_reminders_due_schedule_idx` covers the global
scan. Production prepares that exact index concurrently before the ordinary
hash-verified migration records it; disposable CI databases create it
transactionally. ADR 0025 records the fairness,
query-plan, rollback, and environment-isolation decisions.

Subscription endpoints are restricted to the browser push-service hosts
documented by
[Apple](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers),
[Firebase](https://firebase.google.com/docs/cloud-messaging/web/get-started),
[Mozilla](https://blog.mozilla.org/services/2016/04/04/using-vapid-with-webpush/),
and
[Microsoft](https://learn.microsoft.com/en-us/windows/apps/develop/notifications/push-notifications/push-quickstart).
Redirects and unknown, private, link-local, localhost, and IP destinations fail
closed. The payload contains only a task identifier, an opaque delivery key,
and generic copy.

Do not call the channel production-ready until background delivery, permission
denial/recovery, click-through current state, duplicate suppression, VAPID
rotation, subscription expiry, and service-worker updates pass on the supported
desktop browsers and installed mobile PWAs over production HTTPS. Push-service,
browser, and operating-system acceptance can still delay or suppress a
notification; the UI states this explicitly.

### Calendar and reminder database wakeups

Production checks one tiny private Blob record per job under
`internal/due-work/v1/` using the existing attachment store token. Calendar,
reminders, GitHub reconciliation and Linear retention share the mechanism.
Each record contains an opaque write
generation, deployment identity, and next due and repair times. Reads bypass
the Blob cache and writes use an ETag precondition. The cron authenticates first.
A valid future deadline suppresses the database-backed rate limiter and worker
on that invocation. Absent or malformed records trigger repair. Read failures
use the ordinary authorized tick while storage is unavailable. The
database remains the source of all claim decisions, cancellation, delivery
receipts, leases, and Calendar work eligibility.

A full sweep checks authoritative demand and schedules repair for the next
ten-minute UTC boundary, so quiet jobs share a Neon active window. A missed mutation signal can delay a due
reminder or a newly due Calendar job until that sweep, plus platform cron
jitter. Normal writes advance the wakeup before the next minute. The reminder
writer holds a shared transaction lock while it publishes, so a cron snapshot
cannot make a record dormant while the new schedule is uncommitted. Calendar
mutations signal after persistence, including push only after existing
validation and a successful due-state update. Due jobs run the existing
bounded Calendar maintenance as well. If it reports retention or credential
rotation backlog, the next minute runs another sweep. Manual Preview delivery
and explicit Calendar key retirement use the ordinary direct worker path.
GitHub and Linear keep their five-minute schedule and use Postgres immediately
when the deadline is due. New Linear expiry is discovered by repair. A Linear
run that sees active cleanup or backlog advances the next tick even if another
run concurrently observed an empty queue.

On the promoted app, compare `route_request` records with
`database: skipped, phase: idle` and `database: attempted`. Investigate
`due_work_wakeup_failed` by job and phase. Check Neon endpoint state from
the management API without opening a SQL connection. An idle cron gap can
permit suspension. Live Calendar work, reminders, other maintenance and
authenticated traffic can still wake the database.

After changing schedules, check the first hourly cleanup for each route.
Switching between its new and old minute can skip a run in the transition
hour. Compare Calendar due age, p95 freshness, claim counts, provider errors
and reminder handoff latency against matched traffic. A full batch keeps the
next minute active to drain overflow. Compare Neon compute usage over the same
period. If freshness, backlog or delivery regresses, restore the previous
schedule through the normal protected release. No data rewrite is needed.

For rollback set `UREDAN_DUE_WORK_WAKEUPS_DISABLED=true` on Production and
deploy through the protected exact-SHA flow. Cron registrations keep their
existing schedules. Confirm runtime database attempts and the existing job
health signals. Remove the flag through the same release path to resume Blob
gating. The deadlines are deployment-bound and can be rebuilt from Postgres
after a deploy or rollback. The wakeup change needs no schema migration.

### Import staging cleanup

`GET /api/cron/purge-import-previews` is a direct internal operation protected
by `Authorization: Bearer $CRON_SECRET`. `apps/app/vercel.mjs` registers it
once per day. Each invocation removes a
bounded, deterministic oldest-first set of expired `preview_ready` staging
rows and returns content-free counts only. Repeated and overlapping
invocations are safe; committing, committed, cancelled, and unexpired batches
are not purged.

Commit eligibility still ends at each batch's stored expiry. Physical staging
deletion is asynchronous: owner-scoped import preview/status access also
performs opportunistic cleanup, while the scheduled sweep normally observes
the rest on its next successful daily invocation. An unsuccessful run or
bounded backlog can delay cleanup further, so this is deliberately not
described as exact 24-hour deletion. Do not log the route request, staged row
payloads, source identifiers, filenames, titles, notes, labels, or checklist
content from application code.

### Sync history retention

`GET /api/cron/purge-sync-history` is a direct internal operation protected by
`Authorization: Bearer $CRON_SECRET`. `apps/app/vercel.mjs` registers it
hourly at minute 20, and `pnpm check:architecture` requires that schedule. It
implements the retention rules of the
[2026-11-08 amendment to ADR 0010](./adr/0010-offline-first-task-sync.md#2026-11-08-sync-server-cost-and-retention-amendment):

- it enrolls owners without retention state, then claims due owners in rounds
  of 25 with `for update skip locked`, so overlapping invocations never
  process one owner twice;
- for each owner, under the owner sync lock, it promotes a checkpoint older
  than 30 days to the change horizon, deletes at most 1,000 `task_changes` rows
  below the horizon that a later change of the same task supersedes, and
  deletes at most 1,000 `sync_mutation_receipts` older than 90 days while
  raising that client's pruned-sequence horizon and recording the sequences
  below it that never had a receipt (the newest 512), so a change set aside
  before upload still applies when it is restored;
- an owner that filled a batch runs again in the same invocation or the next
  one; otherwise it is revisited a day later. A failed owner is retried an
  hour later and makes the response `503`.

The latest change of every task is never deleted, so a pull from any cursor
stays correct even on a rollback build without the horizon check. Responses
and telemetry carry aggregate counts only. Do not prune these tables by hand:
deleting a receipt without raising its client horizon lets a late replay apply
a stale change again, and deleting a task's latest change hides it from
replicas. A restore rewinds this state together with the data; see
[docs/recovery.md](./recovery.md#backup-deletion-limits).

### Offline sync kind switches

`UREDAN_SYNC_ENTITY_KINDS` and `UREDAN_SYNC_MUTATION_KINDS` turn on the offline
sync kinds added after revision 2 (ADR 0055). Both are empty in production
until each kind's own turn-on change. The gate rules are in
[docs/offline-planner-replica.md](./offline-planner-replica.md#mutation-kind-gates).

**Turning a kind on:**

- Turn on one kind per change, after that kind's verification passes.
- Turn on an entity kind's reads before any write kind that depends on them.
- A write kind gated by an entity kind is on only while both variables list
  their kinds: the entity kind in `UREDAN_SYNC_ENTITY_KINDS`, and the write
  kind in `UREDAN_SYNC_MUTATION_KINDS`.
- Kinds registered behind `UREDAN_SYNC_MUTATION_KINDS` alone, all off:
  `set-status` and `set-list-labels` (Track C), and `set-organization-order`
  (Track B step B5). `SYNC_MUTATION_SWITCH_KINDS`
  in `scripts/check-environment-contract.mjs` lists every switchable kind.
- `set-status` has its turn-on change. List it only after `status-catalog`
  (below) is on and verified, because the Status controls read the cached
  workflows. Once listed, choosing a Status in Planner, Tasks, or task details,
  for one task, a selection, or a task captured on the device, saves on the
  device at once and uploads as one `set-status`. Offline it saves without the
  "Connect to the internet to change status." note. A Complete status completes
  the task and any other status reopens it, as online. The server checks each
  choice under the owner lock: a choice changed on another device, a removed
  status, a status whose category changed, or a task that moved to another List
  goes to Review with its reason. Renames and colour changes still apply. Review
  offers Retry where this device's cached workflow can rebuild the change, and
  says when it will. A resent choice settles from its receipt.
  - **Verify** once both are listed. Online in Planner or Tasks, choose a Status
    on a task in a List with Statuses on: the card shows it at once, `/api/sync`
    uploads one `set-status`, and a reload shows it from the server. Then go
    offline and choose another: it saves without the connection note, and
    uploads on reconnecting.
  - **Known scale limit.** A workflow edit, in Settings or through a
    `statuses_update` MCP tool, refreshes every affected task row in its own
    transaction, because `set-status` needs current rows: a stale one would make
    a choice of the status it showed a lost no-op. That holds the owner lock
    about 0.1 ms longer per affected task. Measured with the opt-in sync-cost
    benchmark (`UREDAN_RUN_SYNC_COST=1` and `UREDAN_SYNC_COST_TASKS=5000`, under
    a load average of about 50, so upper bounds), a global edit's transaction
    took 239 ms for 2,500 affected tasks and up to 515 ms for 5,000. Expect
    about 5 s for an owner with 50,000 tasks. Meanwhile that owner's other
    writes wait, including a sync that uploads changes; an ordinary pull and
    other owners don't. Each of the owner's devices then pulls about one task
    bootstrap's worth of rows: at 5,000 tasks, 5,000 rows in 50 requests, 7.4
    MB, and about 5 s. A List's own workflow edit touches only that List's
    tasks. The refresh has been live since 2026-12-12 whatever the switches say,
    so removing `set-status` doesn't shorten it.
  - **Watch** `planner_sync_completed` records whose `mutationKinds` count
    `set-status`. Their `resultStatuses` and `resultReasons` count every change
    in the request, not only Status choices, so they can't be attributed to
    `set-status` alone: compare those requests' conflicts with the days before,
    and look in Review for the reasons. A `durationMs` of several seconds points
    at a sync that waited behind a workflow edit. Each workflow save emits a
    `route_request` record with `route` `/api/task-system/statuses` and `method`
    `PATCH` (#880); its `durationMs` includes the time it held the
    owner lock. Saves or waits of several seconds for large owners are the sign
    to plan a forward fix that shortens the refresh. Also compare
    `planner_sync_failed` with the days before.
  - **Roll back** by removing `set-status` from `UREDAN_SYNC_MUTATION_KINDS`,
    and leave `status-catalog` listed. New Status choices then save through the
    server online, and offline the picker shows the connection note again.
    - **Queued choices hold their tasks.** The server holds a choice already
      queued in a browser (a `deferred` result, `gate-closed`), and with it
      every later queued change to the same task, such as an edit, a move, a
      completion, or a label.
    - **Checklist changes spread the hold.** The server holds every record a
      held change writes, and then every later change that writes one of
      those records. Most kinds write only their own task, but five checklist
      kinds also write other tasks: `checklist-add` (the new items' tasks),
      `checklist-remove` and `checklist-restore` (the item's task and its
      Trash record), `split-duration` (the split copy), and
      `group-as-checklist` (the grouped sources). So a later one of these on a
      held task, or one that includes a held task (a group with it as a
      source), holds those other tasks too, and their later changes in turn.
      `checklist-reorder` writes only its own task. Tasks no held change
      reaches sync as usual.
    - **What users see.** On that device those tasks keep the local changes,
      and the sync status counts them as waiting, with no error and nothing in
      Review's conflicts. Other devices don't see those changes. They wait
      until `set-status` is listed again, then apply in order. The only way to
      release them sooner is for the user to open the sync status's **Review
      queued changes** and choose **Remove from queue** for the task. That
      drops the task's whole queue from the upload, the Status choice
      included, and keeps a copy on the device.
    - **Watch** `gateHeldMutationCount` on `planner_sync_completed`: the
      changes each request left held, including those the checklist kinds
      spread the hold to. It stays above zero while any device holds a queued
      choice, so keep the rollback short and list `set-status` again once the
      forward fix ships.
- `set-list-labels` has its turn-on change. List it only after Track B's
  `label` entity kind is on and verified, in its own turn-on change, because
  every List-label control reads the cached labels. Without that cache, listing
  `set-list-labels` changes nothing in browsers: each List-label change keeps
  the online request, and offline still needs a connection. Once both are
  listed, adding or removing a List label saves on the device at once and
  uploads as one `set-list-labels`, online as offline.
  - **Where.** The Labels picker on Planner and Tasks cards, the card menus,
    the Tasks context menu and More actions, and the details label editor.
    Planner and Tasks Quick Add and the Tasks view composer save a task's
    List labels with the task itself, and the server applies the create, its
    List, its labels, then its List labels. Duplicate queues the source's
    List labels with the copy only when the cache holds each one, unarchived,
    in the copy's List. Otherwise it keeps the request after the copy, and
    offline it still says the List labels can be copied only while online.
    Checklist tasks, which the replica does not hold, keep the online
    request.
  - **Offline**, the pickers, card menus, and details editor no longer
    disable a List's labels with their connection reason, and the composers
    no longer leave a List's labels out.
  - **Refusals and conflicts.** A choice the server would refuse is refused
    on the device before anything is saved, in the server's words, such as
    "Restore the archived label before assigning it.". The server checks each
    change under the owner lock: a task that moved to another List, a label
    removed or archived on another device, an archived List, or labels
    changed on another device since the change was made goes to Review with
    its reason.
  - **Verify** once both are listed. Online in Planner or Tasks, add a label
    from a task's List: the card shows it at once, `/api/sync` uploads one
    `set-list-labels`, no `PUT` to `/api/task-system/tasks/<id>/list-labels` is
    sent, and a reload shows it from the server. Then go offline and remove it:
    the picker still offers the List's labels, the change saves, and it uploads
    on reconnecting. Still offline, Quick Add a task with a List and one of its
    labels: the card shows the label, and on reconnecting `/api/sync` uploads
    `create`, `assign-list`, then `set-list-labels` for it.
  - **Watch** `planner_sync_completed` records whose `mutationKinds` count
    `set-list-labels`. Their `resultStatuses` and `resultReasons` count every
    change in the request, so compare those requests' conflicts with the days
    before, and look in Review for the reasons. Also compare
    `planner_sync_failed` with the days before.
  - **Roll back** by removing `set-list-labels` from
    `UREDAN_SYNC_MUTATION_KINDS`, and leave `label` listed. New List-label
    changes then use the online request, offline the pickers and composers
    disable a List's labels again, and a capture applies its List labels
    with the request after its create, as before.
    - **Queued changes hold their tasks.** The server holds a List-label
      change already queued in a browser (a `deferred` result,
      `gate-closed`), and with it every later queued change to the same task,
      such as an edit, a move, a completion, or a Status. A task captured with
      List labels still syncs its create, List, and global labels, which come
      first; its List labels and what follows wait.
    - **Checklist changes spread the hold**, as for `set-status`:
      `checklist-add`, `checklist-remove`, `checklist-restore`,
      `split-duration`, and `group-as-checklist` also write other tasks, so a
      later one of these on, or including, a held task holds those tasks too,
      and their later changes in turn.
    - **What users see.** On that device those tasks keep the local changes,
      and the sync status counts them as waiting, with no error and nothing in
      Review's conflicts. They wait until `set-list-labels` is listed again,
      then apply in order. The only way to release them sooner is the sync
      status's **Review queued changes**, then **Remove from queue** for the
      task, which drops the task's whole queue from the upload and keeps a
      copy on the device.
    - **Watch** `gateHeldMutationCount` on `planner_sync_completed`, which
      counts every held change, the spread included. It stays above zero
      while any device holds a queued List-label change, so keep the rollback
      short.
- `SYNC_ENTITY_KINDS` in the same script lists every entity kind that
  `UREDAN_SYNC_ENTITY_KINDS` accepts. `attachment` (Track E, ADR 0056) is
  registered and off until its own turn-on change.
- The read-only `status-catalog` entity kind (Track C, ADR 0032) is off until
  `UREDAN_SYNC_ENTITY_KINDS` lists it. Turn it on before `set-status`, whose
  picker reads the cached catalog.
- `status-catalog` has its turn-on change. Listing it sends each device the
  owner's Status workflows, as one snapshot and then as changes: the global
  one, and a row for each List whose Status settings were saved, a few small
  rows per owner. The snapshot carries
  every workflow, including those written before the kind existed. Browsers
  change nothing visible while `set-status` is not listed: each Status control
  reads the cached workflows only when a Status choice would save on the
  device.
  - **Verify** in a signed-in browser with DevTools open. An `/api/sync`
    response's `x-uredan-sync-features` header lists `status-catalog`, and a
    later response carries an `entitySnapshots` page with `entityKind`
    `status-catalog`. Under Application, IndexedDB,
    `uredan-planner-replica-v1`, the `statusCatalogs` store holds the global
    workflow, plus one row for each List whose Status settings were saved.
    That includes a List with a workflow of its own and a List that inherits
    the global workflow with settings of its own, whose row is marked
    `inherited`. Those inheriting rows are expected, not extra; a List never
    configured has no row. After a status is renamed in Settings, the next
    pull's `changes` carry that workflow's `entity-upsert` and the affected
    tasks' rows, and the store shows the new name.
  - **Watch** `planner_sync_failed` and `planner_sync_validation_failed`
    against the days before. A rise in either right after listing it points at
    this kind.
  - **Roll back** by removing `status-catalog` from `UREDAN_SYNC_ENTITY_KINDS`.
    Browsers drop its floor and stop reading the cache, and the stored rows
    wait for the next snapshot. While `set-status` is listed without it, a
    Status choice saves through the server online and needs a connection
    offline, and Review offers no Retry for a Status conflict until the cache
    returns. Nothing queued is lost.
- Track D's kinds (ADR 0034, 2026-11-08 amendment) are registered behind
  `UREDAN_SYNC_MUTATION_KINDS` alone, all off: `checklist-add`,
  `checklist-reorder`, `checklist-remove`, `checklist-restore`,
  `split-duration`, and `group-as-checklist`. `split-duration` and
  `group-as-checklist` each take effect on their own.
- **List the four `checklist-` kinds together, in one change.** Browsers save
  checklist item changes on the device only while all four are listed, because
  the checklist reads its items from one place. With a subset listed, every
  item command keeps its online path, so the subset changes nothing in
  browsers. List them only once each has its turn-on change.
- `checklist-add` has its turn-on change. Review's Retry rebuilds a conflicted
  add over the parent as it is now, and never adds fewer items: a rule the
  parent now breaks leaves the add for Discard. A resent add settles from its
  receipt without adding the items twice. Once the four are listed, verify by
  adding two items to a task's checklist online in Planner or Tasks: both show
  at once, `/api/sync` uploads one `checklist-add`, and a reload shows them from
  the server. To roll back, remove the four as described below. Changes already
  queued in browsers then wait until they are listed again.
- `checklist-reorder` has its turn-on change. Review's Retry moves the same item
  between the same neighbours over the parent as it is now; nothing refuses a
  move, and an item that left the checklist or is already in place clears the
  change. A resent move settles from its receipt, and a move resent under a new
  ID keeps the order it set. Once the four are listed, verify by dragging an
  item, or choosing **Move down** in its menu, in a task's checklist online in
  Planner or Tasks: it moves at once, `/api/sync` uploads one
  `checklist-reorder`, and a reload shows the new order from the server. Roll
  back as for `checklist-add`.
- `checklist-remove` has its turn-on change. Review's Retry removes the same
  item again over the parent as it is now, which moves its child to Trash;
  nothing refuses a removal, and an item that already left the checklist
  clears the change. A resent removal settles from its receipt, and one resent
  under a new ID writes nothing. Once the four are listed, verify by choosing
  **Delete** in an item's menu in a task's checklist online in Planner or
  Tasks: the item leaves at once, **Undo** appears, `/api/sync` uploads one
  `checklist-remove`, and a reload shows the child in Trash. Roll back as for
  `checklist-add`.
- `checklist-restore` has its turn-on change, and with it all four item kinds
  have theirs. A conflicted restore is Discard only, and Review doesn't offer
  Retry. It conflicts when the child was deleted forever, or joined another
  checklist or gained items of its own, so the item stays removed. A resent
  restore settles from its receipt without restoring twice. Once the four are
  listed, verify by deleting an item online in Planner or Tasks and choosing
  **Undo**: the item returns between its neighbours at once, `/api/sync`
  uploads one `checklist-restore`, and a reload shows it back on the checklist.
  Roll back as for `checklist-add`.
- `split-duration` has its turn-on change, and takes effect on its own. A
  conflicted split is Discard only: Review offers neither Retry nor a second
  split. It conflicts when the estimate changed, or a split rule now refuses
  the task (completed, recurring, or a checklist item); Review says which. The
  device shows the task as the server has it, with no copy, and Discard removes
  the split from Review. A resent split
  settles from its receipt without a second copy. While it is not listed,
  **Split task** in task details says "Connect to the internet to split this
  task." offline. Once listed, verify by choosing **Split task** in the details
  of a task with planned time, online in Planner or Tasks, and **Create split
  task**: both tasks show at once with the chosen durations, `/api/sync`
  uploads one `split-duration`, and a reload shows both from the server. Then
  go offline and split again: it saves on this device without a connection
  note, and uploads on reconnecting. To roll back, remove `split-duration` from
  `UREDAN_SYNC_MUTATION_KINDS`. Splits already queued in browsers then wait
  until it is listed again, and an offline split shows the connection note.
- `group-as-checklist` has its turn-on change, and with it all six Track D
  kinds have theirs. It takes effect on its own. Review offers **Group again**
  when the selected tasks only moved to another List or day together: it
  groups the same tasks, in the same order, where they are now, and names that
  List and day, and any task it takes out of a List or day another device moved
  it to. When they no longer share the day or List they shared, when
  one was deleted or moved to Trash, or when a grouping rule now refuses one,
  Review says why and offers only Discard: Group again never groups fewer
  tasks, and never pulls a task out of where another device put it. A resent
  group settles from its receipt without grouping twice. Once listed, verify by
  selecting two tasks online in Planner or Tasks and choosing **Group as
  checklist**: the parent shows at once with both as its items, `/api/sync`
  uploads one `group-as-checklist`, and a reload shows the group from the
  server. Then go offline and group two more: it saves on this device and
  uploads on reconnecting. To roll back, remove `group-as-checklist` from
  `UREDAN_SYNC_MUTATION_KINDS`. Groups already queued in browsers then wait
  until it is listed again, and grouping offline needs a connection again.
- Kinds gated by an entity kind, all off: `list-create`, `list-update`,
  `list-move`, and `list-set-archived` (Track B). Each also needs `list` in
  `UREDAN_SYNC_ENTITY_KINDS`.
- **List the four `list-` kinds together, in one change.** The Tasks sidebar
  saves List edits on the device, and shows the device's Lists, only while all
  four are listed. Otherwise it shows the server's Lists, and a List created on
  the device would be missing from it until sync. With a subset listed, every
  List command keeps its online path, so the subset changes nothing in
  browsers. List them only once each has its turn-on change.
- `list` and the four `list-` kinds have their turn-on change, in two steps:
  first `list` in `UREDAN_SYNC_ENTITY_KINDS`, then, once it is verified, the
  four `list-` kinds in `UREDAN_SYNC_MUTATION_KINDS` together. Listing `list`
  sends each device the owner's Lists, archived ones included, as one snapshot
  and then as changes: name, icon, colour, parent, order, archive time, whether
  it has a custom icon, and version. Browsers change nothing visible while the
  four `list-` kinds are not all listed: the Tasks sidebar and Planner's List
  pickers read the cached Lists only while List edits save on the device, and
  Review only to retry a List conflict, which only those kinds create.
  - **What users see** once all five are listed. In the Tasks sidebar,
    **Create a List**, **Edit List** (name, icon, colour, parent), **Archive
    List**, **Restore**, the archive toast's **Undo**, and a **Move up**,
    **Move down**, **Nest under previous**, **Move out**, or drag that moves
    one List save on the device at once and upload as one `list-` change each,
    online as offline. Offline they stay enabled, where they said "Connect to
    the internet to change Lists.", and the sidebar shows the device's Lists,
    with its queued changes. Planner's List pickers (Quick Add, task details,
    the day and Braindump composers, and the quick links) offer the same
    Lists (Track B step B7).
  - **Stays online.** **Delete List**, its Undo, custom List icons, and a
    reorder that moves more than one List keep their requests, and offline
    still need a connection.
  - **Planner (B7).** Planner reads the cached Lists over its own server read,
    as the sidebar does. A List created on the device shows in its pickers at
    once, offline too, and each List shows at the newer of the two versions.
    A List archived on the device leaves the pickers, with its labels, from
    the moment Planner opens, even while the archive is still queued and sync
    fails. Planner reads no labels of a List whose create is still queued,
    because the server answers 404 for it until it syncs. Before B7, such a
    List appeared in Planner's pickers once it synced.
  - **Labels of a new List.** Tasks, too, reads no labels of a List whose
    create is still queued, and reads them once it syncs. Before this, its
    read of every List's labels failed right after a create online, and the
    page said "List labels could not be refreshed. Showing the list labels
    saved on this device.". While the label kinds are unlisted, opening that
    List's **Labels** before it syncs still shows the server's error with
    **Retry**, which works once the List has synced.
  - **Refusals and conflicts.** A change the server would refuse is refused on
    the device before anything is saved, in the server's words: an empty or
    over-long name, a destination List that is missing or archived, a move
    under the List itself or one of its sublists, or one that nests Lists more
    than four levels deep. A conflict with another device goes to Review,
    which offers Retry.
  - **Verify** in a signed-in browser with DevTools open, after each step. After
    `list`, an `/api/sync` response's `x-uredan-sync-features` header lists
    `entity:list`, and a later response carries an `entitySnapshots` page with
    `entityKind` `list`. Under Application, IndexedDB,
    `uredan-planner-replica-v1`, the `lists` store holds one row per List,
    archived ones included. Rename a List online: the next pull's `changes`
    carry its `entity-upsert`. After the four kinds, run the whole journey in
    live mode, at desktop and 375 px. Online, create a List: it shows at once,
    `/api/sync` uploads one `list-create`, and no `POST` to
    `/api/task-system/lists` is sent. No request reads its labels before that
    upload is answered, and no "List labels could not be refreshed" message
    shows. Then go offline: create, edit, nest, reorder, archive, and Undo, and
    reload: the changes stay. In Planner, open Quick Add: its List picker offers
    the List created offline, and not the archived one. Reconnect: they upload
    in order, and a reload shows the same Lists from the server.
  - **Watch** `planner_sync_completed` records whose `mutationKinds` count the
    `list-` kinds. Compare those requests' `resultStatuses` and
    `resultReasons` with the days before, and look in Review for the reasons.
    After either step, compare `planner_sync_failed` and
    `planner_sync_validation_failed` with the days before.
  - **Roll back** by removing the four `list-` kinds from
    `UREDAN_SYNC_MUTATION_KINDS`, and leave `list` listed. Removing `list`
    turns the four off as well, so remove it only if its reads are the cause.
    New List edits then use the online requests, and offline the sidebar
    disables them again with its connection reason.
    - **Queued changes hold.** The server holds a List change already queued
      in a browser (a `deferred` result, `gate-closed`), and every later
      queued change to the same List. A later change that names a held List
      waits too, such as moving a task into it (`assign-list`), a List-label
      choice in it (`set-list-labels`), or, on the device, creating a label in
      it, and so does every later change to that task.
    - **Checklist changes spread the hold**, as for `set-status`:
      `checklist-add`, `checklist-remove`, `checklist-restore`,
      `split-duration`, and `group-as-checklist` also write other tasks, so a
      later one of these on, or including, a held task holds those tasks too,
      and their later changes in turn.
    - **What users see.** The sidebar and Planner's List pickers show the
      server's Lists again, so a List created or changed on the device and
      still held shows as the server has it, or not at all, until the kinds
      return. On that device the held
      Lists and tasks keep their local changes, and the sync status counts
      them as waiting, with no error and nothing in Review's conflicts. Its
      **Review queued changes** lists each held List change under the List's
      name, and each task the hold reaches under the task's. They apply in
      order once the kinds are listed again. A task can be released sooner
      with **Remove from queue** for the task. That drops the task's whole
      queue from the upload and keeps a copy on the device.
    - **Watch** `gateHeldMutationCount` on `planner_sync_completed`, which
      counts every held change, the spread included. It stays above zero
      while any device holds a queued List change, so keep the rollback short.
- `label` has its turn-on change. List it in `UREDAN_SYNC_ENTITY_KINDS` only
  after `list` and the four `list-` kinds are on and verified, in its own
  change. Track C's `set-list-labels` waits for it, because every List-label
  control reads the cached labels. Listing it sends each device the owner's
  labels, global and List-scoped, archived ones included, as one snapshot and
  then as changes: name, icon, colour, List, order, archive time, whether it
  has a custom icon, and version. Browsers change nothing visible while
  neither `set-list-labels` nor the four `label-` kinds are listed.
  - **Verify** in a signed-in browser with DevTools open. An `/api/sync`
    response's `x-uredan-sync-features` header lists `entity:label`, and a
    later response carries an `entitySnapshots` page with `entityKind`
    `label`. Under Application, IndexedDB, `uredan-planner-replica-v1`, the
    `labels` store holds one row per label: global labels with no `listId`,
    each List's labels with its `listId`, and archived ones. Rename a label
    online: the next pull's `changes` carry its `entity-upsert`.
  - **Watch** `planner_sync_failed` and `planner_sync_validation_failed`
    against the days before. A rise in either right after listing it points at
    this kind.
  - **Roll back** by removing `label` from `UREDAN_SYNC_ENTITY_KINDS`.
    Browsers drop its floor and stop reading the cached labels, and the
    stored rows wait for the next snapshot. While `set-list-labels` is listed,
    a List-label choice then keeps the online request and offline needs a
    connection again, and Review cannot retry a List-label conflict until the
    cache returns. Removing `label` also turns off the four `label-` kinds,
    with the hold their rollback describes. Otherwise nothing queued is held.
- The four `label-` kinds have their turn-on change, together, in one change.
  List them in `UREDAN_SYNC_MUTATION_KINDS` only after `label` is on and
  verified, and after the List-label manager change (B2b2, #891) has merged
  and deployed, so the Labels section and the List-label manager save on the
  device together. #910 and #911 (B3b) must be deployed first too (see
  "Deploy #910" and "Deploy #911" below).
  - **What users see.** In the Tasks sidebar's Labels section, **Create a
    label**, **Rename label**, **Change color**, **Change icon**, **Archive
    label**, the archive toast's **Undo**, **Restore**, and a **Move up**,
    **Move down**, or drag that moves one label save on the device at once and
    upload as one `label-` change each, online as offline. In a List's
    List-label manager, create, rename, colour, icon, archive, and restore do
    the same. Offline these stay enabled, where the Labels section said
    "Labels are unavailable for editing" and the manager "Connect to the
    internet to change List labels.", and both show the device's labels, with
    its queued changes. Planner's Labels pickers offer the same labels (Track
    B step B7).
  - **Stays online.** **Delete permanently**, custom label icons, a reorder
    that moves more than one label, and **Create** in task details' Labels
    picker, which shows only online, keep their requests. Offline, **Delete
    permanently** stays focusable and says "Deleting a label permanently needs
    a connection.", in the Labels section and the manager, and the manager's
    custom icon field says "Connect to the internet to change a custom label
    icon.".
  - **Planner (B7).** Planner's Labels pickers read the cached labels over
    Planner's own server reads, as the sidebar does, so a label created on the
    device can be assigned there at once, offline too. Each label shows at the
    newer of the two versions, and a label archived on the device leaves the
    pickers from the moment Planner opens. Before B7, Planner listed the
    labels it last read from the server, so such a label could be assigned
    there once it synced.
  - **A create whose name was taken elsewhere** (needs #911, B3b). The device
    refuses a name it already shows, so this needs another device or an MCP
    client to create a label with the same name while this device is
    offline. The server then answers the create `conflict/already-exists`,
    and every change queued behind it waits: label choices on tasks that name
    it (`set-labels`, `set-list-labels`), later changes of those tasks, its
    own later edits, and saved views whose filters name it.
    `planner_sync_completed` counts them in `deferredMutationCount`, not
    `gateHeldMutationCount`. The device's new label leaves the sidebar, and
    the other label shows after the next pull. Review lists the waiting
    changes under the create and offers:
    - **Use existing “Calls”**, when the other label is active and in the
      same scope (both outside any List, or in the same List). The waiting
      changes name that label instead and sync in their original order. The
      new label's own edits are set aside, where Restore to queue keeps them;
      Review marks each one "Set aside if you use “Calls”" beforehand.
    - **Rename**, which creates the label under another name, ahead of the
      waiting changes. It is the only choice besides Discard when the other
      label is archived (Review says so, and that it can be restored from
      Archived items in Tasks), in another List, or not synced yet.
    - **Discard local change**, which sets the waiting changes aside. It is
      the only choice when no label has the name, because the label's
      identity is what was taken.

    **Before #911,** Review offered only Discard, with "This label's name is
    already in use, or its identity is, so it cannot be created again.".
    Restoring the set-aside changes conflicted again, because they named a
    label the server never created, so the owner applied the other label by
    hand.

  - **Refusals and conflicts.** A change the server would refuse is refused on
    the device before anything is saved, in the server's words, such as "A
    label with that name already exists." or "At most 500 labels can be
    active or archived.". A conflict with another device goes to Review, which
    offers Retry.
  - **Verify** once listed, in live mode at desktop and 375 px. Online, create a
    label in the Labels section: it shows at once, `/api/sync` uploads one
    `label-create`, and no `POST` to `/api/task-system/labels` is sent. Create a
    List and open its **Labels** at once: it shows no error, and a label created
    there uploads after the `list-create`. Then go offline: rename, recolour,
    reorder, archive, and Undo; open a List's labels and create one there; and
    reload: the changes stay. In Planner, open a task's Labels picker: it offers
    both new labels, the List one on a task in that List. Reconnect: they upload
    in order, and a reload shows the same labels from the server.
    Then, offline, create a label "Calls test" and add it to a task; in a
    second browser or through MCP, create a label with the same name; and
    reconnect the first. Review shows the create with the task's change
    waiting under it. **Use existing “Calls test”** clears it, and the task
    shows the other label after the next sync. Repeat and choose **Rename**:
    the label is created under the new name, with the task's change.
  - **Watch** `planner_sync_completed` records whose `mutationKinds` count the
    `label-` kinds, compared as for the `list-` kinds. Also compare
    `planner_sync_failed` with the days before.
  - **Roll back** by removing the four `label-` kinds from
    `UREDAN_SYNC_MUTATION_KINDS`, and leave `label` listed. New label edits
    then use the online requests, and offline the Labels section and the
    manager disable them again with their reasons.
    - **Queued changes hold.** The server holds a label change already queued
      in a browser (a `deferred` result, `gate-closed`), and every later
      queued change to the same label. A later change that names a held label
      waits too, such as a label choice on a task (`set-labels`) or a
      List-label choice (`set-list-labels`), and so does every later change to
      that task.
    - **Checklist changes spread the hold**, as for `set-status`:
      `checklist-add`, `checklist-remove`, `checklist-restore`,
      `split-duration`, and `group-as-checklist` also write other tasks, so a
      later one of these on, or including, a held task holds those tasks too,
      and their later changes in turn.
    - **What users see.** The Labels section, the manager, and Planner's
      Labels pickers show the server's labels again, so a label created or
      changed on the device and still held shows as the server has it, or not
      at all, until the kinds return. On that device the held labels and tasks keep their local
      changes, and the sync status counts them as waiting, with no error and
      nothing in Review's conflicts. Its **Review queued changes** lists each
      held label change under the label's name, and each task the hold
      reaches under the task's. They apply in order once the kinds are listed
      again. A task can be released sooner with **Remove from queue** for the
      task. That drops the task's whole queue from the upload and keeps a copy
      on the device.
    - **Watch** `gateHeldMutationCount` on `planner_sync_completed`, which
      counts every held change, the spread included. It stays above zero
      while any device holds a queued label change, so keep the rollback
      short.
- `trashed-task` and `restore` have their turn-on change, in two steps: first
  `trashed-task` in `UREDAN_SYNC_ENTITY_KINDS`, then, once it is verified,
  `restore` in `UREDAN_SYNC_MUTATION_KINDS`. `restore` is gated by
  `trashed-task`, so it is on only while both are listed. List `restore` only
  after Restore as new task (Track B step B4b2, #902) has merged and deployed,
  so Review can re-create a task deleted forever elsewhere, and only after
  `list` and `label` are on and verified, as the turn-on order above already
  puts them. Each step's Verify
  is a signed-in browser check against the deployment, because mock auth never
  calls `/api/sync` (LF-40).
- `trashed-task` (step 1). Listing it sends each device the owner's tasks in
  Trash, as one snapshot and then as changes: each task as sync sends it, with
  the time it moved to Trash. A Move to Trash, a restore, and a Delete
  permanently record its change in the same revision as the task's.
  - **What users see.** The Tasks Trash view lists the device's Trash, offline
    too: the tasks it stores, plus those whose Move to Trash is queued here,
    minus those whose restore is queued here, with search and sort as before.
    Opening Trash, and a refresh after Delete permanently, sync instead of
    reading the server. Until the first snapshot completes, the view keeps its
    server read. Restore and Delete permanently are unchanged: offline they
    keep the note "Restore and Delete permanently need a connection, except
    Restore for a task moved to Trash on this device that has not synced
    yet." While `add-attachment` is listed, a file can also be added offline
    to a task in Trash.
  - **Known limit.** Files can't be added on this device to a task moved to
    Trash here until that Move to Trash syncs.
  - **Verify** with DevTools open. An `/api/sync` response's
    `x-uredan-sync-features` header lists `entity:trashed-task`, and a later
    response carries an `entitySnapshots` page with `entityKind`
    `trashed-task`. Under Application, IndexedDB, `uredan-planner-replica-v1`,
    the `trashedTasks` store holds one row per task in Trash. Move a task to
    Trash online: an `/api/sync` response's `changes` then carry its
    `entity-upsert`, and opening the Trash view lists it with no `GET` of
    `/api/task-system/tasks?view=trash`. Then go offline in Tasks, at desktop
    and 375 px: open Trash, search it, and reload: it lists the same tasks.
    Move a task to Trash: it is listed at once; choose **Undo**: it leaves the
    list. Reconnect: a reload shows the same Trash from the server.
  - **Watch** `planner_sync_failed` and `planner_sync_validation_failed`
    against the days before. A rise in either right after listing it points
    at this kind.
  - **Roll back** by removing `trashed-task` from
    `UREDAN_SYNC_ENTITY_KINDS`. Browsers stop reading the stored Trash: the
    Trash view reads the server again and, offline, does not load. The stored
    rows wait for the next snapshot. Removing it also turns off `restore`,
    with the hold its rollback describes, and Review's **Restore as new task**
    then keeps its conflict until the kind returns. Otherwise nothing queued
    is held.
- `restore` (step 2). List it only after `trashed-task` is on and verified.
  - **Prerequisite: `list` and `label`.** Both must be listed in
    `UREDAN_SYNC_ENTITY_KINDS`, and verified, before `restore`. Nothing
    enforces this order: with either kind unlisted, **Restore as new task**
    cannot confirm that a List or label is still active, so its copy leaves
    out the task's List or labels, and Review names them as left out.
  - **What users see.** **Undo** after Move to Trash, in Planner and Tasks,
    and **Restore** in the Trash view save on the device, online as offline,
    for a task the device holds in its Trash: the task is back in its place at
    once, and `/api/sync` uploads one `restore`. Offline, the Trash view's
    note reads "Delete permanently needs a connection, and so does Restore for
    a recurring task.", and its Restore is enabled for every other task.
  - **Stays online.** **Delete permanently**, Undo and Restore of a recurring
    task, and Restore of a task this device does not hold in its Trash keep
    their requests (`PATCH /api/task-system/tasks/{id}` with `restore`), and
    offline still need a connection.
  - **Refusals and conflicts.** A restore of a task already restored
    elsewhere applies with no change. A task deleted forever on another
    device goes to Review, which says "This task was deleted forever on
    another device, so it can't be restored." and offers **Restore as new
    task** beside **Discard local change**. The copy keeps the task's day
    and completion, and its List and global labels while they are active;
    Review names what it leaves out (files, checklist items, an archived or
    removed List or label, a List label, reminder, source link). A List or
    label is re-applied only while `list` and `label` are listed, as they are
    before `restore`. Any other restore conflict offers Discard only.
  - **Check first** that an `/api/sync` response's `x-uredan-sync-features`
    header lists `entity:list`, `entity:label`, and `entity:trashed-task`. If
    `entity:list` or `entity:label` is missing, list it first, under its own
    turn-on note, and do not list `restore` yet.
  - **Verify** in live mode at desktop and 375 px. The
    `x-uredan-sync-features` header lists `mutation:restore`. Online, move a
    task to Trash, let it sync, and choose **Undo**: it is back at once,
    `/api/sync` uploads one `restore`, and no `PATCH` to
    `/api/task-system/tasks/{id}` is sent. Then, in Planner, move a task to
    Trash, let it sync, go offline, and choose **Undo** before its
    notification closes; in Tasks, restore another from the Trash view; and
    reload: both stay restored. Reconnect: the two `restore`s upload, and a
    reload shows both tasks from the server. Last, with a second signed-in browser: trash a task and let both
    sync; take the first offline and restore it there; Delete permanently on
    the second; reconnect the first. Review shows the conflict; **Restore as
    new task** puts a copy on the task's day, and `/api/sync` uploads its
    `create`.
  - **Watch** `planner_sync_completed` records whose `mutationKinds` count
    `restore`. Compare those requests' `resultStatuses` and `resultReasons`
    with the days before: a `deleted` conflict is expected only after a
    Delete permanently elsewhere. Also compare `planner_sync_failed` with the
    days before.
  - **Roll back** by removing `restore` from `UREDAN_SYNC_MUTATION_KINDS`,
    and leave `trashed-task` listed. Undo and Restore then use the online
    request, and offline the Trash view's note and disabled Restore return.
    - **Queued changes hold.** The server holds a `restore` already queued in
      a browser (a `deferred` result, `gate-closed`), and every later queued
      change to the same task.
    - **Checklist changes spread the hold**, as for `set-status`:
      `checklist-add`, `checklist-remove`, `checklist-restore`,
      `split-duration`, and `group-as-checklist` also write other tasks, so a
      later one of these on, or including, a held task holds those tasks too,
      and their later changes in turn.
    - **What users see.** On that device the held task stays restored, with
      its later local changes, and the sync status counts them as waiting,
      with no error and nothing in Review's conflicts. Its **Review queued
      changes** lists them under the task's name. They apply in order once
      `restore` is listed again. A task can be released sooner with **Remove
      from queue** for the task. That drops the task's whole queue from the
      upload and keeps a copy on the device.
    - **Watch** `gateHeldMutationCount` on `planner_sync_completed`, which
      counts every held change, the spread included. It stays above zero
      while any device holds a queued `restore`, so keep the rollback short.
- `saved-view` and the four `saved-view-` kinds have their turn-on change, in
  two steps: first `saved-view` in `UREDAN_SYNC_ENTITY_KINDS`, then, once it
  is verified, the four `saved-view-` kinds in `UREDAN_SYNC_MUTATION_KINDS`
  together (Track B step B3, #906). Each step's Verify is a signed-in browser
  check against the deployment, because mock auth never calls `/api/sync`
  (LF-40).
- `saved-view` (step 1). Listing it sends each device the owner's saved views,
  archived ones included, as one snapshot and then as changes: name,
  definition (its base view, filters, and sort), order, archive time, and
  version. Browsers change nothing visible while the four `saved-view-` kinds
  are not all listed: Tasks reads the cached views only while saved-view edits
  save on the device, and Review only to retry a saved-view conflict, which
  only those kinds create.
  - **Verify** with DevTools open. An `/api/sync` response's
    `x-uredan-sync-features` header lists `entity:saved-view`, and a later
    response carries an `entitySnapshots` page with `entityKind`
    `saved-view`. Under Application, IndexedDB, `uredan-planner-replica-v1`,
    the `savedViews` store holds one row per saved view, archived ones
    included. Rename a saved view online: the next pull's `changes` carry its
    `entity-upsert`.
  - **Watch** `planner_sync_failed` and `planner_sync_validation_failed`
    against the days before. A rise in either right after listing it points
    at this kind.
  - **Roll back** by removing `saved-view` from `UREDAN_SYNC_ENTITY_KINDS`.
    Browsers stop reading the cached views, and the stored rows wait for the
    next snapshot. Removing it also turns off the four `saved-view-` kinds,
    with the hold their rollback describes. Otherwise nothing queued is held.
- The four `saved-view-` kinds (step 2). List them together, in one change,
  only after `saved-view` is on and verified.
  - **What users see.** In Tasks, **Save view**, **Rename saved view**,
    **Move up**, **Move down**, **Archive saved view**, the archive toast's
    **Undo**, and **Restore** in Archived items save on the device at once
    and upload as one `saved-view-` change each, online as offline. Offline
    they stay enabled, where they were disabled, and Tasks lists the device's
    saved views, with its queued changes. Opening a saved view is unchanged.
  - **Stays online.** Nothing in Tasks: it has no permanent deletion of a
    saved view and does not edit a view's filters in place. MCP's
    `saved_views_apply` and `saved_views_apply_v2` are unchanged.
  - **Refusals and conflicts.** A change the server would refuse is refused on
    the device before anything is saved, in the server's words: "A saved view
    with that name already exists." (archived views included) or "At most 100
    saved views can be active or archived.". A conflict with another device
    goes to Review, which offers Retry for a rename, a reorder, an archive, or
    a restore. A view whose filters name a List or label that no longer
    exists on the server is refused there (`rejected/invalid`), and Review
    says so.
  - **A create whose name was taken elsewhere** (needs #911, B3b), as for
    labels. Saved-view names are unique across all of an owner's views,
    archived included. When another device or an MCP client saved a view
    with the same name while this device was offline, the server answers the
    create `conflict/already-exists`, and the view's own later changes wait
    behind it (`deferredMutationCount`, not `gateHeldMutationCount`). Review
    offers **Use existing “Focus”** for an active view (the new view's own
    changes are set aside, marked beforehand), **Rename** (the only other
    choice for an archived view or one not synced yet), and **Discard local change**, which is the
    only choice when no view has the name. **Before #911,** Review offered
    only Discard; to keep the filters, the owner opened the other view or
    saved the filters again under another name.
  - **Verify** in live mode at desktop and 375 px. The
    `x-uredan-sync-features` header lists the four `mutation:saved-view-`
    kinds. Online, choose a sort or filter and **Save view**: the view shows
    and opens at once, `/api/sync` uploads one `saved-view-create`, and no
    `POST` to `/api/task-system/saved-views` is sent. Then go offline: rename
    it, move it up and down, archive it and choose **Undo**, archive another
    and restore it from Archived items, and reload: the changes stay.
    Reconnect: they upload in order, and a reload shows the same saved views
    from the server. Then save a view offline, save one with the same name in
    a second browser or through MCP, and reconnect the first: Review offers
    **Use existing** and **Rename**, and each clears the create as for labels.
  - **Watch** `planner_sync_completed` records whose `mutationKinds` count the
    `saved-view-` kinds. Compare those requests' `resultStatuses` and
    `resultReasons` with the days before, and look in Review for the reasons.
    Also compare `planner_sync_failed` with the days before.
  - **Roll back** by removing the four `saved-view-` kinds from
    `UREDAN_SYNC_MUTATION_KINDS`, and leave `saved-view` listed. New
    saved-view edits then use the online request, and offline Tasks disables
    them again.
    - **Queued changes hold.** The server holds a saved-view change already
      queued in a browser (a `deferred` result, `gate-closed`), and every
      later queued change to the same view. No other change names a saved
      view, so the hold reaches no task.
    - **What users see.** Tasks shows the server's saved views again, so a
      view created or changed on the device and still held shows as the
      server has it, or not at all, until the kinds return. On that device the
      held changes stay, and the sync status counts them as waiting, with no
      error and nothing in Review's conflicts. Its **Review queued changes**
      lists each under the view's name. They apply in order once the kinds are
      listed again.
    - **Watch** `gateHeldMutationCount` on `planner_sync_completed`. It stays
      above zero while any device holds a queued saved-view change, so keep
      the rollback short.
- `planner-preferences` has its turn-on change (Track B step B6). It is read
  only and gates no write kind, so it goes first in Track B's turn-on order,
  before `list`. Listing it in `UREDAN_SYNC_ENTITY_KINDS` sends each device
  the owner's daily capacity, working hours, and planning increment, as one
  snapshot and then as changes. A change saved in Settings records its change
  in the same revision. Its Verify is a signed-in browser check against the
  deployment, because mock auth never calls `/api/sync` (LF-40).
  - **What users see.** Once the snapshot is stored, Planner's day columns
    show the owner's daily capacity, and Plan and the timeline use their
    working hours and planning increment, offline too. From the first open,
    while the device's copy is still loading, Planner and Tasks send no `GET`
    to `/api/preferences/daily-capacity`, `working-hours`, or
    `planning-increment`. They wait for it at most one second; a start that
    takes longer sends the requests as before. When those answer before the
    device's start settles, Planner keeps the server's values until a sync
    changes the stored ones, which may be older (B7); stored values that
    arrive after a failed request replace its defaults, and its notice is
    withdrawn. Offline, the notices "Daily
    capacity could not be loaded…" and "Planning preferences could not be
    loaded…" no longer appear once the stored values have loaded. Moving a task to tomorrow, in Planner and in Tasks, places it from
    the owner's working-hours start and increment instead of 09:00 and 5
    minutes. An unset value still reads as the default (6 hours, 09:00–17:00,
    5 minutes), as the server's routes answer.
  - **Stays online.** Editing the three values stays in Settings, which saves
    to the server (ADR 0055, decision D4). Settings itself is unchanged.
  - **Known limit.** Settings saves to the server only; it does not write the
    device's stored copy. So a change saved in Settings reaches Planner and
    Tasks with their next sync, in the same tab as in any other. Opening
    Planner or Tasks starts that sync. Until it completes, they show the values
    the device stored before, and offline they keep them until a sync
    succeeds.
  - **Verify** with DevTools open, at desktop and 375 px. An `/api/sync`
    response's `x-uredan-sync-features` header lists
    `entity:planner-preferences`, and a later response carries an
    `entitySnapshots` page with `entityKind` `planner-preferences`. Under
    Application, IndexedDB, `uredan-planner-replica-v1`, the
    `plannerPreferences` store holds one row. Then, in Settings, set daily
    capacity to 5 hours and working hours to start at 08:00, and open Planner
    in the same tab: after its sync, today's column shows the 5-hour capacity,
    and Planner sends no `GET` to the three preference routes. Go offline and
    reload Planner: the capacity still reads 5 hours, the timeline starts its
    working hours at 08:00, no preference `GET` is sent, and no "could not be
    loaded" toast shows. In Tasks, offline, move
    a task to tomorrow with the `t` shortcut on a day that has a task fixed at
    08:30: a 30-minute task lands before it. Reconnect, and put the Settings
    values back.
  - **Watch** `planner_sync_failed` and `planner_sync_validation_failed`
    against the days before. A rise in either right after listing it points
    at this kind.
  - **Roll back** by removing `planner-preferences` from
    `UREDAN_SYNC_ENTITY_KINDS`. Browsers stop reading the stored row and read
    the three preference routes again, once the device's start settles and
    never more than one second after the page opens; offline they show the
    defaults and the notices, as before. The stored row waits for the next
    snapshot. Nothing
    queued is held, because the kind has no write.
- `set-organization-order` has its turn-on change (Track B step B5). It is
  registered behind `UREDAN_SYNC_MUTATION_KINDS` alone. Its Verify is a
  signed-in browser check against the deployment, because mock auth never
  calls `/api/sync` (LF-40). The UX brief is "moving a task within its List
  (B5b)" in
  [offline catalog and Trash UX](./research/offline-catalog-and-trash-ux.md).
  - **Order.** It is last in Track B's turn-on order: Planner preferences,
    Lists, labels, saved views, `restore`, then this kind. Nothing enforces
    that order, because a move needs only the moved task, in its List, on the
    device.
  - **What users see.** In a List's task view, these controls save on the
    device at once, online as offline, for a task the device holds in that
    List:
    - **Move up in List** and **Move down in List**, in the card's context
      menu, the task menu, and the 375 px **More actions** menu;
    - a desktop drag within the card's lane, which stays on offline (Track B
      step B5c).

    The task lands between its new neighbours in its lane (open or
    completed), and the view loads nothing first. `/api/sync` uploads one
    `set-organization-order` instead of
    `PUT /api/task-system/lists/{id}/reorder-tasks` with every task in the
    List. The versions that change are the moved task's and those of the
    List's tasks on its planned day whose Planner position changes. Every
    task in the List changes only when no key fits between the neighbours and
    the server renumbers the List. Planner shows that day with the List's
    tasks in their new order: from the device's copy at once, and from the
    server after the sync, with no later repair of their positions. Offline,
    the menu items no longer show "List reordering is unavailable while
    offline.", and drag in a List no longer turns off.

  - **Stays the same.**
    - While the kind is unlisted, drag in a List stays online-only.
    - A move of a task the device does not hold in that List keeps the
      whole-set request, and so does every move while the kind is unlisted.
      Offline, both keep today's message.
    - The same-day reorder in All is unchanged, and its drag stays
      online-only.
    - MCP's `tasks_move_in_list` and `tasks_reorder_in_list` are not switched
      and are unchanged.
  - **Conflicts.** Review offers **Discard local change** only:
    - The task moved to another List before the move synced: "This task moved
      to another List before its new order synced."
    - Its List was archived or removed: "This task's List was archived or
      removed before its new order synced."
    - Any other conflict on the move keeps the general field message.

    Neighbours that are gone by the time the move syncs are not a conflict.
    The server places the task after the one it followed while that is still
    in the List, else before the one it preceded. With neither in the List,
    it goes to the end, or to the start when the device moved it to the
    start.

  - **Known limits.**
    - A task outside the List that holds exactly the same `sort_key` and
      `position_key` pair as a List task ties with it, so creation time and
      ID decide which comes first, and a move can flip that tie. Only legacy
      equal sort keys make such pairs.
    - On the server, a List task on that day with no `position_key` yet gets
      the one sync reconciliation would give it, and its version is bumped,
      even when its position does not change.
    - The device's Planner mirror covers only the List tasks it holds. If
      another device moved one of them to another day before this move syncs,
      that task shows at its traded position on its new day until the
      server's answer arrives.
  - **Check first** that an `/api/sync` response's `x-uredan-sync-features`
    header lists `entity:list`. If it doesn't, turn Lists on first, under
    their own turn-on note.
  - **Verify** in live mode at desktop and 375 px. Use a List with at least
    three open tasks planned on the same day, and a task outside the List
    planned on that day between two of them.
    1. The `x-uredan-sync-features` header lists
       `mutation:set-organization-order`.
    2. Online, choose **Move down in List** on the List's first task. It moves
       at once, and `/api/sync` uploads one `set-organization-order`. No
       `PUT` to `/api/task-system/lists/{id}/reorder-tasks` is sent. In
       Planner, that day shows the List's tasks in the new order, and the
       task outside the List keeps its place. Drag a card on the desktop: it
       moves the same way, with one upload.
    3. Go offline. At 375 px, use **More actions** to move one task up and
       another down. On the desktop, drag a third card two places down. Each
       moves at once, with no offline message. In All, a card cannot be
       dragged offline. Reload: the order stays, in the List and in Planner's
       day. Reconnect: the moves upload, one `set-organization-order` each,
       and a reload shows the server's order, the same as the device's.
    4. With a second signed-in browser, let both sync. Take the first offline
       and move a task within its List. On the second, move that task to
       another List. Reconnect the first: Review shows "This task moved to
       another List before its new order synced." with **Discard local
       change** only. Discard it, and the task shows in its new List.
  - **Watch** `planner_sync_completed` records whose `mutationKinds` count
    `set-organization-order`. Their `resultStatuses` and `resultReasons`
    count every change in the request, so compare those requests' conflicts
    with the days before. A `changed-field` or `deleted` conflict is expected
    only after a List change on another device. Also compare
    `planner_sync_failed` and `planner_sync_validation_failed` with the days
    before.
  - **Roll back** by removing `set-organization-order` from
    `UREDAN_SYNC_MUTATION_KINDS`. Moves then use the whole-set request
    online. Offline, the menu items show "List reordering is unavailable
    while offline." again, and drag in a List goes back to online-only.
    - **Queued moves hold their tasks.** The server holds a move already
      queued in a browser (a `deferred` result, `gate-closed`). With it, it
      holds every task whose Planner position the move trades (its
      `plannerSlots`), and every later queued change to any of those tasks.
    - **Checklist changes spread the hold**, as for `set-status`:
      `checklist-add`, `checklist-remove`, `checklist-restore`,
      `split-duration`, and `group-as-checklist` also write other tasks. So
      a later one of these on, or including, a held task holds those tasks
      too, and their later changes in turn.
    - **What users see.** On that device the held tasks keep their local
      order and later changes, and the sync status counts them as waiting,
      with no error and nothing in Review's conflicts. Other devices don't
      see those changes. They apply in order once the kind is listed again.
      **Review queued changes** lists them under each task's name. **Remove
      from queue** for a task releases it sooner: that drops the task's whole
      queue from the upload, and keeps a copy on the device.
    - **Watch** `gateHeldMutationCount` on `planner_sync_completed`, which
      counts every held change, the spread included. It stays above zero
      while any device holds a queued move, so keep the rollback short.
- `add-attachment` and `remove-attachment` (Track E, ADR 0056) are registered
  behind `UREDAN_SYNC_MUTATION_KINDS` alone, each off until its own turn-on
  change. The `attachment` entity kind does not open them. Listing
  `add-attachment` makes browsers save captured files on the device and upload
  them during sync.
- List the `attachment` entity kind before `add-attachment`. While it is
  served, task details and the Files view list the files a device stores
  when offline; without it, offline details lists only queued files and the
  Files view cannot load.
- Review's attachment step (#885) and the retried-upload sweep's hardening
  (#887) have landed, so the attachment kinds can now be turned on, in this
  order: `attachment`, then `add-attachment`, then `remove-attachment`. Each
  turn-on change lists one kind, after the one before it is verified. Each
  kind's Verify is a signed-in browser check against the deployment, because
  mock auth never calls `/api/sync` (LF-40).
- `attachment` has its turn-on change. Listing it in `UREDAN_SYNC_ENTITY_KINDS`
  sends each device the owner's attachment descriptors, as one snapshot and
  then as changes: `id`, `taskId`, `filename`, `contentType`, `sizeBytes`, and
  `createdAt`, at most 20 per task. The storage `pathname` stays on the server.
  Online, nothing visible changes. Offline, the Files view lists the files
  this device stores, where it could not load before, and task details lists
  the task's files with "Adding or removing files needs a connection.", where
  it said "Attachments are available when online." Both stay read-only until
  `add-attachment` is listed.
  - **Prerequisites.** None beyond the registered kind. The private Blob store
    online attachments already use stays as it is.
  - **Verify** in a signed-in browser with DevTools open. An `/api/sync`
    response's `x-uredan-sync-features` header lists `attachment`, and a later
    response carries an `entitySnapshots` page with `entityKind` `attachment`.
    Under Application, IndexedDB, `uredan-planner-replica-v1`, the
    `attachments` store holds one row per file the owner has, with no
    `pathname`. Add a file to a task online: the next pull's `changes` carry
    its `entity-upsert`. Then go offline: the Files view lists that file, and
    so does the task's details.
  - **Watch** `planner_sync_failed` and `planner_sync_validation_failed`
    against the days before. A rise in either right after listing it points at
    this kind. The daily sweep and the upload ledger do not change with this
    kind.
  - **Roll back** by removing `attachment` from `UREDAN_SYNC_ENTITY_KINDS`.
    Browsers drop its floor and stop reading the stored rows. Offline, task
    details then lists only files still waiting to upload, and the Files view
    cannot load. Nothing queued is lost. If `add-attachment` is listed, it
    keeps working, because this kind does not gate it.
- `add-attachment` has its turn-on change. List it only after `attachment` is on
  and verified. Once listed, a capture with files in Planner, Tasks, or Quick
  Add, and a file added in task details, saves on the device at once and
  uploads during sync, online as offline. Offline, the composers and task
  details accept files. While files upload, the sync status's details show an
  "Attachments" step. The offline notice and sign-out name the files, for
  example "Offline · 3 changes and 2 files saved on this device". Files waiting
  to upload may use at most 200 MB, or 20% of the browser's storage quota,
  whichever is smaller; a file over that is refused on its chip. An upload the
  server refuses for good goes to Review with its reason, and Review offers
  **Save file**, **Upload again** where it can help, and Discard.
  - **Prerequisites:**
    - `attachment` listed and verified;
    - migration 0063 applied, which the production release does;
    - the private Blob store configured for Production, as online
      attachments already require;
    - the daily `purge-task-attachments` run arriving, as described in
      [Task attachment cleanup](#task-attachment-cleanup).
  - **Verify** once both are listed. Online, add a small PDF in a task's
    details: it shows at once. The network shows
    `POST /api/task-attachments/upload`, the upload to Blob storage, and an
    `/api/sync` request that uploads one `add-attachment`, and a reload shows
    the file from the server. Then go offline, capture a task with a file in
    Quick Add, and reconnect: the offline notice counts the file while it
    waits, and it uploads the same way.
  - **Watch:**
    - `planner_sync_completed` records whose `mutationKinds` count
      `add-attachment`. Their `resultStatuses` and `resultReasons` count every
      change in the request, so compare those requests' conflicts with the
      days before, and look in Review for the reasons.
    - `planner_sync_failed` against the days before. The server checks each
      uploaded object with Blob storage, with a 5-second limit, and a failed
      or timed-out check fails the whole request without a receipt, so the
      device retries later. A rise that tracks Blob storage incidents points
      here.
    - **The daily sweep.** One `route_request` record a day with `job`
      `purge-task-attachments`, `status` 200, and a `durationMs` well under
      the route's 60-second limit. The run lists up to 50 prefixes in Blob
      storage, so its duration grows with retried and offline uploads. The
      record carries the run's counts (see
      [Task attachment cleanup](#task-attachment-cleanup)): watch
      `unmatchedUploads`, `failedUploads`, and `failedObjects` against zero,
      and `uploadBacklogLimited` or `backlogLimited` staying true across runs.
    - **The upload ledger** (`task_attachment_uploads`). The token route has
      counted every upload in it since #885, online ones included. An
      operator with read access to the production database can count its rows
      by age (`last_issued_at`). Rows under a day old are expected. Offline
      uploads add rows that wait for their add. Older rows are either files
      whose add has not arrived yet (devices still offline, or uploads
      abandoned before their add synced, which the sweep never deletes) or
      more retried prefixes than one run's 50. A count of older rows that
      grows day after day is the sign to look further.
    - **Known limit.** One sync gives file uploads 120 seconds in all. A file
      that cannot upload in that time, such as a 25 MB file on a slow
      uplink, starts again from zero on the next sync and may never finish.
      The file stays on the device and keeps counting as unsynced.
  - **Roll back** by removing `add-attachment` from
    `UREDAN_SYNC_MUTATION_KINDS`, and leave `attachment` listed. New files
    then upload through the server online, and offline the composers and task
    details do not accept them.
    - **Files on devices stay there.** A file that has not uploaded stays on
      the device and stops uploading, and its task's other changes still
      sync. A file that has uploaded but whose add is not yet acknowledged is
      held by the server (a `deferred` result, `gate-closed`), with every
      later queued change to the same task and to the same file, as described
      for `set-status` above, including the checklist kinds' spread.
    - **What users see.** The offline notice and sign-out keep counting those
      files, and sign-out warns before discarding them. They upload, in
      order, once `add-attachment` is listed again.
    - **Watch** `gateHeldMutationCount` on `planner_sync_completed`. It stays
      above zero while any device holds an uploaded file's add, so keep the
      rollback short. Their objects stay in the ledger as unrecorded uploads,
      which the sweep leaves alone.
- `remove-attachment` has its turn-on change. List it only after
  `add-attachment` is on and verified: task details queues a removal only
  while `add-attachment` is listed, so listing `remove-attachment` alone
  changes nothing in browsers. Once both are listed, removing a saved file in
  task details, online or offline, hides it at once and uploads one
  `remove-attachment`. **Undo** cancels it while it is still on the device;
  once it is sent, removal is permanent. The server queues the file's object
  in `task_attachment_cleanup` in the same transaction, and the next daily run
  deletes it. The run's retried-upload sweep then deletes anything else under
  the file's prefix and forgets its ledger row, if one is left. A removal of a
  file already removed elsewhere applies as a no-op. A file that moved to
  another task goes to Review, with Discard only.
  - **Prerequisites.** `attachment` and `add-attachment` listed and verified.
    Until this kind is listed, removing a saved file offline needs a
    connection. Removing a file that is still waiting to upload cancels it on
    the device, but once it can no longer be cancelled (its upload has
    started), details says "This change needs a connection." The add stays
    queued and uploads, and once it syncs the file can be removed online.
  - **Verify** once all three are listed. Online, remove a saved file in a
    task's details: it leaves at once, `/api/sync` uploads one
    `remove-attachment`, and a reload and the Files view no longer show it.
    Then go offline, remove another, and choose **Undo**: it returns. Remove
    it again and reconnect: it uploads the same way.
  - **Watch:**
    - `planner_sync_completed` records whose `mutationKinds` count
      `remove-attachment`, compared as for `add-attachment`.
    - **The daily sweep.** The same `purge-task-attachments` record. Each
      removal adds one queued object for the run to delete, at most 100 a
      run, and, if its prefix still has a ledger row, one prefix for the
      retried-upload sweep to clear. A `durationMs` that approaches the
      60-second limit means the run needs a larger limit or more frequent
      runs.
    - **The upload ledger.** A removed file's row, if one is left, clears on
      the next daily run within its 50-prefix limit, so removals do not add to
      the older rows described under `add-attachment`.
  - **Roll back** by removing `remove-attachment` from
    `UREDAN_SYNC_MUTATION_KINDS`, and leave the other two listed. Removing a
    saved file then goes through the server online and needs a connection
    offline. A removal already queued in a browser is held by the server with
    every later queued change to the same task, as for `add-attachment`.
    Watch `gateHeldMutationCount`, keep the rollback short, and list it again
    once the forward fix ships.
- Kinds gated by the `label` entity kind, all off: `label-create`,
  `label-update`, `label-move`, and `label-set-archived` (Track B step B2, for
  global and List-scoped labels). Each also needs `label` in
  `UREDAN_SYNC_ENTITY_KINDS`. List the four together, in one change, after the
  four `list-` kinds are on. Their turn-on change comes after the Tasks
  sidebar saves label edits on the device.
- **List the four `label-` kinds together, in one change.** The Tasks sidebar
  saves label edits on the device, and shows the device's labels, only while
  all four are listed. Otherwise it shows the server's labels, and a label
  created on the device would be missing from it until sync. With a subset
  listed, every label command keeps its online path, so the subset changes
  nothing in browsers. The List-label manager follows in a second change
  (B2b2); list the kinds only after it.
- **List the four `saved-view-` kinds together, in one change.** Tasks saves
  saved-view edits on the device, and lists the device's saved views, only
  while all four are listed. Otherwise it lists the server's views, and a view
  saved on the device would be missing from it until sync. With a subset
  listed, every saved-view command keeps its online path, so the subset
  changes nothing in browsers.
- **Deploy #910 before listing `list-create`, `label-create`, or
  `saved-view-create`.** A browser uploads a create and the changes that name
  it in one request. Without #910, when the server answers the create with a
  conflict or a rejection, each of those changes settles on its own against an
  entity that was not created:
  - a label choice becomes a `deleted` conflict on `labels`;
  - a later edit of that task applies;
  - a saved view naming the label is rejected;
  - a move into a List whose create hit a taken ID files the task into the
    owner's other List with that ID.

  With #910 they wait behind the create in Review, as the notes for each kind
  describe. `planner_sync_completed` counts them in `deferredMutationCount`,
  once, for the request in which the create conflicted; from then on the
  device holds them and does not upload them. `gateHeldMutationCount` counts
  only changes behind a closed gate, so this hold leaves it at zero.

- **Deploy #911 (B3b) before listing `label-create` or `saved-view-create`.**
  Without it, a create whose name was taken on another device leaves the
  owner only Discard, which sets every change waiting behind it aside, and
  those changes cannot be restored usefully. With it, Review offers **Use
  existing** and **Rename**, as each kind's notes describe. `list-create`
  does not need it: a List's name is not unique, so its create keeps Discard
  only.

**Turning a kind off.** Removing a kind is the rollback lever:

- The server stops advertising the kind. Browsers then route new commands of
  that kind through the online path, or show "needs a connection" offline.
- A change of that kind already queued in a browser stays queued. The server
  holds it with no receipt and no conflict, and so do later changes of the
  records it writes. Revision-3 browsers receive a `deferred` result: they keep
  uploading the records behind it in the same sync, with no error state and no
  backoff.
- Listing the kind again applies the held changes in their original order.

**Known limit:** keep a gate closed for less than 90 days. Sync history
retention deletes receipts older than 90 days and raises the browser's
pruned-sequence horizon. It remembers only the newest 512 sequences below that
horizon that never had a receipt. A held change older than 90 days whose
sequence falls outside those 512 is then treated as pruned. When the gate
reopens, it is rejected as invalid and appears in Review instead of applying.
Before closing a gate for longer, plan a forward fix instead.

### Task attachment cleanup

`GET /api/cron/purge-task-attachments` is a direct internal operation protected
by `Authorization: Bearer $CRON_SECRET`. `apps/app/vercel.mjs` registers one
daily bounded sweep. Permanent attachment or task deletion removes metadata in
the database transaction and enqueues the private Blob pathname; the sweep
retries failed object deletion without restoring task data. It returns only
content-free counts and must not log pathnames, filenames, task content, Blob
tokens, or request bodies.

The same run then sweeps retried uploads (ADR 0056, "Retry"). The upload token
route counts each token per attachment prefix in `task_attachment_uploads`. An
hour after a prefix's last token, the sweep lists the prefix and deletes every
object but the one the attachment records, at most 50 prefixes a run. It deletes
a deleted account's prefixes whole, and leaves a prefix whose attachment is not
recorded yet. When a listing lacks the recorded pathname exactly, it deletes
nothing under that prefix and counts it as `unmatched`. A non-zero `unmatched`
count means the sweep is skipping work and should be investigated. Its counts
are returned under `retriedUploads`. Like the cleanup
queue, the ledger has no owner foreign key and outlives account deletion until
the sweep runs.

Each run's `route_request` record also carries those counts, as the
[observability guide](./observability.md) lists them: `deletedObjects`,
`failedObjects`, and `backlogLimited` for the cleanup queue, and
`settledUploads`, `sweptUploads`, `deletedUploadObjects`, `unmatchedUploads`,
`changedUploads`, `failedUploads`, and `uploadBacklogLimited` for the sweep.
Watch `failedObjects`, `unmatchedUploads`, and `failedUploads` against zero, and
either backlog flag staying true across runs.

The sweep also deletes the whole prefix of an attachment that was recorded and
then removed, directly or with its task, and forgets it. Right before each
delete it reads the prefix again; if a token was issued or the recorded object
changed since the listing, it stops for that prefix, counts it as `changed`,
and leaves it for the next run. An occasional `changed` count is expected. One
that stays non-zero for the same prefixes run after run should be
investigated.

Account deletion first records pending owner cleanup, then deletes the Neon
identity, then activates those rows. Pending rows are ineligible while their
owner profile exists; after the profile cascade they become eligible even if
the request could not record final activation. Do not bypass or reorder that
boundary during account-deletion incident handling.

An unsuccessful run or a backlog delays physical object deletion, so this is
forward-fix cleanup rather than an exact-time deletion promise. Operators must
monitor failures through aggregate counts, retain the queue until Blob deletion
succeeds, and verify the private store and environment token before clearing a
deployment incident.

## Migrations

Vercel builds never run migrations. The app build rejects Preview deployments.
GitHub CI validates the chain against disposable PostgreSQL. The protected
production release applies the chain after both staged builds are ready and
before either application is promoted.

Every migration command uses
`packages/db/scripts/migrations.mjs`. Before connecting, it requires an exact,
contiguous Drizzle journal and applies a fail-closed SQL allowlist. The
automatic path allows:

- new public enums and tables;
- constraints and indexes only for a table created in that migration;
- nullable columns without defaults or constraints on an existing table; and
- the exact ADR 0025 `task_reminders_due_schedule_idx` definition with
  `IF NOT EXISTS`, after Production's online preparation verifies or creates
  that index concurrently.

It rejects destructive DDL, data changes, schema drift masking, managed Auth
targets, edited applied migrations, every other existing-table index,
non-null/defaulted columns, and nontransactional operations. A migration
outside that subset needs a separately accepted online-migration ADR; do not
bypass the checker.

`pnpm db:check` also compares `packages/db/src/schema.ts` with the latest
checked-in Drizzle snapshot on a temporary migration-tree copy. Migration SQL
and snapshots already present on the CI base commit are immutable, the journal
is append-only, and each appended journal entry must include its generated
snapshot. This prevents an application schema edit from deploying while the
database chain remains unchanged.

Migration execution requires `DATABASE_URL_UNPOOLED`. One PostgreSQL session
verifies Neon Auth, takes the fixed Uredan advisory lock, compares every stored
timestamp and SHA-256 hash with the checked-in chain, and applies pending
migrations transactionally. Short DDL lock timeouts protect live requests.
Retries are safe because a failed migration transaction does not advance the
ledger.

### Manual source-link online preparation

ADR 0042 phase three is intentionally outside both the Drizzle ledger and the
automatic production release. The inert operator command is:

```sh
DATABASE_URL_UNPOOLED='<direct unpooled URL>' \
  pnpm --filter @uredan/db db:prepare-source-link-transition
```

Do not run it against Production until a separately recorded live
`db:audit-source-link-transition` result reports a clean `digest_inventory`,
the exact executing `main` SHA is recorded, and the production-database gate is
approved. The command does not trust that earlier evidence: after acquiring the
ordinary migration advisory lock it repeats the read-only inventory and
preflights every expected object before its first DDL statement.

Use the manual **Audit source-link transition** GitHub Actions workflow for the
Production preflight. It accepts only the exact current `main`, shares the
`uredan-production` concurrency group, uses the protected
`production-database` environment, and runs only the aggregate read-only audit.
It reconfirms that `main` did not advance during the inventory and never invokes
the preparer, migration runner, or Vercel promotion.

The command may create three concurrent indexes and two `NOT VALID` checks,
then validate the checks in separate autocommit steps. A failed run can leave
only an exact invalid index or exact unvalidated check; rerun the same command
to recover forward. The preparer pins the session to PostgreSQL's default
tablespace so the objects it creates match the reviewed catalog shape regardless
of role or database defaults. Never manually drop a same-named unexpected
object, either legacy unique constraint, or a successfully prepared additive
object. Preserve the aggregate inventory output, each static object outcome,
and the final `prepared: true` summary as separate evidence. This phase does not
make `item_id` nullable, alter the migration ledger, enable plural writes, or
authorize the later metadata cutover.

## Automatic production release

Production builds never run migrations. Vercel Git builds both projects for a
`main` commit with automatic custom-domain assignment disabled. Each project
publishes its exact-SHA commit status, and
`.github/workflows/release-production.yml` admits only successful `main`
statuses from the two expected Vercel contexts. A cheap preparation waits for
both statuses, compares the current SHA with the most recent workflow that
actually completed promotion, and skips the protected release for
documentation, test, screenshot, and Storybook-only changes. It fails open to
a full release when that baseline cannot be proven; manual dispatch still
requires both staged builds. The protected workflow is serialized with
`cancel-in-progress: false`, checks out the exact current SHA, and ignores a
release if a newer `main` commit has superseded it.

Keep Git deployment from `main` enabled in both Vercel project configurations.
Keep automatic custom-production-domain assignment and affected-project
deployment skipping disabled in both Vercel projects. The Git integration
builds artifacts; the protected release workflow remains the only normal
promotion path:

1. reconcile any unfinished release ledger before evaluating the release stop
   or current commit's CI state;
2. prepare and verify the exact reminder due-scan index online under the
   migration advisory lock, then re-run the migration policy and apply the
   locked, hash-verified chain;
3. record both currently promoted Vercel deployments;
4. locate the exact-SHA app and website staged Git Production builds;
5. require both builds to be Ready, target Production, originate from the Git
   integration, and match their expected project and Git SHA;
6. smoke-test the app's checked-in migration-ledger prefix, unauthenticated
   task boundary, and website;
7. create a versioned GitHub Deployment recovery record containing the exact
   SHA and the previous and staged app and website deployment IDs;
8. confirm the SHA is still current, then promote both projects;
9. verify both canonical domains, repeat the health checks, and run the
   [public MCP release check](./mcp.md#rollout-and-rollback) on the app;
10. mark the GitHub Deployment successful only after the final current-SHA,
    canonical-alias, and health checks;
11. use `vercel rollback` for every project whose promotion started if
    promotion or post-promotion verification fails, poll the alias job to a
    terminal state, and verify both recorded deployments are current and
    healthy again.

The MCP check runs inside coordinated promotion. It uses the public app
origin because MCP rejects staged deployment URLs. The controller retries
the check up to three times before restoring both aliases on failure.
Restoration verifies the previous release's existing health boundaries without
requiring it to pass the new MCP check. A broken previous MCP deployment
therefore cannot block a forward fix.

The database migration is never reversed during restoration. The previous
application remains compatible because the automated migration policy is
expand-only.

`PRODUCTION_DATABASE_URL_UNPOOLED` must use Neon's direct hostname. The runner
parses the URL, rejects known pooled endpoint shapes, pins the PostgreSQL
`search_path` to `public`, pins standard-conforming SQL strings on, and keeps
the advisory lock, ledger checks, and DDL on one direct session.

The release walks GitHub's associated pull requests from the exact CI-verified
SHA back through every merge commit's immutable first parent to the previous
successful `uredan-production` GitHub Deployment environment. It also requires
the merge commit's second parent to equal the associated pull request head.
The successful `Validate monorepo` job records the tested synthetic merge's
first parent and tree in a run-linked `Uredan CI tested merge` status on that
head. The release commit must match both values. This accepts a pull request
whose branch does not itself contain newer, separately merged work when CI
tested their combined merge, but rejects a base advance or resolved merge tree
that the successful run did not test.
GitHub's pull-request `base.sha` can remain stale when another pull request
merges before the merge commit is created, so it is validated as repository
metadata but never used as the provenance cursor. Historical pre-rebrand records
remain unchanged, while the first Uredan record proves the complete merge chain
from the immutable `PRODUCTION_RELEASE_BASE_SHA`. Any direct-push gap, ambiguous
association, wrong head parent, or wrong base repository fails before the
database is used. A same-SHA replay skips that SHA's success record and uses the
preceding successful release, so it still verifies the complete merge chain.
Created, pending, failed, inactive, malformed, or wrong-environment records
never advance provenance.

GitHub has no idempotency key for Deployment or status creation. The
controller therefore reads the exact SHA, task, environment, schema version,
run identity, and Vercel target IDs after any ambiguous response before
retrying a POST. It paginates and sorts both resources and treats only a
deployment's latest status as authoritative.

This provenance walk prevents an accidental direct-push history from reaching
production, but an in-repository workflow cannot defend against a writer who
can change the workflow itself. The current private-repository GitHub plan
does not provide branch or Environment deployment-branch protection. Upgrade
to GitHub Pro (or move release control to a separately protected repository)
if the release must be isolated from other repository writers.

If a merge commit is already on `main` without matching run-linked tested-merge
evidence, the release fails closed. Repair that history only through a new,
CI-verified pull request based on the affected merge. After that repair PR
merges, an operator may manually dispatch **Release production** with the
affected merge's full lowercase SHA as `provenance_base_override_sha`. The
one-time override is accepted only for `workflow_dispatch`; the current release
must still be newer than the override, reach it through an unbroken merged-PR
chain, and match the repair PR's tested merge base and tree. Automatic status
releases and later releases continue to use the successful deployment ledger.

Configure the `production-database` GitHub Environment as a secret boundary
without required reviewers or a wait timer:

| Secret                             | Purpose                                     |
| ---------------------------------- | ------------------------------------------- |
| `PRODUCTION_DATABASE_URL_UNPOOLED` | Direct production Neon migration connection |
| `VERCEL_TOKEN`                     | Owning-team token for staged releases       |

Set these repository variables:

| Variable                        | Purpose                                                                |
| ------------------------------- | ---------------------------------------------------------------------- |
| `PRODUCTION_MIGRATIONS_ENABLED` | Must equal `true`; any other value stops new migration/build/promotion |
| `PRODUCTION_RELEASE_BASE_SHA`   | Immutable trusted `main` bootstrap for the first ledger record         |

The Vercel organization, project IDs, scope, and canonical hosts are
non-secret constants in the workflow.

Before touching the database, the workflow first reconciles a pending recovery
record. If both staged aliases are healthy and still match current `main`, it
finishes the release; if neither alias changed, it closes the attempt; and if
only one changed or the SHA was superseded, it restores and verifies both
previous aliases. Unexpected projects, hosts, IDs, or aliases fail closed. The
recovery step deliberately runs before `PRODUCTION_MIGRATIONS_ENABLED` is
checked: setting that variable to another value stops new mutations but does
not strand an already-started cross-project transition.

After recovery, the workflow verifies that the Vercel credential can inspect
both expected current Production deployments and that each is a valid rollback
target. It also pins the app and website project roots, requires automatic
custom-domain assignment and affected-project deployment skipping to remain
off, rejects rolling-release configuration, and waits for any earlier alias
transition to finish. Promotion and rollback requests return immediately, then
the release polls the matching Vercel alias job; it never treats an unrelated
later job as success and does not blindly retry a promotion whose result is
unknown.

The job has a six-hour hard bound and refuses to begin or continue promotion
after its four-hour cutoff, reserving two hours for automatic restoration.
The pending GitHub Deployment exists before the first alias mutation, so the
watchdog can deterministically complete or restore a release after runner loss
without capturing a mixed alias pair as a new rollback target.

The code path never sends Vercel project environment values or secrets to
GitHub. The recovery payload contains only public hosts, project IDs,
deployment IDs, SHA, schema version, and workflow run identity. Vercel CLI
children receive only their selected Vercel token; GitHub, database, and other
token/secret/password variables are removed from the child environment. Both
projects build through Vercel's Git integration against their Vercel Production
configuration before the protected runner starts. The
current Vercel plan scopes access tokens to the owning account/team rather than
an individual project; the script therefore supplies and verifies an explicit
project ID on every operation. Rotate the token immediately if exposed, and
never make it available to pull-request workflows. If project-restricted
machine identities become available, move this credential to one without
changing the workflow contract.

## Observability and alerting

[The observability contract](./observability.md) owns the telemetry privacy
rules, the health endpoints, the initial availability and latency objectives,
the alert policy, and the runbooks. Two parts of it are deployment work rather
than application code:

1. Configure the alerts in `apps/app/src/lib/telemetry-alert-policy.json` in
   the Vercel log drain or the equivalent monitor, with `uredan-operations`
   as the recipient. For changes to the Linear or Azure rollout, use the
   [schedule and alert verification](#work-source-schedule-registration) below.
2. Point the uptime monitor at `/api/health/live` for liveness and
   `/api/health/ready` for dependency readiness. Neither creates customer
   data. Readiness depends on Neon Auth, so page on it but never roll back a
   deployment for it.

Verify both before a paid launch and whenever the alerting tool changes. Keep
the role holder's contact details in the alerting tool, not in this repository.

### Work-source schedule registration

Vercel builds the app from `apps/app` and evaluates
[`vercel.mjs`](../apps/app/vercel.mjs) using the `uredan-app` project's
Production environment on a Production-target Git build. The serialized GitHub
release verifies the exact-SHA staged deployment and promotes it. An environment
edit requires a fresh staged build with that configuration. Rerunning promotion
alone reuses the existing deployment. Follow
[hosted environment reconciliation](#hosted-environment-reconciliation) and land
a reviewed `main` merge for rollout or rollback.

Named Vercel Schedules call the existing authenticated GET routes at the
reviewed UTC cadences. Promotion replaces the legacy Cron Jobs definitions.
Schedules on Pro can start within one minute of the nominal tick. Reminder
creation, editing, cancellation, and device permission still follow
[ADR 0025](./adr/0025-reminder-delivery-production-rollout.md). Calendar
selection, events, and stale-state recovery follow the existing
[Calendar UX research](./research/calendar-integrations-ux.md). The background
transport adds zero user steps across desktop and mobile. The same authenticated
routes use the existing Blob deadline gate and authoritative database workers.
Keeping both schedulers would
duplicate dispatch. Private function targets would require new route adapters.
Preview delivery uses the existing authorized manual smoke path.

Check the definitions using the intended Production rollout flags before
promotion. In the Vercel project after promotion, confirm the expected active
Schedules and an empty legacy Cron Jobs list. Check two consecutive reminder
and Calendar ticks for successful authenticated outcomes and confirm
`database: skipped` on idle ticks. Verify reminder delivery and Calendar
freshness when there is real demand. For Linear or Azure rollout, use the
existing hosted environment checks for credentials, capability gates and
cohorts, and prepare the log-drain monitors before rollout.

Use a Vercel access token and the project and team IDs to render the alert policy
from the active Production inventory.

```sh
curl --fail-with-body --silent --show-error \
  --header "Authorization: Bearer ${VERCEL_TOKEN}" \
  "https://vercel-schedules.com/v1/schedules?projectId=${VERCEL_PROJECT_ID}&teamId=${VERCEL_ORG_ID}&env=production&limit=100" |
  jq -e 'select(.cursor == null) | [.data[] |
    select(.source == "static" and .state == "active" and
      .target.type == "path" and .target.requestMethod == "GET") |
    {path: .target.path, schedule: .expression.cron}]' |
  node scripts/render-telemetry-alerts.mjs
```

Reconcile the hosted monitors against the rendered alerts and
`scheduledJobs`. Each scheduled provider needs its missed-run and failure
monitor at the listed cadence, and scheduled Linear
also needs its reconciliation backlog monitor. Remove those expectations
when the corresponding schedule is retired. The Linear retention monitor
is independent. Verify enabled jobs against a synthetic cohort before
expanding rollout. The renderer produces monitor configuration for the
operator to apply in the external alerting tool.

For a scheduler rollback, restore a reviewed deployment through the protected
release process and verify both inventory tabs and the live run cadence.
If the restored deployment uses legacy Cron Jobs, use
`pnpm exec vercel api /v9/projects/uredan-app --raw --scope uredan` and
`jq -e '.crons.definitions'` as input to the same alert renderer. Reconcile
monitors with the restored active inventory.
See [Vercel's migration guide](https://vercel.com/docs/schedules/migrate-from-cron-jobs)
and [rollback behavior](https://vercel.com/docs/deployments/instant-rollback).

## Merge-to-production checklist

1. Review migration SQL, tests, and forward-fix notes in the pull request.
2. Let required GitHub CI finish, including any affected app and website builds.
3. Verify affected desktop, mobile, authentication, persistence, rate-limit,
   and account behavior with CI or isolated local fixtures.
4. Merge the reviewed commit into `main`.
5. No release action is required. Follow both exact-SHA Vercel Production
   statuses and the automatically created `Release production` run: confirm a
   runtime-neutral change stops after impact classification, or follow a
   production-relevant change through migration, staged-artifact verification,
   and promotion.
6. Treat a failed release as a fail-closed incident. Production traffic stays
   on, or is restored to, the prior application; fix the cause in source and
   merge a new CI-validated commit.
7. After a release that changes auth or a provider integration, run
   the two manual [post-deployment smoke
   checks](./observability.md#post-deployment-smoke-checks). Neither creates
   production customer data.
8. Before a paid launch, and at least once per quarter, confirm the
   [recovery drill ledger](./recovery.md#drill-ledger) holds a current passing
   drill with teardown complete.

Payments are removed under [ADR 0053](./adr/0053-defer-payments-and-remove-billing.md).
There is no billing mode, payment credential, webhook, or subscription Cron Job
in the runtime contract. Historical database fields and migrations remain for
compatibility. Reintroducing charging requires a separate reviewed decision.
