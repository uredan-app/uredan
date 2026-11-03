<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/uredan-banner-cursor-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/uredan-banner-cursor-light.svg" />
  <img src="assets/uredan-banner-cursor-light.svg" alt="Uredan for Cursor" width="800" />
</picture>

# Uredan for Cursor

This is the public, generated source for the portable Uredan Agent Plugin,
version `{{VERSION}}`. It provides four reviewable planner workflows and the
remote, OAuth-protected Uredan MCP server at `https://app.uredan.com/mcp`.

This repository is a source and local-load preview. Its presence does not mean
Cursor has reviewed or published Uredan in the Marketplace. The distributed
source is licensed under the [MIT License](./LICENSE). Authenticated tool use
remains behind Uredan's least-privilege OAuth rollout gate.

## Load the complete plugin locally

From a clean clone of this repository, Cursor Agent can load the portable
package for one run:

```sh
cursor-agent --plugin-dir "$PWD" --mode ask
```

For Cursor Desktop development, place or symlink the clone at
`~/.cursor/plugins/local/uredan`, then restart Cursor or run
**Developer: Reload Window**. Use user scope for a personal installation if a
reviewed Marketplace listing becomes available. Do not commit `.cursor/mcp.json`
to each project for this account-level planner connection.

Installing or loading the package does not create an OAuth grant. A remote
server that reports approval-required or authentication-required has been
discovered, but has not proved authorization or tool access. Never paste an
access token, client secret, owner ID, or other credential into Cursor
configuration, a repository, or chat.

## Included workflows

- `capture-work`: capture exact requested work in Uredan.
- `plan-day`: review and plan a focused saved-local day.
- `review-work`: review unfinished, overdue, planned, and Braindump work.
- `work-on-task`: register a truthful Cursor work session for an existing task.

Uredan remains the task authority. The authenticated owner remains accountable,
an external work session never completes a task automatically, and permanent
deletion always requires target-specific confirmation.

## MCP-only fallback

The secret-free
[Add Uredan MCP to Cursor](https://cursor.com/install-mcp?name=uredan&config=eyJ0eXBlIjoiaHR0cCIsInVybCI6Imh0dHBzOi8vYXBwLnVyZWRhbi5jb20vbWNwIn0%3D)
link installs only the remote server. It does not install the four workflows in
this plugin. Review the displayed server name, HTTP type, and exact URL before
accepting it.

## Disable and remove

Disable the Uredan server or its skills from Cursor's **Customize** surface.
Remove a local development clone or link to stop loading the package. Revoke an
existing OAuth connection separately in Uredan Settings. Plugin removal,
server disablement, project or team configuration removal, grant revocation,
and Uredan runtime feature-off are separate controls; none deletes tasks.

## Source integrity

This repository is generated from Uredan's canonical private source. Do not
edit generated files directly. [`PROVENANCE.json`](./PROVENANCE.json) records
the exact canonical source commit and SHA-256 digest of every distributed file.
Every release is validated from a clean clone and tagged with the matching
plugin version.

## Support and policies

- [Uredan AI access](https://uredan.com/ai)
- [Support](https://uredan.com/support)
- [Privacy](https://uredan.com/privacy)
- [Terms](https://uredan.com/terms)
