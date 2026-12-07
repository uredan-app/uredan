# ADR 0044: Hosted environment contract checks

- Status: Accepted
- Date: 2026-08-25
- Partially superseded by:
  [ADR 0058](./0058-production-only-vercel-deployments.md)

## Context

Correct production and preview behavior depends on hosted environment
configuration that lives outside this repository. The environment map in
`docs/deployment.md` describes required names, deployment-target scoping,
mode combinations, URL formats, and Production/nonproduction secret isolation,
but nothing enforced it. A missing variable, a secret attached to both
Production and Preview, a mock provider mode left in a deployed environment, or
a stale `.env.example` placeholder promoted into a hosted scope could only be
found by manual review or by a production incident.

An automated check must not become a disclosure channel of its own. Reading
hosted values to compare them is necessary to prove isolation, so the check has
to be able to see values it must never print, log, or persist.

## Decision

Keep one machine-readable environment contract in
`scripts/check-environment-contract.mjs` covering every variable in
`.env.example` for both Vercel projects, and run it in two modes.

`pnpm env:check` runs offline in CI with no credentials and no network. It
proves the contract, `.env.example`, the documented environment map, and the
canonical production origins pinned in the release workflow still agree, so a
new variable cannot be added in one place only.

`pnpm env:audit:hosted` reads the Vercel environment inventory through the
Vercel API and validates hosted configuration. The protected production release
runs it after provenance verification and before any migration or promotion.

The audit is fail-closed and value-blind:

- findings name a variable, a deployment target, and the rule that failed, and
  the script refuses to emit a message that repeats a configured secret;
- Production and nonproduction isolation is proven by comparing SHA-256
  digests, never values, and an isolation requirement that cannot be proven is
  a failure rather than an assumption;
- deployed environments reject mock and test provider modes, a single Vercel
  entry shared between Production and a nonproduction target, contradictory
  duplicate entries, hosted reuse of a checked-in placeholder, and a rollout
  flag without the credentials and keyrings it depends on;
- Preview isolation flags are validated only in Preview and production database
  variables only in Production.

The Vercel team owner is the accountable rotation owner for every hosted
secret, and per-secret systems of record and rotation triggers are recorded in
`docs/deployment.md`.

## Consequences

- Missing, mis-scoped, or contradictory hosted configuration aborts a release
  before migrations run instead of reaching production.
- Adding an environment variable now requires updating `.env.example`, the
  environment map, and the contract in the same change; CI fails otherwise.
- The audit needs a Vercel token that can read decrypted project environment
  variables. Variables stored as Vercel sensitive values cannot be compared, so
  the three secrets that must be proven distinct stay encrypted rather than
  sensitive.
- The contract restates rules the runtime already enforces. Both must move
  together; the contract is a preflight, not the authority.
