# Uredan plugin

This shared source package prepares Uredan for portable Agent Plugins 1.0,
Codex, and Claude distribution. It bundles the existing remote MCP server with
four shared workflows: capturing work, planning a day, reviewing unfinished
work, and registering an external client while it works on an existing task.

The portable core lives at `plugin.json`, `skills/`, and `mcp.json`. Codex keeps
its required native manifest under `.codex-plugin/`. Claude's repository
marketplace entry defines its metadata and component paths without duplicating
a plugin-level manifest. Both native hosts use `.mcp.json` as their
compatibility MCP declaration. These adapters must remain metadata- and
version-aligned with the portable core.

The package does not enable production MCP. Until the protected rollout in
[`docs/mcp.md`](../../docs/mcp.md) passes and `UREDAN_MCP_ENABLED=true` is
released with complete OAuth configuration, installation cannot establish a
working production connection.

## Local validation

From the repository root:

```sh
pnpm plugins:check
npx -y plugins discover ./plugins/uredan --remote
claude plugin validate .claude-plugin/marketplace.json --strict
```

When PyYAML is available in the Python environment, also run the Codex and
skill-authoring validators documented in
[`docs/plugin-marketplaces.md`](../../docs/plugin-marketplaces.md).

## Local installation

Install only against an isolated non-production MCP environment until the
production release gate passes. From the repository root:

```sh
codex plugin marketplace add "$PWD"
codex plugin add uredan@personal

claude plugin marketplace add . --scope project
claude plugin install uredan@uredan --scope project
```

Restart the host and open a fresh conversation after installing or updating.
Public publication and update procedures live in
[`docs/plugin-marketplaces.md`](../../docs/plugin-marketplaces.md).
