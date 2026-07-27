# Testing

The normal test command stays deterministic and does not contact PostgreSQL:

```sh
pnpm test
```

## Live PostgreSQL route tests

The task-route integration suite imports the real route handlers, validates a
signed test session, uses the request-controlled clock, and runs the production
repositories against PostgreSQL. It is opt-in:

```sh
NUNC_RUN_DB_INTEGRATION=1 \
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/nunc_test \
pnpm --filter @nunc/app test
```

The target must already have the complete checked-in migration chain. The
harness refuses to start unless:

- `NODE_ENV` is `test`;
- `NUNC_RUN_DB_INTEGRATION` is exactly `1`;
- the process is not running on Vercel;
- the URL uses PostgreSQL; and
- the database name is explicitly test-scoped and does not contain a
  production or staging marker.

It truncates only the known Nunc tables in that validated test database and
removes the synthetic `neon_auth.user` fixture rows between cases.

GitHub Actions supplies a disposable PostgreSQL 17 service, prepares the
minimal managed-auth schema, applies every migration, and then enables this
suite. This CI run is the authoritative execution proof when a developer does
not have local PostgreSQL.

The live suite covers owner-scoped create/range/update-and-move/completion/
reorder/delete behavior, foreign-owner non-disclosure, representative
400/401/403/404/429/503 responses, and concurrent idempotent rollover. The 429
case seeds an already-consumed test window instead of generating a request
burst; the 503 case removes the test-only HMAC configuration so the route must
fail closed without destabilizing PostgreSQL.

## Browser quality matrix

`pnpm test:e2e` starts the built planner and website on ports 3000 and 3001.
The Playwright suite runs both Chromium and WebKit at each reviewed viewport:

| Profile      | Viewport   | Input model              |
| ------------ | ---------- | ------------------------ |
| Mobile       | 375 × 812  | mobile layout and touch  |
| Tablet       | 768 × 1024 | mobile context and touch |
| Desktop      | 1280 × 800 | desktop                  |
| Wide desktop | 1440 × 900 | desktop                  |

The mock planner always opens at `2026-07-27`, uses UTC, and receives a fresh
browser context per test. The full matrix guards page-level overflow for both
apps. A mobile and desktop reference for each engine additionally cover
keyboard menus and drag activation, task editing and guarded deletion, mobile
navigation, arbitrary date-only scheduling, menu-based relative movement,
read-only disabled controls, reduced motion, 200% zoom-equivalent reflow,
pricing disclosures, and WCAG A/AA axe scans of the planner, editor, website,
and expanded FAQ. Read-only and forced HTTP-mutation-failure fixtures are
accepted only when the planner is already running in explicit mock mode; live
authentication, entitlement, and task state always remain authoritative.

## Visual baseline review

Approved viewport screenshots live in
`apps/app/e2e/__screenshots__/<browser>-<profile>/`. The visual gate covers the
planner, task editor, and website in Chromium and WebKit at the mobile and
desktop reference sizes. Browser engine and viewport are part of the baseline
path; operating system is deliberately excluded so CI exercises the same
reviewed contract. A one-percent pixel-difference budget absorbs
platform-specific font antialiasing without accepting structural movement.

To change a baseline intentionally:

1. Run the built applications and the focused quality test with
   `--update-snapshots`.
2. Inspect every changed expected image and the corresponding Playwright HTML
   report at full size. Confirm typography, truncation, focus, overlays,
   time-adaptive branding, safe areas, and page-level overflow.
3. Run the same focused test again without `--update-snapshots`.
4. Commit expected images and explain the visual change in the pull request.

Playwright also retains a screenshot, video, and trace for each failure. CI
uploads `apps/app/playwright-report` and `apps/app/test-results` for 14 days so
unexpected differences can be compared without accepting them.
