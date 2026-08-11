# ADR 0029: Cost-aware CI and Preview build validation

- Status: Accepted
- Date: 2026-08-10
- Partially supersedes: [ADR 0009](./0009-automatic-production-releases.md)
- Related:
  [ADR 0001](./0001-turborepo-and-vercel-projects.md),
  [ADR 0005](./0005-safe-database-migrations.md)

## Context

Uredan's private-repository GitHub Actions allowance is shared across pull
requests and production releases. The original pull-request workflow started
many separate hosted jobs that each repeated checkout and dependency setup and
each incurred per-job minute rounding. A daily full-regression workflow also
repeated the required pull-request lanes before running the complete browser
matrix, even while that matrix was not consistently green.

The app and website are already separate Vercel projects. Vercel Preview builds
therefore provide the deploy-target build proof for feature branches, while the
protected production controller deliberately creates new Production-target
artifacts only after migration checks. Preview artifacts cannot be promoted as
production substitutes because their environment and disposable database
contract differ.

Repository transfers or Git integration outages can make Vercel Preview status
contexts disappear. Missing external status is not acceptable build evidence,
but it also should not make pull requests permanently unmergeable when GitHub
can perform the same affected product build.

## Decision

Pull requests have one required GitHub-hosted job named `Validate monorepo`.
The job classifies the exact pull-request diff, performs one checkout and
dependency installation, and then runs the applicable policy, type, unit,
PostgreSQL, Storybook, and focused browser lanes in fail-fast order. Draft pull
requests do not acquire a runner; marking a pull request ready starts
validation, and converting it back to draft cancels stale work.

Product build validation is target-aware:

- an affected app or website waits for its exact-head Vercel Preview status;
- a discovered Vercel failure fails the required job;
- if the expected status contexts do not appear, the same job builds only the
  affected product or products on GitHub as a fail-closed fallback; and
- documentation, tests, Storybook-only files, and an unaffected product do not
  trigger an unrelated product build.

The Vercel projects remain connected to `uredan-app/uredan`, keep their existing
project IDs and roots, and keep native Git deployment from `main` disabled.
Production continues to use the serialized, migration-first controller from
ADR 0009; it does not reuse Preview artifacts.

`Full CI` becomes a manual diagnostic workflow dedicated to the complete
Chromium and WebKit viewport matrix. It does not repeat gates already required
on the pull request, does not run on a schedule while the full suite is being
stabilized, and keeps the existing failure-artifact diagnostic window.

Every `main` push performs a cheap production-impact preparation. The expensive
protected release runs only when the diff from the most recent workflow that
actually completed the promotion step contains a production-relevant change.
Documentation, tests, screenshots, and Storybook-only changes are release
neutral. Failure to identify an unambiguous promoted baseline fails open by
running the full release, and manual dispatch always runs it. Migration,
provenance, staging, smoke, promotion, and restoration behavior inside the
release remains unchanged.

No Actions spending cap, overage budget, or artificial test-count limit is part
of this decision. Cost reduction comes from avoiding duplicate work, repeated
runner setup, rounded tiny jobs, stale draft runs, and redundant builds.

## Consequences

- The required context name remains stable, so branch protection does not need
  a migration while the job topology changes.
- Pull-request feedback is less parallel but uses one runner setup and one
  per-job rounding boundary. Cheap failures prevent later expensive steps from
  starting.
- Vercel absorbs normal app and website Preview builds after its Git integration
  is healthy; GitHub remains a safe automatic fallback rather than a second
  mandatory build provider.
- A broken or absent Vercel status cannot silently bypass build validation.
- The full cross-browser matrix is intentionally operator-triggered until its
  reliability and measured value justify a new schedule.
- Runtime-neutral merges do not build two Production artifacts or enter the
  production secret environment. The next runtime release still compares from
  the last actual promotion, so earlier deployable changes cannot be skipped.
- Production database and alias safety remain governed by ADR 0009.
