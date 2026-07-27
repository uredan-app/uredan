# ADR 0006: Postgres-backed application rate limits

- Status: Accepted
- Date: 2026-07-27

## Context

Auth, task mutation, billing, deletion, webhook, and cron endpoints need a
serverless-safe rate limit. The MVP must not depend on another external
service, and storing raw network addresses or user identifiers solely for
abuse controls would create avoidable sensitive data.

## Decision

Use an additive `rate_limits` table in the same environment-isolated Neon
database as the application. A single PostgreSQL upsert atomically increments
or resets a fixed window, so concurrent Vercel Functions share the same
decision.

Before storage, the application HMACs the endpoint scope and either:

- the owner ID derived from a validated session, when one is available; or
- a bounded request-source value for unauthenticated endpoints.

The HMAC uses an environment-specific `RATE_LIMIT_SECRET` with at least 32
characters. Raw owner IDs, addresses, authorization headers, webhook
signatures, and secrets are never stored or logged by the limiter.

Exhausted windows fail with HTTP 429 and `Retry-After`. Missing configuration
or unavailable storage fails closed with HTTP 503. Expired rows are eligible
for indexed opportunistic cleanup.

## Migration and rollout

Migration `0001_rate_limits.sql` only adds a table, checks, a primary key, and
an expiry index. It does not touch product or Neon Auth records.

1. Review and apply the complete migration chain to each isolated environment.
2. Set a distinct `RATE_LIMIT_SECRET` in that environment.
3. Promote the compatible application.

An application rollback is safe because older code ignores the additive table.
Do not reverse the production migration during rollback. If the counter shape
must change, ship another additive forward migration and move readers before a
later cleanup release.

## Consequences

- Rate limits remain consistent across Vercel Function instances.
- A database outage rejects protected mutations rather than bypassing abuse
  controls.
- The limiter adds one database round trip to protected requests.
- Fixed windows can allow a boundary burst; policy limits must account for
  that tradeoff.
