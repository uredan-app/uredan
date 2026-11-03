# Plugin marketplace release guide

Status: repository package prepared; public release blocked by the MCP rollout
gate and reviewer-account readiness.

Uredan uses one shared source package at [`plugins/uredan`](../plugins/uredan).
Its root `plugin.json`, `skills/`, and `mcp.json` implement the portable Agent
Plugins 1.0 contract. The required Codex manifest, Claude marketplace entry,
and portable host metadata remain thin distribution adapters around that core.
ChatGPT, Codex, Claude, and Cursor all connect to the same
`https://app.uredan.com/mcp` protected resource and load the same bounded
skills. The package adds no browser route, planner control, token flow, or
background mutation.

## Canonical ownership and cleanup

The public Claude and Cursor repositories are generated release artifacts, not
editing authorities. Keep `plugins/uredan`, `.claude-plugin`, the public
distribution builder and templates, conformance fixtures, and plugin checks in
this monorepo while that release model remains in force. Removing them would
break version alignment, host-adapter generation, safety scanning, provenance,
and CI verification.

Safe routine cleanup is limited to generated staging directories, isolated host
profiles, merged local branches, and retired worktrees. Moving the editing
authority to a public repository is a separate architecture migration: it must
choose one canonical public package, move validation and release automation,
preserve private application boundaries, and update every host adapter before
the private sources can be removed.

## Release contract

Treat the following as one versioned release unit:

- `plugins/uredan/plugin.json` and `plugins/uredan/mcp.json`;
- `plugins/uredan/.codex-plugin/plugin.json` and the generated, checked-in
  `plugins/uredan-codex` local-marketplace adapter;
- `plugins/uredan/.app.json`, which binds the Codex adapter to the registered
  Uredan OpenAI app without carrying a credential;
- `plugins/uredan/codex-mcp.toml.example` and
  `plugins/uredan/.claude-mcp.json`;
- `plugins/uredan/skills/**` and their `agents/openai.yaml` metadata;
- `plugins/uredan/evals/openai-submission.json`;
- `.agents/plugins/marketplace.json` and
  `.claude-plugin/marketplace.json`.

The same unit includes the ChatGPT, Codex, Claude, Cursor, and neutral
work-session identity overlays in the checked-in eval fixture. A host name is
used only when explicit active-host context supplies it; otherwise the portable
workflow records **External client**. These display fields never replace the
verified OAuth client ID used for update ownership.

Keep the portable and Codex manifest versions aligned with the Claude
marketplace entry and use strict semantic versions. Patch versions fix copy or
compatible workflow behavior, minor versions add backward-compatible workflows,
metadata, or distribution support, and major versions mark an intentional
breaking package contract. MCP v1 tools remain stable under ADR 0012; publish
changed tool schemas as versioned application capabilities rather than treating
a plugin version bump as permission to break them.

Run before every local or public release:

```sh
pnpm plugins:build-codex-adapter
pnpm plugins:check
npx -y plugins discover ./plugins/uredan --remote
python3 /path/to/plugin-creator/scripts/validate_plugin.py plugins/uredan
python3 /path/to/skill-creator/scripts/quick_validate.py plugins/uredan/skills/capture-work
python3 /path/to/skill-creator/scripts/quick_validate.py plugins/uredan/skills/plan-day
python3 /path/to/skill-creator/scripts/quick_validate.py plugins/uredan/skills/review-work
python3 /path/to/skill-creator/scripts/quick_validate.py plugins/uredan/skills/work-on-task
claude plugin validate .claude-plugin/marketplace.json --strict
pnpm mcp:check
```

Build a public Claude source only from a clean canonical checkout and an exact
commit. The output path must not already exist:

```sh
pnpm plugins:build-public -- \
  --target claude \
  --source-commit "$(git rev-parse HEAD)" \
  --output /new/empty/parent/uredan-claude-plugin
```

The builder copies a closed allowlist, rewrites repository metadata to
`https://github.com/uredan-app/uredan-claude-plugin`, refuses credential- or
identity-shaped content, and writes deterministic per-file SHA-256 provenance.
Build twice and compare the complete trees before pushing the generated result.
The generated public repository is not an editing authority: changes land in
`plugins/uredan` and its checked-in adapters first, then receive a new generated
commit and matching version tag.

The public README templates include light and dark SVG banners from
`packages/brand/assets/kit/banners`. The Claude distribution keeps its banners
inside `plugins/uredan/assets` so both the repository README and installed
plugin README resolve their images. Cursor uses its root `assets` directory.
The builder allowlists these text-only exports and records them in provenance;
do not add PNGs or edit the generated public READMEs directly.

The Cursor source uses the same exact-commit builder with a separate minimal
portable target:

```sh
pnpm plugins:build-public -- \
  --target cursor \
  --source-commit "$(git rev-parse HEAD)" \
  --output /new/empty/parent/uredan-cursor-plugin
```

It rewrites repository metadata to
`https://github.com/uredan-app/uredan-cursor-plugin` and omits the Claude and
OpenAI adapters, submission evaluations, and `.claude-mcp.json`. Both generated
targets include the root MIT license accepted on 2026-08-25. Public visibility
and licensing satisfy the Cursor source-license gate beginning with package
`0.4.2`; vendor review, OAuth, and live host verification remain separate.

The two Python validators require PyYAML. Install that dependency in an
isolated tooling environment; do not add it to Uredan's runtime dependencies.
Claude Code 2.1.231 accepts the authoritative `strict: false` marketplace
catalog directly in strict validation mode. The catalog owns the Claude
metadata and component paths; do not add a duplicate plugin-level manifest only
to satisfy older validator behavior.

## Portable Agent Plugins package

Agent Plugins 1.0 standardizes the reusable package, not distribution,
marketplace review, permissions, update policy, or OAuth UX. The portable
files are deliberately additive:

- `plugin.json` is the closed, schema-versioned portable manifest;
- `skills/` is the fixed Agent Skills discovery location;
- `mcp.json` uses the portable `streamable-http` transport name;
- `plugins/uredan-codex` is a deterministic local-marketplace adapter containing
  the Codex manifest, registered-app mapping, shared skills, shared asset, and
  OAuth template but no auto-discovered MCP file;
- `.app.json` contains only the public registered Uredan app ID; the
  marketplace's `authentication: ON_INSTALL` policy lets Codex own the
  connection prompt and browser OAuth handoff;
- `codex-mcp.toml.example` is the public, secret-free native Codex configuration
  for the canonical URL, standard OAuth scopes, fixed callback, and predefined
  OAuth client; signed Uredan permissions remain resource-server authority;
- the Claude marketplace entry is authoritative for Claude metadata and points
  to the shared skills and `.claude-mcp.json` without a duplicate plugin
  manifest;
- host-native MCP declarations may add only documented OAuth client, callback,
  and scope fields that the portable schema cannot express.

Do not put Codex interface metadata or Claude-specific fields into the portable
manifest. Do not collapse `mcp.json`, `codex-mcp.toml.example`, and
`.claude-mcp.json`: their host schemas and OAuth capabilities intentionally
differ. In particular, Codex auto-discovers both portable `mcp.json` and native
`.mcp.json`, so its local marketplace must point to `plugins/uredan-codex`
instead of the portable source; either URL-only declaration would override the
native entry that owns the predefined client grant.
`pnpm plugins:check` keeps the identity, version, metadata, endpoint, OAuth
template, and skills aligned, while `npx plugins discover` exercises
cross-client discovery. A conforming package still needs the vendor-specific
publication and update steps below.

## Cursor local and fallback validation

Cursor supports the portable root `plugin.json`, `skills/`, and `mcp.json`, but
the portable MCP schema cannot express Cursor's preconfigured OAuth fields.
Keep the shared package authoritative and use a thin Cursor adapter only for
that documented client configuration; it must not fork skills, tool semantics,
or server behavior.

For an ephemeral Cursor Agent check from the repository root, run
`cursor-agent --plugin-dir "$PWD/plugins/uredan" --mode ask`. For Cursor Desktop
development, place or symlink the same directory at
`~/.cursor/plugins/local/uredan`, reload the window, and verify the four skills
plus the `uredan` remote server. Remove that exact local entry when finished.
Neither path should add `.cursor/mcp.json` to this or another project.

The secret-free
[Add Uredan MCP to Cursor](https://cursor.com/install-mcp?name=uredan&config=eyJ0eXBlIjoiaHR0cCIsInVybCI6Imh0dHBzOi8vYXBwLnVyZWRhbi5jb20vbWNwIn0%3D)
fallback encodes only `{ "type": "http", "url":
"https://app.uredan.com/mcp" }`. It installs the remote server, not the packaged
skills. Review the decoded configuration before accepting it, complete OAuth
only after the scoped authorization gate is green, and keep grant revocation
separate from disabling or uninstalling the package.

The 2026-08-25 clean-config Cursor Agent check used build
`2026.08.11-e8db854`: direct portable loading exposed version 0.4.1, all four
skills, and the exact production MCP URL. An isolated HTTP fallback progressed
from approval-required to authentication-required and then disabled cleanly.
It did not exercise OAuth, Cursor Desktop loading, an account marketplace,
Cloud Agent, or authenticated tools; those remain release gates recorded in
[`research/mcp-ai-access-ux.md`](./research/mcp-ai-access-ux.md#2026-08-25-cursor-host-interoperability-follow-up).

### 2026-08-25 Cursor publication readiness snapshot

The clean-config Cursor Agent result above validates the portable package
without a Cursor-specific manifest or persisted user/project configuration. The
shared conformance fixture also covers same-run follow-up, independent verifier,
removal, revoked-grant, and cross-surface non-inference for the Cursor identity.
The Add to Cursor link is a reviewed, secret-free MCP-only fallback; it is not a
Marketplace plugin install and does not include the four skills.

Do not submit or report a Marketplace publication yet. The accepted generated
[`uredan-cursor-plugin`](https://github.com/uredan-app/uredan-cursor-plugin)
source and license gate is satisfied by release `0.4.2` at public commit
`e96b4bb026dc945f74d76bf7ed29d5db67782ad0`. Its deterministic provenance
records canonical merge `79f74fcde3dc300a3c37fe1ddd69374a3a732cec`;
GitHub detects MIT, a credential-free clone passed the ten-file allowlist, and
Cursor Agent `2026.08.11-e8db854` loaded all four skills and the exact MCP URL
without calling MCP or changing files. Preconfigured least-privilege OAuth,
Cursor Desktop
user-scope install, authenticated tools, Cloud Agent behavior, synthetic
reviewer access, and vendor review/publication remain unverified. Track the
host evidence in
[#483](https://github.com/uredan-app/uredan/issues/483#issuecomment-5408643637)
and resolve every public-release blocker below before vendor submission.

## Public-release blockers

Do not submit any public marketplace listing until all of these are true:

1. The complete WorkOS configuration, grant persistence, endpoint discovery,
   audit, rate-limit, and OAuth failure-path tests in [`mcp.md`](./mcp.md) pass
   in isolated non-production and production environments. The secret-free
   public portion must pass the documented `mcp:audit:public` command for the
   exact production resource; this does not replace the authenticated gates.
2. MCP Inspector, ChatGPT, Codex, Claude, Cursor, and one generic client complete
   authenticated non-production smokes, followed by protected production smokes.
3. `https://app.uredan.com/mcp` is publicly reachable over HTTPS and production
   remains enabled through the protected release controller. Every submitted
   host must have a passing standard-OAuth and signed-permission smoke. The
   historical CIMD/DCR custom-scope mismatch remains recorded as superseded
   evidence; a reachable or enabled endpoint alone is not sufficient.
4. **Satisfied 2026-08-25:** `https://uredan.com/support` is public, appears in
   the production sitemap, and exposes the active `support@uredan.com` route.
   [PR #523](https://github.com/uredan-app/uredan/pull/523) and its
   [protected production release](https://github.com/uredan-app/uredan/actions/runs/32849354412)
   record the exact deployed SHA and live verification.
5. OpenAI reviewers have a synthetic account and authentication path that works
   without MFA, SMS, email confirmation, private networking, or production data.
   The current Google-only sign-in needs an explicitly reviewed solution before
   credentials are supplied.
6. The positive and negative cases in
   `plugins/uredan/evals/openai-submission.json` pass from fresh host profiles.

A valid package, approved listing, successful unauthenticated health response,
or green MCP parity check is not production enablement evidence.

## Publish to Codex and ChatGPT

OpenAI publishes plugins to one universal directory shared by ChatGPT and
Codex. The repo marketplace is for authoring, local testing, and team
distribution; it does not publish the plugin publicly.

### 2026-08-26 OpenAI publication readiness snapshot

The 0.5.0 package and its Codex-only adapter validate from a clean checkout.
The adapter now binds the plugin to the existing registered Uredan OpenAI app,
so Codex can own its connection prompt and browser OAuth handoff; the app ID is
a public routing identifier and the package carries no app secret or token.
The production MCP URL exposes the expected protected-resource metadata, and
fresh preconfigured ChatGPT and Codex clients complete browser PKCE
authorization without a pasted credential. ChatGPT also completed one
protected-production read. The checked-in submission fixture covers the
authorization handoff plus the required read, write, unsupported, work-session,
follow-up, independent-session, removal, and revoked-grant cases.

Do not create a submission draft or report review, approval, publication, or
live verification yet. The 2026-08-29 standard-OAuth correction still requires
merge, protected deployment, WorkOS signed-permission configuration, and the
complete host matrix. The previous preconfigured ChatGPT read did not expose a
write tool, and Codex 0.149.0 did not deliver an effective bearer header during
native MCP startup after its successful login. Isolated non-production OAuth,
synthetic reviewer access, and the portal scan/evaluation/review flow are also
outstanding. The public support URL and exact deployed-server evidence meet the
evidence contract recorded in blocker 4 above. Track the authorization and
production-readiness gate in [#40](https://github.com/uredan-app/uredan/issues/40#issuecomment-5408333079),
the fresh-host discovery evidence in [#475](https://github.com/uredan-app/uredan/issues/475#issuecomment-5408335343),
and complete every public-release blocker above before starting the following
submission procedure.

1. Give the submitting OpenAI Platform role **Apps Management: Write** and
   complete developer or business verification for Uredan.
2. Open the [plugin submission portal](https://platform.openai.com/plugins),
   create a **With MCP** draft, and choose a universal server URL.
3. Enter `https://app.uredan.com/mcp`, complete the generated domain challenge,
   configure OAuth review access, and scan tools. Verify names, schemas, output
   schemas, and `readOnlyHint`, `openWorldHint`, and `destructiveHint` against
   the capability manifests.
4. Upload the final `plugins/uredan/skills` bundle, copy the three starter
   prompts from the Codex manifest, and enter the checked-in positive and
   negative cases with their synthetic fixture.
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
2. Bump both checked-in plugin manifests and the Claude marketplace entry, then
   update both MCP declarations, skills, prompts, eval cases, listing metadata,
   and release notes together.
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
team testing. Public discovery requires submission to Anthropic's official
marketplace rather than publishing this repository catalog alone.

### 2026-08-25 Claude publication readiness snapshot

Claude Code 2.1.231 strictly validates the authoritative marketplace catalog.
The original isolated `0.4.1` lifecycle covered install, disable, enable,
update, uninstall, reinstall, and marketplace removal. The MIT `0.4.2` release
repeated a clean user-scope install, exposed all four shared skills and the exact
production MCP URL, reported the expected `needs authentication` state, and
then uninstalled the plugin and marketplace to an empty isolated profile. The
shared conformance fixture covers follow-up, independent verifier, removal, and
revoked-grant behavior for the Claude identity.

Do not submit or report a connector-directory or plugin-marketplace release
yet. The isolated run stopped at `needs authentication`: Uredan's dynamic
least-privilege MCP scopes are still absent from the authorization-server
metadata, and the documented preconfigured-client path has not completed an
authenticated fresh-profile smoke. Claude web and
desktop, synthetic reviewer access, and vendor review/publication are
unverified. Public support metadata and exact deployed-server evidence now meet
the evidence contract recorded in blocker 4 above. The public-source gate is
satisfied by
[`uredan-app/uredan-claude-plugin`](https://github.com/uredan-app/uredan-claude-plugin):
release `0.4.2` at public commit
`65555807a4a7c54a5b05132db7e425bcdc3c1360` records canonical merge
`79f74fcde3dc300a3c37fe1ddd69374a3a732cec`. GitHub detects MIT, a
credential-free clean clone passed the seventeen-file allowlist, and the clean
Claude Code lifecycle above passed. That evidence is public source and package
lifecycle only, not Anthropic review or authenticated MCP success. Track the
local package evidence in
[#479](https://github.com/uredan-app/uredan/issues/479#issuecomment-5408482986)
and resolve every public-release blocker above before starting either vendor
submission path.

1. Validate and install the repository marketplace from a clean clone. Exercise
   OAuth and all eval cases in a fresh Claude profile.
2. Follow Anthropic's current [submission instructions](https://code.claude.com/docs/en/discover-plugins#submit-your-plugin-to-the-official-marketplace)
   and open the in-app submission form from Claude.ai or the Anthropic Console.
   Point the submission at the canonical repository and exact plugin source
   directory.
3. Review the public description, category, source path, version, permissions,
   and support metadata in the submitted listing.
4. Verify the installed public package from a fresh profile after Anthropic
   publishes it.

### Update the Claude listing

1. Bump the portable and Codex manifests plus the version in the Claude
   marketplace entry for every released package change, then commit the final
   validated source. Claude will not update an installed plugin while the
   explicit marketplace version is unchanged.
2. Submit the updated canonical source through Anthropic's documented official
   marketplace workflow and verify the published version rather than assuming
   a change on `main` is live.
3. From a configured development marketplace, run
   `claude plugin marketplace update uredan` and
   `claude plugin update uredan@uredan --scope user`, restart Claude, and
   run the smoke fixture in a fresh conversation.

For a personal development install, use user scope consistently. Project scope
is reserved for a repository-owned team declaration because it changes shared
project configuration. After uninstalling the plugin, remove the local catalog
with `claude plugin marketplace remove uredan --scope user` when it is no
longer needed.

If a released version must be withdrawn, disable the Uredan MCP flag for the
runtime rollback and separately use each vendor's delisting or rollback path.
Neither action deletes user tasks or replaces connection revocation in Uredan
Settings.
