# ADR 0025: Reminder delivery production rollout

- Status: Accepted
- Date: 2026-08-09
- Partially supersedes:
  [ADR 0009](./0009-automatic-production-releases.md)
- Extends:
  [ADR 0014](./0014-advanced-personal-task-workflows.md)

## Context

ADR 0014 accepted one server-authoritative Web Push reminder per active task
and deliberately kept delivery disabled until scheduler, capacity, query-plan,
and physical-browser gates were complete. The application already contains
the reminder capability, owner-scoped browser subscriptions, privacy-safe push
payload, delivery receipts, retry and terminal-subscription handling,
service-worker display and click-through, and explicit Account opt-in.

Production now runs on Vercel Pro, which supports the required one-minute Cron
Job. Vercel invokes Cron Jobs only for Production deployments, so a Preview
deployment cannot honestly claim the same automatic scheduler. The global
claim currently scans an owner-first index and takes the oldest ten rows,
which can let one owner's burst consume the complete batch.

The required global schedule index targets the existing `task_reminders`
table. ADR 0009 correctly rejects an unreviewed existing-table index from the
automatic migration subset, so this rollout needs a separately designed
online preparation instead of weakening that default.

## Decision

Enable reminder delivery with three explicit deployment modes:

- `disabled` remains the fail-closed default;
- `manual_preview` is allowed only when `VERCEL_ENV=preview`, uses isolated
  Preview credentials, and enables subscription plus an authorized manual
  delivery invocation without claiming automatic background scheduling; and
- `scheduled` requires the existing scheduled-delivery flag and registers the
  Production endpoint once per minute.

Both enabled modes require a valid matching P-256 VAPID pair, a valid contact
subject, `CRON_SECRET`, and a separate `RATE_LIMIT_SECRET`, with both secrets
at least 32 characters. Preview and Production never share those credentials.
Permission remains user-initiated through Account, and notification content
remains generic.

Change the due-reminder claim to reserve the first pass for at most one oldest
eligible reminder per owner. If batch capacity remains, fill it with the
remaining globally oldest eligible reminders. Both passes keep row locks,
`SKIP LOCKED`, lease eligibility, schedule-version rechecks, and the existing
ten-row delivery bound. This prevents one owner's burst from consuming every
slot while retaining capacity when fewer than ten owners are due.

Add `task_reminders_due_schedule_idx` on
`(status, resolved_at, id)`. The checked-in Drizzle migration uses an exact
`CREATE INDEX IF NOT EXISTS` statement so disposable CI and isolated Preview
databases can build it transactionally. Production must first run one exact,
idempotent preparation command under the existing migration advisory lock:

1. inspect any same-named index and require the expected public table, B-tree,
   ordered columns, non-unique shape, and valid/ready state;
2. remove only an invalid same-named interrupted build;
3. create the index with `CREATE INDEX CONCURRENTLY` when it is absent;
4. verify the exact resulting shape; and
5. release the advisory lock before the ordinary hash-verified Drizzle chain
   records the migration as a no-op for that already-present index.

The automatic SQL checker receives one exact allowlist entry for this index
name, table, method, columns, and `IF NOT EXISTS` form. Every other
existing-table index, `IF NOT EXISTS`, concurrent statement, or drift-masking
operation remains rejected. Production release provenance, database URL
validation, migration-ledger verification, application staging, promotion,
and rollback are unchanged.

The Production `vercel.json` schedule calls
`GET /api/cron/deliver-reminders` every minute. Vercel supplies the existing
Bearer `CRON_SECRET`. Preview QA invokes that same authenticated route
manually and the Settings UI visibly identifies manual Preview delivery.

## Consequences

- Ordinary task, due-date, reminder, and Settings step counts do not change.
  No new prompt, route, navigation item, modal, or browser timer is introduced.
- One owner receives at least one fair first-pass slot when its oldest due row
  fits the batch; spare capacity still drains large backlogs oldest-first.
- The global due scan has a reviewed index before either rollout mode is made
  available on the corresponding deployment.
- A failed or interrupted concurrent index preparation does not advance the
  Drizzle ledger or promote an application. A later run may remove only the
  invalid same-named index and retry. A valid index left before ledger recording
  is adopted after exact-shape verification.
- Application rollback disables the relevant mode and redeploys. The additive
  index and existing reminder/subscription rows remain compatible; schema
  rollback is a forward fix.
- Preview can verify subscription, encryption, provider handoff, display, and
  click-through, but it is not evidence of automatic background cadence.
- Production readiness still requires content-free scheduler observation and
  supported physical desktop and installed-PWA checks. Platform acceptance may
  delay or suppress display and the existing UI continues to state that limit.

## Due-work wakeup amendment (2026-12-07)

The protected deployment retains its minute schedule. A shared, private Vercel
Blob deadline now allows the cron to skip Postgres before the rate-limit check
when no reminder can be due. Reminder writes advance the deadline with a
transaction fence. PostgreSQL still claims fairly and rechecks the schedule
version, lease, retry deadline, and task lifecycle. Cancellation or postponement
may leave one conservative early wakeup.

The owner accepted a full Postgres repair sweep within ten minutes of the
previous snapshot for a lost wake signal. The normal minute cadence and Web
Push behavior stay in place. If Blob reads fail, minute scans resume. An
overlapping snapshot cannot supersede a newer signal. The same mechanism gates
Calendar reconciliation as described in ADR 0027. Rollback and measurements are
in the [deployment runbook](../deployment.md#calendar-and-reminder-database-wakeups).
