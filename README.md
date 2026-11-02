<p align="center">
  <a href="https://uredan.com">
    <img src="packages/brand/assets/optimized/uredan-mark-day.svg" alt="" width="96" height="96" />
  </a>
</p>

<h1 align="center">Uredan</h1>

<p align="center">
  A calm daily planner for deciding what belongs today<br />
  and keeping everything else close.
</p>

<p align="center">
  <a href="https://uredan.com">Website</a> ·
  <a href="https://app.uredan.com">Open the app</a> ·
  <a href="./CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <img src="packages/brand/assets/optimized/uredan-mark-dawn.svg" alt="Dawn" width="28" height="28" />
  &nbsp;
  <img src="packages/brand/assets/optimized/uredan-mark-day.svg" alt="Day" width="28" height="28" />
  &nbsp;
  <img src="packages/brand/assets/optimized/uredan-mark-sunset.svg" alt="Sunset" width="28" height="28" />
  &nbsp;
  <img src="packages/brand/assets/optimized/uredan-mark-night.svg" alt="Night" width="28" height="28" />
  <br />
  <sub>The Uredan mark follows the time of day.</sub>
</p>

## What it does

- **Plan your days.** See several days side by side on desktop, or one day at a
  time on your phone.
- **Braindump.** Capture anything that doesn't have a day yet, then schedule it
  when you're ready.
- **Automatic rollover.** Unfinished tasks move forward so nothing gets lost.
- **Guided planning.** An optional daily ritual that helps you fit the day to
  your capacity.
- **Your calendar and work, alongside.** See Google Calendar events next to your
  tasks and turn GitHub issues and pull requests into tasks. Uredan only reads
  from these tools; it never changes them.
- **Make it yours.** Light, dark, or device-following appearance, with a few
  quiet color themes.

Sign in with Google. Uredan is free while in alpha.

## Run it locally

You need Node.js 22 and pnpm 10 (via Corepack).

```sh
pnpm install
cp .env.example .env.local
pnpm dev
```

This starts three things, with sign-in and payments mocked so no accounts or
credentials are needed:

| What          | Where                   |
| ------------- | ----------------------- |
| Planner app   | <http://localhost:3000> |
| Website       | <http://localhost:3001> |
| Design system | <http://localhost:6006> |

## Project layout

| Folder           | What lives there                                 |
| ---------------- | ------------------------------------------------ |
| `apps/app`       | The planner                                      |
| `apps/web`       | The public website                               |
| `apps/storybook` | Component workshop                               |
| `packages/`      | Shared UI, brand, data, auth, billing, and logic |

## Learn more

- [Contributing](./CONTRIBUTING.md) — workflow, checks, and pull requests
- [Design guidelines](./docs/design) — brand and interface rules
- [Architecture decisions](./docs/adr)
- [Integrations](./docs/integrations.md) and [MCP access](./docs/mcp.md)
- [Deployment](./docs/deployment.md) and [recovery](./docs/recovery.md)
- [Testing](./docs/testing.md)
- [Dependency updates](./docs/dependency-updates.md)
- [Security policy](./SECURITY.md)
