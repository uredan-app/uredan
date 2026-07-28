# ADR 0005: Safe database migrations

- Status: Superseded by [ADR 0009](./0009-automatic-production-releases.md)
- Date: 2026-07-27

## Context

Vercel may briefly run old and new application versions concurrently, and Neon
preview branches must be reproducible from source.

## Decision

Use Drizzle with checked-in SQL migrations. Migrations are additive and
backward-compatible with the deployed application. Removal and destructive
cleanup happen in a later release after all code has stopped using the old
shape.

CI applies the complete migration sequence to disposable PostgreSQL. Preview
deployments use disposable branches in the development Neon project.
Production migrations run once through an approval-protected step before the
compatible application is promoted.

Product migrations never edit the Neon Auth managed schema and never include
production seed data.

## Consequences

- Pull requests contain reviewable schema history.
- Rollback usually means application rollback or a forward fix, not reversing
  an unsafe destructive migration.
- Production rollout must explicitly order migration and deployment.
- Emergency changes still require a checked-in migration and follow-up review.
