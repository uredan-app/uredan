<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/uredan-banner-claude-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/uredan-banner-claude-light.svg" />
  <img src="assets/uredan-banner-claude-light.svg" alt="Uredan for Claude" width="800" />
</picture>

# Uredan Claude plugin

Version `{{VERSION}}` connects Claude to the remote, OAuth-protected Uredan MCP
resource at `https://app.uredan.com/mcp` and provides four shared workflows:
capture work, plan a day, review unfinished work, and work on an existing task.

Installing the package does not create an OAuth grant or prove tool access. For
this version, authenticated use remains behind Uredan's least-privilege OAuth
rollout gate. Never paste a token, client secret, owner ID, or private
configuration into this package or a chat.

The authenticated Uredan owner remains accountable. External work sessions do
not complete tasks, task writes remain server-authoritative, and permanent
deletion requires immediate target-specific confirmation.

See the [repository README](../../README.md) for installation, update, removal,
source-integrity, support, privacy, and terms information.
