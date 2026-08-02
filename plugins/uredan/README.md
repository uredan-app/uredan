# Uredan plugin

This shared source package prepares Uredan for Codex and Claude distribution.
It bundles the existing remote MCP server with three host-native workflows:
capturing work, planning a day, and reviewing unfinished work.

The package does not enable production MCP. Until the protected rollout in
[`docs/mcp.md`](../../docs/mcp.md) passes and `UREDAN_MCP_ENABLED=true` is
released with complete OAuth configuration, installation cannot establish a
working production connection.

## Local validation

From the repository root:

```sh
pnpm plugins:check
claude plugin validate plugins/uredan --strict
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
