# ADR 0035: Vercel-first staged Production builds

- Status: Accepted
- Date: 2026-08-18
- Partially supersedes:
  [ADR 0009](./0009-automatic-production-releases.md) and
  [ADR 0029](./0029-cost-aware-ci-and-preview-build-validation.md)
- Related:
  [ADR 0005](./0005-safe-database-migrations.md)

## Context

The protected production controller previously uploaded the repository and
waited for both Vercel Production builds from a GitHub-hosted runner. The build
compute already ran on Vercel, but the runner stayed allocated for the full
remote build and inspection interval. That duplicated orchestration cost in
GitHub Actions even though Vercel capacity is available to the project.

Vercel can build a Production-branch commit without assigning its custom
production domains. GitHub receives an exact-commit status from each connected
Vercel project when its build finishes. Those staged artifacts can therefore
exist before the migration controller starts without receiving production
traffic.

The app and website must still release as one exact-SHA pair. A monorepo
affected-project optimization that skips either Vercel project would make that
pair unavailable and weaken the existing coordinated promotion and rollback
contract.

## Decision

Both checked-in project configurations enable Vercel Git deployment for
`main`. In the Vercel project settings, automatic custom-production-domain
assignment and affected-project deployment skipping are both disabled. A
`main` commit consequently creates staged Production-target builds for both
projects, but it does not change `app.uredan.com` or `uredan.com`.

The `Release production` workflow is triggered by successful GitHub commit
status events for the two exact Vercel contexts. Its job-level filter admits
only `main` statuses from `Vercel – uredan-app` and `Vercel – uredan-web`, so
unrelated and Preview status events do not acquire runners. Preparation then:

1. proves the event SHA is the current `origin/main`;
2. reads the complete exact-SHA commit-status set through the GitHub API;
3. fails closed on a terminal Vercel failure and waits when either expected
   context is absent or pending; and
4. applies the existing production-impact classification and provenance
   baseline.

The first successful project status may create a short preparation run that
stops while its peer is pending. The status that completes the pair starts the
protected release. Manual dispatch also requires both exact-SHA staged builds;
it does not rebuild missing artifacts.

The protected controller retains reconciliation, the emergency stop,
provenance validation, immutable migration-ledger checks, the database advisory
lock, expand-only migrations, smoke tests, a pending GitHub Deployment record,
freshness checks, coordinated promotion, and verified restoration. It now
looks up the prebuilt deployments instead of invoking `vercel deploy`. Each
accepted artifact must:

- match the release SHA and expected project ID;
- have `source=git`, `target=production`, and `readyState=READY`;
- report only the reviewed `iad1` Function region; and
- pass the same staged app and website smoke checks before promotion.

The ordering is therefore staged build, migration, verification, and
promotion. This does not make application code live before migration: custom
domains remain on the previous deployments until the controller promotes the
verified pair. Builds never run migrations, and every migration remains
backward-compatible with the currently served application under ADR 0005.

The controller verifies the two external Vercel project switches before using
a staged artifact. Configuration drift fails closed before database mutation.

## Consequences

- Vercel owns both production builds and their wait time. GitHub Actions pays
  only for short status classification plus the protected migration,
  verification, and promotion work.
- A build failure happens before database access and leaves both canonical
  domains unchanged.
- Both Vercel projects build every `main` commit, including a change that is
  neutral to one project. This is intentional because one exact-SHA pair is
  required for atomic recovery semantics.
- A production-neutral commit can still create staged Vercel artifacts, but
  its GitHub workflow stops after impact classification and does not enter the
  protected environment.
- The first of the two successful statuses can consume one rounded GitHub job
  minute. That small classifier cost replaces the previous multi-minute runner
  wait for two remote builds.
- If the Git integration is unavailable, the release fails closed. The
  operator repairs the integration and redeploys the exact current `main` SHA;
  GitHub does not silently recreate the artifacts.

## Rollback

Disable Git deployment from `main` in both checked-in project configurations
before re-enabling automatic custom-domain assignment. Existing canonical
aliases remain on the last promoted deployments throughout that change. A
return to controller-created builds requires another accepted ADR because it
reintroduces GitHub runner wait time and changes the artifact authority.
