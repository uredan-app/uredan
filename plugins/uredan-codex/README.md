# Uredan plugin

This shared source package prepares Uredan for portable Agent Plugins 1.0,
ChatGPT, Codex, Claude, and Cursor distribution. It bundles the existing remote MCP server with
four shared workflows: capturing work, planning a day, reviewing unfinished
work, and registering an external client while it works on an existing task.

The portable core lives at `plugin.json`, `skills/`, and `mcp.json`. Codex uses
the generated `plugins/uredan-codex` local-marketplace adapter, which copies the
required native manifest, registered-app mapping, shared skills, assets, and
public OAuth template but deliberately excludes portable MCP declarations.
Codex Agent Plugin MCP files cannot carry the predefined client binding and
would override its authenticated native entry. Claude's repository marketplace
entry defines its metadata and points to `.claude-mcp.json` without duplicating
a plugin-level manifest. These adapters must remain metadata- and
version-aligned with the portable core.

The `work-on-task` workflow uses an explicit active-host identity from host
execution context when available: ChatGPT, Codex, Claude, or Cursor. Missing,
unsupported, ambiguous, or user-authored identity becomes **External client**.
That visible label is display metadata only; the Uredan server continues to bind
session mutations to the verified OAuth client ID. A backlink is absent unless
the host explicitly exposes a stable safe reference.

Uredan's **Copy for assistant** action supplies the bounded task instruction,
exact task ID, and user-visible Markdown without choosing a host. Pasting that
prompt into a client does not establish identity or start work. The active host
still supplies its own execution context, and only a server-confirmed session
registration proves that work began.

The package registers the production MCP resource at
`https://app.uredan.com/mcp`. The endpoint is OAuth-protected: installing the
plugin adds its skills and server declaration, while each client must complete
the browser authorization flow before Uredan tools become available. Never
paste an access token or other credential into the client configuration.

Runtime availability still follows the protected feature gate and rollback
contract in [`docs/mcp.md`](../../docs/mcp.md). Plugin installation does not by
itself prove that authorization completed or that the tools were loaded into
the current conversation.

In the Codex app, `.app.json` associates the plugin with Uredan's registered
OpenAI app. Together with the local marketplace's `authentication: ON_INSTALL`
policy, that lets Codex own the connection prompt and browser authorization
handoff instead of asking the model or user to move credentials through chat.
The app ID is a public routing identifier, not a secret. Cancellation, failure,
revocation, and a stale conversation still leave Uredan unauthenticated until
Codex confirms the connection and exposes its tools.

## Local validation

From the repository root:

```sh
pnpm plugins:build-codex-adapter
pnpm plugins:check
npx -y plugins discover ./plugins/uredan --remote
claude plugin validate .claude-plugin/marketplace.json --strict
```

When PyYAML is available in the Python environment, also run the Codex and
skill-authoring validators documented in
[`docs/plugin-marketplaces.md`](../../docs/plugin-marketplaces.md).

## Local installation

From the repository root:

```sh
codex plugin marketplace add "$PWD"
codex plugin add uredan@personal
# Codex app: complete the host-owned Uredan connection prompt.
# Codex CLI fallback: merge the template below into ~/.codex/config.toml.
codex mcp login uredan

claude plugin marketplace add "$PWD" --scope user
claude plugin install uredan@uredan --scope user
claude mcp get plugin:uredan:uredan

cursor-agent --plugin-dir "$PWD/plugins/uredan" --mode ask
```

The Codex app uses the registered-app mapping; the native template remains the
CLI fallback while the separately recorded native bearer-startup defect is
open. The template contains only public configuration: the canonical MCP URL,
the public WorkOS client ID, callback port `63600`, and the standard `openid`
plus `offline_access` OAuth scopes. Uredan permissions remain signed-token and
resource-server concerns. Do not point Codex at the
portable `plugins/uredan` source or add its `mcp.json` or Claude's
`.claude-mcp.json` as a Codex MCP declaration. A URL-only plugin declaration
would override the native entry that owns the predefined client binding and
leave authenticated tool calls disconnected from the saved grant. No client
secret or bearer token belongs in the app mapping, template, or
`~/.codex/config.toml`.

For Claude Code, open `/mcp` and authenticate `plugin:uredan:uredan` in the
browser. Complete the host's browser-based OAuth flow, then restart the host and
open a fresh conversation after installing or updating. If the Uredan skills
load but its MCP tools do not, confirm that the plugin is enabled and that
`claude mcp get plugin:uredan:uredan` reports the expected production URL. A
`Needs authentication` status means the package loaded correctly but the OAuth
connection is still incomplete.

To refresh, disable, or remove a user-scoped Claude development install:

```sh
claude plugin marketplace update uredan
claude plugin update uredan@uredan --scope user
claude plugin disable uredan@uredan --scope user
claude plugin enable uredan@uredan --scope user
claude plugin uninstall uredan@uredan --scope user
claude plugin marketplace remove uredan --scope user
```

Use project scope only when the repository deliberately owns a shared team
installation. Never paste an OAuth token into `.claude-mcp.json`, project
settings, or these commands.

Cursor loads this portable Agent Plugin without a Cursor-specific adapter. For
local Cursor Desktop development, place or symlink `plugins/uredan` at
`~/.cursor/plugins/local/uredan`, then restart Cursor or run **Developer: Reload
Window**. This is a user-local development path; do not commit
`.cursor/mcp.json` to each project. Cursor Agent can instead load the same source
for one run with `--plugin-dir` as shown above.

If only the remote server is needed, use the secret-free
[Add Uredan MCP to Cursor](https://cursor.com/install-mcp?name=uredan&config=eyJ0eXBlIjoiaHR0cCIsInVybCI6Imh0dHBzOi8vYXBwLnVyZWRhbi5jb20vbWNwIn0%3D)
fallback. It installs `https://app.uredan.com/mcp` as an HTTP server but does not
install the four packaged skills. Review the decoded server name, type, and URL
before accepting the install. After the scoped OAuth rollout gate in
[`docs/mcp.md`](../../docs/mcp.md) is cleared, Cursor Agent can authenticate and
inspect it with:

```sh
cursor-agent mcp login uredan
cursor-agent mcp list
cursor-agent mcp list-tools uredan
```

Disable the server with `cursor-agent mcp disable uredan` or its **Customize**
toggle. Uninstalling the plugin or removing the local development link stops
loading its skills and server declaration, but revoking an existing Uredan
grant remains a separate action in Uredan Settings.

Public publication and update procedures live in
[`docs/plugin-marketplaces.md`](../../docs/plugin-marketplaces.md).
