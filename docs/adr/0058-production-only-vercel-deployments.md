# ADR 0058: Production-only Vercel deployments

- Status: Accepted
- Date: 2026-12-07
- Partially supersedes:
  [ADR 0003](./0003-neon-auth-environment-isolation.md),
  [ADR 0029](./0029-cost-aware-ci-and-preview-build-validation.md), and
  [ADR 0044](./0044-hosted-environment-contract-checks.md)
- Retains the release sequencing in
  [ADR 0035](./0035-vercel-first-staged-production-builds.md)

## Decision

Disable Preview deployments in both Vercel projects. Restrict Git deployments
to `main` in both project configurations. Vercel still stages both exact-SHA
Production builds for the protected release controller. The app build rejects
a Preview target before invoking Next.js. The controller applies migrations
and verifies the staged builds before promoting the pair.

Keep `Validate monorepo` as the required pull-request check. GitHub Actions
builds the affected products with mock authentication and uses disposable
PostgreSQL to validate database behavior and the migration chain. Retire
Preview status polling, build-time Preview migrations, and the GitHub workflow
and scoped secret for cleaning up Neon Preview branches.

Production is the only required target in the hosted environment audit.
Continue checking the scoping and distinctness of Production credentials
where nonproduction configuration exists. Local development defaults to mocks
and uses independent synthetic resources when a live integration is required.

## Consequences

Pull requests have local and CI build proof. End-to-end evidence that requires
a real provider or hosted credentials still needs the applicable rollout
conformance and an authorized isolated fixture or production validation
cohort. Successful CI does not establish that conformance. The migration,
staged promotion, and rollback checks still apply to every production release.

Reintroducing previews would require a separately agreed hosting and
database-isolation decision before setting up new resources or CI automation.
