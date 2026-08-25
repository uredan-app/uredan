# ADR 0044: Privacy-safe operational telemetry and health contract

- Status: Accepted
- Date: 2026-08-25
- Related:
  [ADR 0005](./0005-safe-database-migrations.md),
  [ADR 0009](./0009-automatic-production-releases.md),
  [ADR 0012](./0012-mcp-first-application-access.md),
  [ADR 0035](./0035-vercel-first-staged-production-builds.md)

## Context

Uredan already refused to log customer content, but it refused per call site.
Each route invented its own event name, its own correlation field, and its own
redaction reasoning. `routeError` recorded only an error name, the planner sync
route built an elaborate content-free record nothing else reused, and the
Calendar, GitHub, and MCP paths each grew a third variant. A reviewer had to
re-derive the privacy argument for every new log line, and an operator had no
field that reliably joined a customer report to a server record.

The deployment also exposed one health surface, `/api/health`, which verifies
the migration ledger against the database. That is the right gate for a
release, but it is the wrong signal for two other questions: whether the
process is alive at all, and whether its dependencies are usable right now. A
single endpoint that fails on a database problem cannot distinguish a dead
Function from a degraded Neon branch.

Nothing paged. Sustained 5xx, dependency failures, rate-limit storms,
authentication failures, webhook failures, and missed Cron Jobs were all
visible only to someone already reading logs, and no artifact recorded who owns
a given failure or what to do about it.

## Decision

One module builds every operational record, and it accepts only bounded
machine-readable values. `apps/app/src/lib/telemetry.ts` holds an explicit
allowlist of detail keys and a value guard that admits booleans, safe integers,
`null`, and short tokens. A value shaped like a raw identity, an email address,
an IP address, a connection string, a signed token, or a payment account number
is dropped even under an allowed key, and each drop is counted in
`redactedFieldCount`.

This inverts the previous burden of proof. A call site cannot leak by
forgetting to redact; it can only fail to say something, and the failure is
visible in the record. Adding a field requires editing the allowlist, which is
a reviewed act with its own redaction tests.

Every record carries `requestId`, `route`, `method`, `status`, `outcome`,
`durationMs`, a stable `errorCode`, and the deployment's `environment`,
`release`, and `region`. Owners are correlated as a truncated HMAC keyed by
`RATE_LIMIT_SECRET`; when no secret is configured the field is omitted rather
than degraded. `withRouteTelemetry` emits exactly one record per request and
echoes `x-request-id` on the response, so a customer report joins to a server
record without either side handling customer content.

Health becomes three surfaces with three different dependency profiles:

- `/api/health/live` is dependency-free and proves only that the process
  serves. It reads no database, provider, secret, or feature flag.
- `/api/health/ready` bounds a database check and a credential-free Auth
  reachability probe, shares one result for five seconds, and answers `503`
  with coarse per-dependency status words.
- `/api/health` keeps its migration-ledger contract because the production
  release smoke test depends on it.

Readiness is deliberately not a release gate. It depends on a third party, and
a Neon Auth outage must not roll back an otherwise healthy Uredan deployment.
The release smoke set adds only the dependency-free liveness check.

The alert policy is a checked-in artifact,
`apps/app/src/lib/telemetry-alert-policy.json`, covering sustained 5xx,
dependency unavailability, sustained 429, authentication failures, webhook
failures, and missed scheduled runs. Each alert names a role owner and a
runbook section in `docs/observability.md`, and a test proves that every alert
watches an event, outcome, and error code the application actually emits.
Uredan runs no monitoring service inside this repository, so the policy is the
reviewed source an operator configures an external monitor from rather than a
runtime that fires by itself.

Initial availability and latency objectives live in `docs/observability.md` as
review triggers, not as a customer commitment. Uredan makes no public
availability promise before billing switches to `live`.

## Consequences

- A privacy review of a new log line is a diff of the allowlist, not a reread
  of the call site.
- The allowlist rejects fields nobody registered. That is intended friction; it
  costs one line in a reviewed file and prevents an accidental leak.
- Instrumentation currently covers the health, scheduled, webhook, and Auth
  routes, which is exactly the surface the alert policy watches. Other routes
  keep their mapped status and a content-free `routeError` record until they
  adopt the wrapper.
- Alerts are configured outside this repository. The policy file and its tests
  keep that configuration honest, but they cannot prove a monitor exists;
  verifying it stays part of the deployment checklist.
- Readiness performs a bounded outbound request to the Auth provider. The
  shared five-second result and the 2.5-second timeout keep an unauthenticated
  probe from amplifying into the provider.
- Objectives are measured from logs, not from a metrics pipeline. That is
  sufficient at the current volume and will need revisiting before a paid
  cohort.

## Rollback

Remove `withRouteTelemetry` from a route to return it to its previous logging,
and delete `/api/health/live` and `/api/health/ready`; neither is a release
gate, and `/api/health` is unchanged. Removing the allowlist itself requires a
superseding ADR, because per-call-site redaction is the state this record
rejects.
