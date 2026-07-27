# Deployment guide

## Hosting requirement

Nunc is intended to become a commercial SaaS, but the current deployment is a
non-commercial development environment with billing disabled. A personal
Vercel Hobby scope may be used only during this phase. Transfer both projects
to a Vercel Pro or Enterprise scope before accepting payments, inviting a
public paid cohort, or otherwise launching commercially.

- Vercel Hobby plan: <https://vercel.com/docs/plans/hobby>
- Vercel fair-use guidance: <https://vercel.com/docs/limits/fair-use-guidelines>

## Vercel projects

Create two Next.js projects from the same repository.

| Project    | Root directory | Runtime |
| ---------- | -------------- | ------- |
| `nunc-app` | `apps/app`     | Node 22 |
| `nunc-web` | `apps/web`     | Node 22 |

Keep source files outside each root directory available because both
applications consume workspace packages. Enable Corepack so the
`packageManager` pin in the root `package.json` controls installs.

Both project-level `vercel.json` files disable automatic Git deployment from
`main`. Feature branches remain eligible for Preview deployments. Production
must use the staged, migration-first flow below; do not remove this guard when
connecting the repository.

The app and website use:

```text
NEXT_PUBLIC_APP_URL=https://nunc-app.vercel.app
NEXT_PUBLIC_WEB_URL=https://nunc-web.vercel.app
```

Replace those values when custom domains are attached.

## Neon isolation

Connect two Vercel-managed Neon resources to `nunc-app`:

- a production resource scoped only to Vercel Production;
- a development resource scoped only to Preview and Development.

Enable Neon Auth on both. On the development resource, enable a database branch
and branchable Auth endpoint for every Preview deployment. Never clone
production data or identities into that resource.

Use Neon's shared Google credentials only for isolated development while the
product is being prepared. Before production, configure a Nunc-owned Google
OAuth client on the production Neon project and verify its exact callback and
trusted domains.

## Environment map

`nunc-app`:

| Variable                         | Production               | Preview/Development                   |
| -------------------------------- | ------------------------ | ------------------------------------- |
| Neon connection variables        | production resource      | development resource or its branch    |
| `NEON_AUTH_BASE_URL`             | production Auth          | branchable development Auth           |
| `NEON_AUTH_COOKIE_SECRET`        | production-only secret   | separate nonproduction secret         |
| `RATE_LIMIT_SECRET`              | production-only secret   | separate nonproduction secret         |
| `CRON_SECRET`                    | production-only secret   | optional test secret                  |
| `NUNC_AUTH_MODE`                 | `live`                   | `live` for hosted previews            |
| `NUNC_BILLING_MODE`              | `disabled` until Stripe  | `disabled`                            |
| `NUNC_PREVIEW_DATABASE_ISOLATED` | omit                     | `true` only after branch verification |
| Stripe variables                 | omit until billing setup | never use live values                 |
| both `NEXT_PUBLIC_*_URL`s        | public canonical URLs    | public canonical URLs                 |

`nunc-web` receives only both public URLs.

## Migrations

The app build script applies checked-in migrations only when
`VERCEL_ENV=preview`. It first requires
`NUNC_PREVIEW_DATABASE_ISOLATED=true`, then verifies that Neon Auth owns
`neon_auth."user"`, migrates the disposable branch, and runs `next build`.
Leave that flag absent until a Preview deployment has been proven to receive
its own Neon database branch and branchable Auth endpoint. This makes an
accidental Preview fail before it can mutate the shared development database.

Production builds never run migrations. Production migration uses
`.github/workflows/migrate-production.yml`, which:

1. runs only from `main`;
2. requires the exact typed confirmation;
3. requires repository variable `PRODUCTION_MIGRATIONS_ENABLED=true`;
4. targets the `production-database` GitHub Environment;
5. reads only its `PRODUCTION_DATABASE_URL_UNPOOLED` environment secret;
6. verifies the managed Neon Auth table before applying Drizzle migrations.

The workflow is intentionally inactive until both the environment secret and
repository variable exist. Configure required reviewers on the
`production-database` environment before enabling the repository variable. If
the repository plan cannot protect a private environment and `main`, keep the
variable absent and upgrade the GitHub plan or make the repository public.

Automatic Git deployment from `main` is disabled in both Vercel project
configuration files. After merge and after the approved migration, create
Production builds with `vercel deploy --prod --skip-domain`, verify the staged
deployment URLs and logs, then assign traffic with `vercel promote`. Do not
enable automatic production deployment: a merge could otherwise release
schema-dependent code before its migration.

## Promotion checklist

1. Review all migration SQL and its forward-fix notes.
2. Open a pull request from the feature branch.
3. Wait for GitHub CI and both Vercel Previews.
4. Verify desktop, mobile, authentication, task persistence, rate limits, and
   disabled-billing behavior against the isolated Preview branch.
5. Merge the reviewed commit into protected `main`; automatic Vercel deployment
   for `main` remains disabled.
6. Run and approve the production migration workflow.
7. Build both apps from that exact merge commit with
   `vercel deploy --prod --skip-domain`.
8. Verify both staged Production deployments, then promote them.
9. Inspect deployment status, runtime errors, and the health of auth/database
   calls without logging customer content or credentials.

Stripe is a separate rollout. Add production-only Managed Payments keys,
prices, and webhook configuration, verify signed webhook entitlement changes,
then switch `NUNC_BILLING_MODE` from `disabled` to `live`.
