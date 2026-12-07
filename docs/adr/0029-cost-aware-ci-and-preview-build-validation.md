# ADR 0029: Cost-aware CI and Preview build validation

- Status: Accepted
- Date: 2026-08-10
- Amended: 2026-08-14
- Partially supersedes: [ADR 0009](./0009-automatic-production-releases.md)
- Partially superseded by:
  [ADR 0035](./0035-vercel-first-staged-production-builds.md),
  [ADR 0058](./0058-production-only-vercel-deployments.md)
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

Pull requests retain one required status named `Validate monorepo`. A small
classifier fans the exact pull-request diff into three coarse hosted lanes:

- quality policies, typechecking, and affected unit tests;
- disposable PostgreSQL and migration integration when server or data behavior
  is affected; and
- Storybook, focused browser smoke, and affected product-build proof.

The required status is a lightweight fail-closed aggregator over those lanes.
This restores bounded parallel feedback without returning to one hosted job per
tool. Draft pull requests do not acquire a runner; marking a pull request ready
starts validation, and converting it back to draft cancels stale work.

Quality and product lanes restore lane-scoped Turborepo artifacts from GitHub's
cache. Deterministic app unit tests are cacheable and use Vitest's static
changed-file graph for ordinary pull requests. Root task graphs, package
manifests, test configuration, unavailable comparisons, and manual validation
fail open to the complete app unit suite. Formatting normally checks only added
or modified files and fails open to the whole repository when formatting or
package configuration changes.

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

No Actions spending cap, overage budget, artificial test-count limit, or larger
runner is part of this decision. Cost reduction comes from avoiding duplicate
work, reusing content-addressed task results, selecting related unit tests,
skipping irrelevant browser work, stale draft runs, and redundant builds. The
three macro-lanes are the maximum normal fan-out; classifier and aggregator
remain setup-free apart from checkout in the classifier.

## Consequences

- The required context name remains stable, so branch protection does not need
  a migration while the job topology changes.
- Pull-request feedback is bounded by the longest affected macro-lane instead
  of the sum of every test family. The small number of repeated runner setups
  is offset by affected-test selection and cache reuse; one-job-per-tool fan-out
  remains rejected.
- Test selection and caching never apply to the opt-in PostgreSQL suites.
  Database integration always executes against newly prepared disposable
  databases when the classifier marks that lane required.
- Wall-clock browser performance probes do not gate ordinary pull requests on
  variable shared-runner hardware. They remain directly runnable and in the
  complete manual browser matrix, while deterministic interaction smoke and
  collision-unit coverage remain merge-blocking.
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
