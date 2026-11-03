<picture>
  <source media="(prefers-color-scheme: dark)" srcset="plugins/uredan/assets/uredan-banner-claude-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="plugins/uredan/assets/uredan-banner-claude-light.svg" />
  <img src="plugins/uredan/assets/uredan-banner-claude-light.svg" alt="Uredan for Claude" width="800" />
</picture>

# Uredan for Claude

This is the public, generated source for the Uredan Claude plugin, version
`{{VERSION}}`. It bundles four reviewable planner workflows and the remote,
OAuth-protected Uredan MCP server at `https://app.uredan.com/mcp`.

This repository is a source and installation preview. Its presence does not
mean Anthropic has reviewed or published Uredan in the official marketplace.
For this version, authenticated tool use also remains behind Uredan's
least-privilege OAuth rollout gate. A package that reports
**Needs authentication** has loaded successfully, but has not proved an OAuth
grant or tool access.

## Install from the public catalog

Use user scope for a personal installation:

```sh
claude plugin marketplace add uredan-app/uredan-claude-plugin --scope user
claude plugin install uredan@uredan --scope user
claude mcp get plugin:uredan:uredan
```

When Uredan's OAuth gate is available, open `/mcp` in Claude Code and
authenticate `plugin:uredan:uredan` in the browser. Never paste an access token,
client secret, or other credential into Claude configuration or chat.

## Included workflows

- `capture-work`: capture exact requested work in Uredan.
- `plan-day`: review and plan a focused saved-local day.
- `review-work`: review unfinished, overdue, planned, and Braindump work.
- `work-on-task`: register a truthful Claude work session for an existing task.

Uredan remains the task authority. The authenticated owner remains accountable,
an external work session never completes a task automatically, and permanent
deletion always requires target-specific confirmation.

## Update, disable, and remove

```sh
claude plugin marketplace update uredan
claude plugin update uredan@uredan --scope user
claude plugin disable uredan@uredan --scope user
claude plugin enable uredan@uredan --scope user
claude plugin uninstall uredan@uredan --scope user
claude plugin marketplace remove uredan --scope user
```

Disabling or uninstalling the plugin stops loading its local package. Removing
the marketplace removes the catalog. Revoke an existing OAuth connection
separately in Uredan Settings. None of these actions deletes Uredan tasks.

## Source integrity

This repository is generated from Uredan's canonical private source. Do not
edit generated files directly. [`PROVENANCE.json`](./PROVENANCE.json) records
the exact canonical source commit and SHA-256 digest of every distributed file.
Every release is validated from a clean clone and tagged with the matching
plugin version. The distributed source is licensed under the
[MIT License](./LICENSE).

## Support and policies

- [Uredan AI access](https://uredan.com/ai)
- [Support](https://uredan.com/support)
- [Privacy](https://uredan.com/privacy)
- [Terms](https://uredan.com/terms)
