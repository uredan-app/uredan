# Dependency updates

[Renovate](https://docs.renovatebot.com/) uses the recommended preset and keeps a
Dependency Dashboard issue with pending updates, failures, and retry controls.
The repository configuration is in [`renovate.json`](../renovate.json), following
the UIER and Gredice setup with UIER's narrower auto-merge policy:

- npm dependencies and pnpm catalog entries are pinned to exact versions;
  engine and peer-dependency ranges stay intact.
- Updates wait at least one day, matching the pnpm minimum-release-age policy.
- Only non-major development updates to `@types/*`, `@playwright/test`, and
  `@axe-core/playwright` may auto-merge after three days and required CI checks.
- Application dependencies, major updates, and all GitHub Actions changes need
  a maintainer merge. Actions remain pinned to commit digests.
- Node.js and `@types/node` stay on 22.x until an intentional runtime upgrade.
- Renovate targets `main` and opens at most six PRs per hour.

The hosted Renovate GitHub App must be installed with access to
`uredan-app/uredan` before updates and the bot-managed dashboard appear. Keep
the required `Validate monorepo` check enforced on `main` for platform auto-merge.
Metadata-only PR edits wait for successful CI proof for the same head, merge
base, and tree. They retain the stable required-check name without repeating the
expensive validation lanes or accepting a skipped run as success.
Validate configuration changes with Renovate's standalone validator:

```sh
npx --yes --package renovate -- renovate-config-validator --strict
```
