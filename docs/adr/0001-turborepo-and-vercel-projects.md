# ADR 0001: Turborepo and separate Vercel projects

- Status: Accepted
- Date: 2026-07-27

## Context

Uredan needs a public website, an authenticated planner, shared packages, and an
isolated component workshop. The public surface must not receive product
credentials.

## Decision

Use pnpm workspaces and Turborepo with `apps/app`, `apps/web`, and
`apps/storybook`, plus shared `brand`, `ui`, `db`, `auth`, and `billing`
packages. Shared tool configuration remains at the repository root.

Deploy `apps/app` and `apps/web` as separate Vercel projects through Vercel Git
integration. Only the app project receives database, auth, billing, and cron
secrets.

The statement that GitHub Actions does not deploy production is superseded by
[ADR 0009](./0009-automatic-production-releases.md). Vercel Git integration
continues to create previews, while the exact-SHA production release is owned
by the serialized GitHub Actions workflow.

## Consequences

- Package boundaries and Turbo tasks are enforceable in CI.
- Public previews cannot accidentally access product data through inherited
  environment variables.
- Both deployed apps can preview and roll back independently.
- Shared changes must validate all affected consumers.
