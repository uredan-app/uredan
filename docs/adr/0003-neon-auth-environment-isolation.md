# ADR 0003: Neon Auth environment isolation

- Status: Accepted
- Date: 2026-07-27
- Partially superseded by:
  [ADR 0058](./0058-production-only-vercel-deployments.md)

## Context

Uredan requires Google sign-in and Neon Postgres. Neon Auth is managed and
branch-aware but remains beta, so provider coupling and environment leakage
must be contained.

## Decision

Use Neon Managed Auth with Google as the only provider and wrap it behind
`@uredan/auth`.

Use two Neon projects:

- production, connected only to Vercel Production with Uredan-owned Google OAuth
  credentials;
- development, connected to Vercel Development and Preview with synthetic data
  and branch-per-preview.

Never clone production data or identities into previews. Derive the owner from
the server session and require explicit owner predicates in every product
query. Database row-level security can be added later if Uredan moves product
queries to Neon’s user-token Data API; the MVP server connection does not
pretend to carry an end-user database identity.

## Consequences

- Preview testing cannot expose production customer data.
- The auth adapter limits the blast radius of a beta SDK change.
- Environment configuration and OAuth setup must be maintained separately.
- Cross-environment user identities are intentionally unrelated.
