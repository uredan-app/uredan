# Observability

Operators must be able to tell a healthy Uredan deployment from an Auth,
database, task, or scheduled-job failure without reading customer
content. This document is the operational contract for that: what the
application records, what it exposes, what pages an owner, and what "healthy"
means numerically.

## Privacy contract

Telemetry is content-free by construction, not by convention.
[`apps/app/src/lib/telemetry.ts`](../apps/app/src/lib/telemetry.ts) is the only
place a record is built, and it accepts only bounded machine-readable values:

- an optional field must be listed in `TELEMETRY_DETAIL_KEYS`; any other key is
  dropped and counted in `redactedFieldCount`;
- a value must be a boolean, a safe integer, `null`, or a token matching
  `/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/`;
- a value that looks like a raw identity, an email address, an IP address, a
  connection string or URL, a signed token, or a payment account number is
  dropped even under an allowed key.

Task titles, notes, checklists, attachments, and imported content therefore
cannot reach a log line, and neither can tokens, cookies, authorization
headers, `DATABASE_URL`, raw webhook bodies. An owner is
correlated as `ownerHash`, a truncated HMAC keyed by `RATE_LIMIT_SECRET`; when
no secret is configured the field is omitted rather than degraded, so a raw
owner ID has no path into telemetry.

Adding a field is a deliberate, reviewed act: extend `TELEMETRY_DETAIL_KEYS`
and its redaction tests in the same change.

Linear retention fields are more restrictive than the general value rule:
`expiredOAuthTransactions`, `expiredObservations` and `expiredUnlinkedMetadata`
accept only integers from 0 to 400; `pendingOwners` accepts 0 to 1,000;
`oldestPendingSeconds` accepts 0 to 2,147,483,647; `backlogLimited` accepts only a
boolean. Strings, nulls, fractions and out-of-bound values are redacted even
when their key is allowed. These fields never carry identities or content.
The hourly Slack OAuth purge reuses the same bounded `expiredOAuthTransactions`
counter with `provider: slack`. The hourly sync history retention job
(`job: purge-sync-history`) reports `prunedTaskChanges` and
`prunedSyncReceipts`, integers from 0 to 2,000,000, beside the shared
`attempted`, `processed`, `failed`, `healthy`, `pendingOwners` and
`backlogLimited` fields.

The daily task attachment cleanup (`job: purge-task-attachments`, ADR 0056)
reports its cleanup queue as `deletedObjects` and `failedObjects`, integers from
0 to 1,000, with `backlogLimited` when more rows wait than one run takes. Its
retried-upload sweep reports `settledUploads`, from 0 to 2,000,000;
`sweptUploads`, `unmatchedUploads`, `changedUploads` and `failedUploads`, from
0 to 1,000; `deletedUploadObjects`, from 0 to 100,000; and the boolean
`uploadBacklogLimited`. They count prefixes and objects, never a pathname,
filename or owner.

## Record shape

Every instrumented route emits exactly one `route_request` record:

| Field                | Meaning                                                          |
| -------------------- | ---------------------------------------------------------------- |
| `event`              | `route_request`                                                  |
| `requestId`          | Correlation ID for this request                                  |
| `route`              | Stable route template, never a populated path                    |
| `method`             | HTTP method                                                      |
| `status`             | Response status                                                  |
| `outcome`            | `succeeded`, `rejected`, `rate_limited`, `unavailable`, `failed` |
| `durationMs`         | Server-side duration                                             |
| `errorCode`          | Stable code such as `auth_required` or `dependency_unavailable`  |
| `environment`        | `production`, `preview`, `development`, or `unknown`             |
| `release`            | Seven-character deployment commit                                |
| `region`             | Vercel Function region                                           |
| `ownerHash`          | Keyed owner correlation, or `null`                               |
| `redactedFieldCount` | Fields the allowlist withheld                                    |

`requestId` propagates an inbound `x-request-id`, falls back to Vercel's
`x-vercel-id`, and is otherwise generated. Only a bounded token is accepted, so
a caller cannot smuggle content through the header. Every instrumented
response echoes the value in `x-request-id`, which is what an operator asks a
reporter for.

Stable error codes are the alert vocabulary: `auth_required`,
`conflict`, `dependency_unavailable`, `forbidden`,
`internal_error`, `malformed_request`, `not_found`, `rate_limited`,
`request_too_large`, `unsafe_request`, and `validation_failed`.

Scheduled routes add `job`, so an absent record is itself the signal for a
missed run. Health routes add `database`, `auth`, and `healthy`.

Current instrumentation covers both health routes and liveness, the configured
Vercel Schedules, the GitHub webhook, the Google Calendar notification receiver,
the Neon Auth proxy, and the Status workflow save
(`PATCH /api/task-system/statuses`). That save's `durationMs` includes the time
it holds the owner's sync lock while refreshing the tasks the workflow affects,
about 0.1 ms per task; see the `set-status` notes in
[deployment](./deployment.md). Every other route still returns a stable
mapped status, and `routeError` records a content-free failure for it. New
route handlers should adopt `withRouteTelemetry`.

The Linear retention job keeps its five-minute heartbeat. Database sweeps
report aggregate deletion counts and a bounded queue backlog. An idle tick
reports `database: skipped, phase: idle` without fabricating a backlog sample.
An owner failure, clipped backlog or
`oldestPendingSeconds >= 86400` yields `healthy: false` and HTTP 503; a global
database failure yields a generic 500. Alert on a failed run, two missed ticks,
no database attempt for 20 minutes, clipping or age reaching twelve hours.
Verify the drain rate against the
24-hour retention objective. Queue age is conservative for unfinished owners
and excludes undiscovered demand; success alone does not prove the entire
retention objective. See the
[Linear retention runbook](./deployment.md#linear-scheduled-retention) for limits,
capacity evidence and recovery. Hosted monitoring verification remains a rollout
gate.

## Health endpoints

| Route               | Dependencies   | Purpose                                   |
| ------------------- | -------------- | ----------------------------------------- |
| `/api/health/live`  | None           | Liveness: proves the process is serving   |
| `/api/health/ready` | Database, Auth | Readiness: proves dependencies are usable |
| `/api/health`       | Database       | Migration-ledger gate used by the release |

`/api/health/live` never touches a database, an auth provider, a secret, or a
feature flag, so it stays truthful while a dependency is degraded. It is quiet
on success to keep a high-frequency probe from dominating the log volume.

`/api/health/ready` returns
`{ "status": "ok" | "unavailable", "checks": { "database": …, "auth": … } }`,
where each check is `ok`, `skipped`, `timeout`, or `unavailable`, and answers
`503` when any dependency is unusable. Each dependency is bounded at 2.5
seconds and the result is shared for 5 seconds, so an unauthenticated probe
cannot fan out to Neon and Neon Auth once per request. The Auth probe sends no
cookies and carries no customer data; any provider response proves
reachability. No response discloses a hostname, a connection string, a provider
error, or migration detail.

`/api/health` keeps its existing contract because the production release smoke
test depends on it.

## Objectives

These are the initial objectives for the single-region `iad1` deployment.
Measure them over a rolling 28-day window against `route_request` records with
`environment: production`.

| Objective                      | Target                      | Measured by                                        |
| ------------------------------ | --------------------------- | -------------------------------------------------- |
| Authenticated app availability | 99.5%                       | Share of non-`failed`, non-`unavailable` outcomes  |
| Readiness availability         | 99.5%                       | Share of `/api/health/ready` records returning 200 |
| Planner read latency           | p95 ≤ 800 ms                | `durationMs` on planner read routes                |
| Task mutation latency          | p95 ≤ 1000 ms               | `durationMs` on task-system write routes           |
| Reminder delivery freshness    | ≥ 99% of minutes have a run | `job: deliver-reminders` records                   |

An objective is a review trigger, not a promise to a customer. Uredan has no
public availability commitment before general availability; revisit
these numbers in the same change that makes that switch.

## Alert policy

[`apps/app/src/lib/telemetry-alert-policy.json`](../apps/app/src/lib/telemetry-alert-policy.json)
is the reviewed source. Uredan runs no monitoring service inside this
repository, so an operator configures a Vercel log drain or an equivalent
monitor from that file. Its tests prove that every alert watches a signal the
application actually emits and names both an owner and a runbook section here.
For the active job list and applicable alerts, use the
[schedule inventory procedure](./deployment.md#work-source-schedule-registration).

| Alert                                       | Severity | Owner               | Runbook                                                         |
| ------------------------------------------- | -------- | ------------------- | --------------------------------------------------------------- |
| Sustained 5xx responses                     | Page     | `uredan-operations` | [Runbook](#runbook-sustained-5xx-responses)                     |
| Dependency readiness failing                | Page     | `uredan-operations` | [Runbook](#runbook-dependency-readiness-failing)                |
| Sustained 429 responses                     | Ticket   | `uredan-operations` | [Runbook](#runbook-sustained-429-responses)                     |
| Authentication failing                      | Page     | `uredan-operations` | [Runbook](#runbook-authentication-failing)                      |
| Webhook processing failing                  | Page     | `uredan-operations` | [Runbook](#runbook-webhook-processing-failing)                  |
| Linear source reconciliation falling behind | Page     | `uredan-operations` | [Runbook](#runbook-linear-source-reconciliation-falling-behind) |
| Linear retention falling behind             | Page     | `uredan-operations` | [Runbook](#runbook-linear-retention-falling-behind)             |
| Missed scheduled run                        | Page     | `uredan-operations` | [Runbook](#runbook-missed-scheduled-run)                        |

`uredan-operations` is a role, not a person. It is currently held by the
`uredan` Vercel team owner. Keep the holder's contact details in the alerting
tool and out of this repository, exactly as the billing contact is handled in
the [deployment guide](./deployment.md).

## Runbooks

Every runbook starts the same way: take the `requestId` from the alert, filter
`route_request` on it, and read `route`, `errorCode`, `release`, and `region`.
Never ask a reporter for task content; ask for the `x-request-id` header their
browser received.

### Runbook: sustained 5xx responses

1. Group failing records by `route` and `release`. A single `release` implicates
   the last promotion.
2. Check `/api/health/ready`. If it is `unavailable`, follow the dependency
   runbook instead; the 5xx wave is a symptom.
3. If one route dominates and the previous release was healthy, restore
   production with `vercel rollback` for `uredan-app` as described in the
   [deployment guide](./deployment.md), then fix forward in a reviewed pull
   request.
4. If the errors span routes with a healthy readiness check, inspect Neon for
   connection exhaustion before changing application code.

### Runbook: dependency readiness failing

1. Read `checks` in the `/api/health/ready` body. `database` and `auth` fail
   independently.
2. `database: unavailable` — confirm the Neon project is up and the production
   branch is not suspended. `timeout` usually means saturation, not an outage.
3. `database: unavailable` immediately after a release can also mean the
   migration ledger does not match the deployed application. Confirm the
   release workflow applied the expand-only chain before it promoted.
4. `auth: unavailable` — check the Neon Auth status page. Sign-in is
   unavailable, but existing sessions and the planner replica keep working; do
   not roll back the application for a provider outage.
5. Never put a credential, hostname, or provider error into an incident note.

### Runbook: sustained 429 responses

1. Group by `route` and `ownerHash`. One dominant hash is a runaway client;
   many hashes on one route is a capacity problem.
2. For a runaway MCP client, revoke its grant in Settings; the hash correlates
   records without identifying the owner to the responder.
3. Re-tune the policy in `apps/app/src/lib/rate-limit.ts` only through a
   reviewed pull request. Do not raise a limit during an incident.
4. `errorCode: dependency_unavailable` on a rate-limited route means the
   rate-limit store itself is failing closed. Treat it as a database incident.

### Runbook: authentication failing

1. Separate `outcome: failed` on `/api/auth/[...path]` from an ordinary rise in
   `auth_required` rejections. Only the first is an Uredan-side failure.
2. Check Neon Auth and Google OAuth status. Verify that the production Google
   OAuth credentials and the Neon Auth project have not been rotated or
   suspended.
3. Confirm `NEON_AUTH_BASE_URL` and `NEON_AUTH_COOKIE_SECRET` are still present
   in Vercel Production. A partially configured pair fails closed by design.
4. For MCP, read `mcp_auth_verification_failed` records. Their `reason` and
   `providerOperation` distinguish a WorkOS outage from an expired grant.
5. Never log or paste a token, a cookie, or an authorization header.

### Runbook: webhook processing failing

1. Identify the receiver from `route`: GitHub or Google Calendar.
2. A `401` on a webhook route is a signature failure. Verify the environment's
   webhook secret rather than disabling verification.
3. Never copy a webhook body into an incident note. The `requestId`, the
   `errorCode`, and the provider's own dashboard are sufficient.

### Runbook: Linear retention falling behind

1. Filter production records for `job: purge-linear-retention`. The five-minute
   schedule requires a record even when there is no due work; two missed ticks
   indicate a scheduler, authentication or database problem. Uredan's
   recurring schedules run in Production. An idle tick counts as a heartbeat.
   Confirm a `database: attempted` record at least every 20 minutes even when idle.
2. Inspect aggregate `failed`, `skipped`, `pendingOwners`, `backlogLimited` and
   `oldestPendingSeconds`. Twelve hours or clipping requires intervention;
   24 hours breaches the retention objective. Queue age is conservative for
   unfinished owners and does not count undiscovered demand.
3. Restore database/scheduler health and compare the sustained drain rate with
   due-owner/row volume on an isolated synthetic database. Keep Linear capture
   gates off when capacity is unverified or backlog continues to grow.
4. Follow the [deployment runbook](./deployment.md#linear-scheduled-retention)
   for authenticated retries, expiring claims and the forward-fix rollback.
   Never bypass owner/deletion locks, change expiry deadlines or include source
   content, owner UUIDs or credentials in incident notes.

### Runbook: missed scheduled run

1. Compare the last `route_request` record for each job in the
   [active Production schedule inventory](./deployment.md#work-source-schedule-registration)
   against its cadence. For Linear reconciliation and Azure work sync, count
   only configured runs. Their absence is expected while their schedules are off.
2. Expect records from the promoted Production deployment. Preview
   deployments and staged Production builds do not run the jobs.
3. A `401` on a cron route means `CRON_SECRET` drifted between Vercel and the
   deployment. Rotate it in Vercel Production and redeploy.
4. `deliver-reminders` runs every minute and is the most time-sensitive job; a
   gap delays reminders but never loses them, because delivery is due-scan
   based.
5. `purge-sync-history` runs hourly. A gap only delays pruning of superseded
   sync changes and expired receipts; it never affects synchronization. A
   `503` means at least one owner failed and is retried an hour later; see
   [sync history retention](./deployment.md#sync-history-retention).
6. If a job returns `503` while its records keep arriving, the job is running
   and reporting degraded work. Use that job's runbook; Linear retention may
   report local failures or an overdue backlog without contacting a provider.

### Runbook: Calendar and reminder wakeup effectiveness

Compare `route_request` records for `deliver-reminders` and
`sync-calendar-integrations` over the same traffic and schedule windows. Count
`database=skipped` for pre-Postgres exits and `database=attempted` for
invocations that enter the database path. The latter counts invocations, with
each invocation potentially issuing multiple queries. An attempted invocation
with `idleBatch=true` claims or processes no work. Manual key-retirement
requests use the direct path.

Track `reminderClaimLatenessSeconds` for the oldest first attempt in each
batch and `reminderHandoffLatenessSeconds` for the oldest scheduled reminder a
push service accepted during that run, including retries. Browser and OS display
occur separately. Track Calendar's `calendarP95FreshnessSeconds` on database
sweeps and use the existing aggregate Calendar health event for backlog,
retention, and watch alerts. A skipped minute has no new freshness measurement.
A clustered increase in `due_work_wakeup_failed` or aggregate lateness calls
for checking Blob availability and the bounded repair path. Compare Neon
active time and compute units over matched periods. Other jobs and user traffic
can still keep the database active.

## Post-deployment smoke checks

These checks create no production customer data. They read health surfaces and
assert that an unauthenticated caller is rejected; none of them signs in,
writes a task, or creates a subscription.

The production release workflow runs the first three automatically, before and
after promotion, and restores the previous deployments when they fail:

1. `GET /api/health` returns `200` — the deployed application matches the
   checked-in migration ledger.
2. `GET /api/health/live` returns `200` — the promoted Function serves traffic.
3. `GET /api/tasks?startDate=2000-01-01&days=1` returns `401` — the
   authenticated boundary is intact.
4. The website returns `200` at `/`.

Run these two by hand after a release that changes auth or a
provider integration:

5. `GET /api/health/ready` returns `200` with `database: "ok"`. Expect
   `auth: "ok"` in production; `skipped` means Neon Auth is not configured and
   is only correct outside production.
6. Load `/sign-in` and confirm it renders. Do not complete a sign-in with a
   customer account; use the operator's own account if a full journey is
   required.

Readiness is deliberately not a release gate. It depends on a third party, and
a Neon Auth outage must not roll back an otherwise healthy Uredan deployment.
It is the continuous monitor instead.

## Related

- [Deployment guide](./deployment.md)
- [Data recovery](./recovery.md)
- [Testing guide](./testing.md)
- [ADR 0044: privacy-safe operational telemetry](./adr/0044-privacy-safe-operational-telemetry.md)

### Runbook: Linear source reconciliation falling behind

1. Filter production records for `job: sync-linear-work-sources`. Establish that
   the exact registered Linear manifest, read flags and explicit owner cohort
   are enabled and the job is scheduled. Page on three missed one-minute
   configured runs for an enabled cohort, any failed run or clipped backlog.
2. Inspect only aggregate pendingConnections, oldestSyncSeconds and
   oldestReconciliationSeconds. Ticket on sync age at least 600 seconds or
   complete-read age at least 7,200 seconds for ten minutes. Page on sync age
   3,600 seconds or complete age 14,400 seconds. Ages include active leases and
   backoff, and exclude paused/revoked/permission-required/deleting accounts.
   Settings owns account-specific recovery; never log identities or source text.
3. Check request budgets, provider rate limits and selected-scope size against
   the [capacity contract](./deployment.md#linear-scheduled-read-reconciliation).
   Four accounts per minute is a bounded service rate; a five-minute due time
   does not guarantee capacity for every permitted cohort. Reduce the rollout
   cohort or supported resource scope rather than bypassing budgets or backoff.
4. Disable the Linear/read gate while investigating persistent failures. A
   partial provider result, stale grant/scope or failed database commit retains
   the previous source snapshot and watermark; recovery resumes from the last
   committed overlap or a complete read. Canonical task fields and retained
   links remain available. Never fabricate progress or treat absence as deletion.
5. Verify healthy commits, decreasing ages and independent account recovery in
   a synthetic hosted cohort before restoring rollout. Local tests do not prove
   live GraphQL permissions, cron delivery or monitoring installation. Outbound
   issue creation remains separately disabled.
