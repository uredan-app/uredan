# Plugin marketplace release guide

Status: repository package prepared; public release blocked by the MCP rollout
gate and reviewer-account readiness.

Uredan uses one shared source package at [`plugins/uredan`](../plugins/uredan).
Its root `plugin.json`, `skills/`, and `mcp.json` implement the portable Agent
Plugins 1.0 contract. Native Codex and Claude manifests remain as marketplace
adapters around that portable core. Every supported host connects to the same
`https://app.uredan.com/mcp` protected resource and loads the same bounded
skills. The package adds no browser route, planner control, token flow, or
background mutation.

## Release contract

Treat the following as one versioned release unit:

- `plugins/uredan/plugin.json` and `plugins/uredan/mcp.json`;
- `plugins/uredan/.codex-plugin/plugin.json`;
- `plugins/uredan/.claude-plugin/plugin.json`;
- `plugins/uredan/.mcp.json`;
- `plugins/uredan/skills/**` and their `agents/openai.yaml` metadata;
- `plugins/uredan/evals/openai-submission.json`;
- `.agents/plugins/marketplace.json` and
  `.claude-plugin/marketplace.json`.

Keep the portable, Codex, and Claude manifest versions identical and use strict
semantic versions. Patch versions fix copy or compatible workflow behavior,
minor versions add backward-compatible workflows, metadata, or distribution
support, and major versions mark an intentional breaking package contract. MCP
v1 tools remain stable under ADR 0012; publish changed tool schemas as
versioned application capabilities rather than treating a plugin version bump
as permission to break them.

Run before every local or public release:

```sh
pnpm plugins:check
npx -y plugins discover ./plugins/uredan --remote
python3 /path/to/plugin-creator/scripts/validate_plugin.py plugins/uredan
python3 /path/to/skill-creator/scripts/quick_validate.py plugins/uredan/skills/capture-work
python3 /path/to/skill-creator/scripts/quick_validate.py plugins/uredan/skills/plan-day
python3 /path/to/skill-creator/scripts/quick_validate.py plugins/uredan/skills/review-work
claude plugin validate plugins/uredan --strict
claude plugin validate .claude-plugin/marketplace.json --strict
pnpm mcp:check
```

The two Python validators require PyYAML. Install that dependency in an
isolated tooling environment; do not add it to Uredan's runtime dependencies.

## Portable Agent Plugins package

Agent Plugins 1.0 standardizes the reusable package, not distribution,
marketplace review, permissions, update policy, or OAuth UX. The portable
files are deliberately additive:

- `plugin.json` is the closed, schema-versioned portable manifest;
- `skills/` is the fixed Agent Skills discovery location;
- `mcp.json` uses the portable `streamable-http` transport name;
- `.codex-plugin/plugin.json`, `.claude-plugin/plugin.json`, and `.mcp.json`
  retain the native fields and transport spelling required by those hosts.

Do not put Codex interface metadata or Claude-specific fields into the portable
manifest. Do not collapse `mcp.json` and `.mcp.json`: their schemas intentionally
use different transport identifiers. `pnpm plugins:check` keeps the identity,
version, metadata, endpoint, and skills aligned, while `npx plugins discover`
exercises cross-client discovery. A conforming package still needs the
vendor-specific publication and update steps below.

## Public-release blockers

Do not submit either marketplace listing until all of these are true:

1. The complete WorkOS configuration, grant persistence, endpoint discovery,
   audit, rate-limit, and OAuth failure-path tests in [`mcp.md`](./mcp.md) pass
   in isolated non-production and production environments.
2. MCP Inspector, Codex, Claude, and one generic client complete authenticated
   non-production smokes, followed by protected production smokes.
3. `https://app.uredan.com/mcp` is publicly reachable over HTTPS and production
   no longer has `UREDAN_MCP_ENABLED=false`.
4. Uredan has a public support URL suitable for marketplace review. The current
   account-only support option is not a substitute for the public listing field.
5. OpenAI reviewers have a synthetic account and authentication path that works
   without MFA, SMS, email confirmation, private networking, or production data.
   The current Google-only sign-in needs an explicitly reviewed solution before
   credentials are supplied.
6. The five positive and three negative cases in
   `plugins/uredan/evals/openai-submission.json` pass from fresh host profiles.

A valid package, approved listing, successful unauthenticated health response,
or green MCP parity check is not production enablement evidence.

## Publish to Codex and ChatGPT

OpenAI publishes plugins to one universal directory shared by ChatGPT and
Codex. The repo marketplace is for authoring, local testing, and team
distribution; it does not publish the plugin publicly.

1. Give the submitting OpenAI Platform role **Apps Management: Write** and
   complete developer or business verification for Uredan.
2. Open the [plugin submission portal](https://platform.openai.com/plugins),
   create a **With MCP** draft, and choose a universal server URL.
3. Enter `https://app.uredan.com/mcp`, complete the generated domain challenge,
   configure OAuth review access, and scan tools. Verify names, schemas, output
   schemas, and `readOnlyHint`, `openWorldHint`, and `destructiveHint` against
   the capability manifests.
4. Upload the final `plugins/uredan/skills` bundle, copy the three starter
   prompts from the Codex manifest, and enter the checked-in five positive and
   three negative cases with their synthetic fixture.
5. Use the checked-in listing copy, icon, website, privacy, and terms metadata;
   provide the reviewed public support URL and accurate country availability.
6. Submit for review. Approval does not publish automatically: inspect the
   approved snapshot and explicitly select **Publish** when the production
   release gates are still green.

See the current official
[submission guide](https://developers.openai.com/plugins/deploy/submission)
before each release because fields and policy requirements can change.

### Update the OpenAI listing

1. Make the server change backward-compatible first and deploy it behind the
   normal protected release path.
2. Bump all three checked-in plugin manifests and update both MCP declarations,
   skills, prompts, eval cases, listing metadata, and release notes together.
3. Re-run local validation, authenticated host smokes, and the complete
   submission fixture.
4. In the portal, rescan the MCP server and re-upload or re-import the final
   skills. Published tool metadata and skills are reviewed snapshots; they do
   not update just because the endpoint or repository changed.
5. Submit the new version for review, then explicitly publish the approved
   version. Keep the previously published version available until the new one
   is approved and verified.

For a configured Git repo marketplace used during development, run
`codex plugin marketplace upgrade`, then refresh a stale cached copy with
`codex plugin remove uredan@personal` followed by
`codex plugin add uredan@personal`. Restart the host and start a new
conversation.

## Publish to Claude

The checked-in `.claude-plugin/marketplace.json` supports direct repository and
team testing. Public third-party discovery is handled through Anthropic's
`claude-community` marketplace rather than by this repository alone.

1. Validate and install the repository marketplace from a clean clone. Exercise
   OAuth and all eval cases in a fresh Claude profile.
2. Follow Anthropic's current [plugin marketplace guide](https://code.claude.com/docs/en/plugin-marketplaces)
   to propose Uredan for `claude-community`. Point the catalog entry at the
   canonical repository and exact plugin source directory.
3. Review the public description, category, source path, commit selector, and
   version with the maintainers. The community catalog pins approved sources to
   commits; its synchronization automation, not this local marketplace file,
   controls when a new source snapshot becomes public.
4. Verify the installed public package from a fresh profile after the catalog
   update lands.

### Update the Claude listing

1. Bump the portable, Codex, and Claude plugin manifests for every released
   package change and commit the final validated source. Claude will not treat
   changed files with the same explicit native manifest version as a new
   release.
2. Update the `claude-community` source selector through its documented update
   workflow. Approved sources are commit-pinned and the catalog's scheduled
   sync may open or merge the selector update; verify the exact public commit
   instead of assuming `main` is live.
3. From a configured development marketplace, run
   `claude plugin marketplace update uredan` and
   `claude plugin update uredan@uredan --scope project`, restart Claude, and
   run the smoke fixture in a fresh conversation.

If a released version must be withdrawn, disable the Uredan MCP flag for the
runtime rollback and separately use each vendor's delisting or rollback path.
Neither action deletes user tasks or replaces connection revocation in Uredan
Settings.
