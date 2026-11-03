# Dependency updates

[Renovate](https://docs.renovatebot.com/) uses the recommended preset and keeps a
Dependency Dashboard issue with pending updates, failures, and retry controls.
The repository configuration is in [`renovate.json`](../renovate.json), following
the UIER and Gredice setup with one consolidated update PR:

- npm dependencies and pnpm catalog entries are pinned to exact versions;
  engine and peer-dependency ranges stay intact.
- Updates wait at least one day, matching the pnpm minimum-release-age policy.
- Compatible package, pin, digest, and GitHub Actions updates share one PR.
  The combined batch needs a maintainer merge after required CI checks; it
  never auto-merges. Actions remain pinned to commit digests.
- Major updates and pre-1.0 minor updates stay on the dashboard until explicitly
  approved, then use grouped review PRs under the same one-open-PR limit.
- Node.js and `@types/node` stay on 22.x until an intentional runtime upgrade.
- The MCP transport SDK and handler stay on the accepted 1.29.x and 1.1.x lines
  from [ADR 0012](./adr/0012-mcp-first-application-access.md); later transport
  versions require their separate protocol conformance review.
- Zod stays on 4.4.x until a separate validation-contract migration. Starting in
  [4.5](https://zod.dev/blog/zod-4-5), string bounds count Unicode code points;
  the source-identity contract currently requires UTF-16 code-unit bounds.
- Base UI stays below 1.9.0 until the context-menu keyboard stories pass, and
  Happy DOM stays below 20.12.0 until the unlink Undo focus contract passes with
  its newer animation behavior. The consolidated batch uses 1.8.0 and 20.11.15.
- BlockNote stays on 0.54.0 until the notes editor's Create link story passes
  with later versions; both 0.54.1 and 0.54.2 hang that interaction.
- Renovate targets `main`, opens at most one PR per hour, and keeps at most one
  update PR open at a time.

The hosted Renovate GitHub App must be installed with access to
`uredan-app/uredan` before updates and the bot-managed dashboard appear. Keep
the required `Validate monorepo` check enforced on `main` before merging updates.
Metadata-only PR edits wait for successful CI proof for the same head, merge
base, and tree. They retain the stable required-check name without repeating the
expensive validation lanes or accepting a skipped run as success.
Validate configuration changes with Renovate's standalone validator:

```sh
npx --yes --package renovate -- renovate-config-validator --strict
```
