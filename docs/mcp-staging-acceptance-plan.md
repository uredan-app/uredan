# MCP epic 34 isolated host acceptance plan

Prepared 2026-10-05; source refreshed 2026-10-08 through merged PR #657
(`f081c7fe51b9cae6ff5b69b94d934a957f34cb87`). This is pending provider setup
and actual host evidence, not a release approval. Tracks #34, #40, #42, #43, and #475.

## Test deployment

Keep `feat/mcp-host-acceptance` and its draft PR open through validation so the
Neon preview cleanup policy retains its disposable branch. Verify the deployment
alias and reviewed SHA before configuring the provider. The planned origin is
`https://uredan-app-git-feat-mcp-host-acceptance-uredan.vercel.app`.

Use the Uredan WorkOS project's existing **Staging** environment. The October
4–5 readback found no MCP permissions in its default Member role, disabled CIMD
and DCR, and unset MCP resource and external sign-in URI. Dashboard readback
currently awaits the business account's passkey, and the browser tool reports a
locked Mac on October 8; refresh those observations
before configuration. Production configuration remains a separate authority.

The October 8 Vercel branch-specific environment inventory contains no overrides
for this Preview branch. The preceding reviewed deployment remains feature-disabled
and returns `/mcp` 404 through authenticated Vercel access. Verify the refreshed
source deployment again before provider configuration. Neither observation
proves the branch's identity/data provenance or a working Staging OAuth mapping;
those require provider readback before the configuration below.

The October 8 [preview-cleanup dry run](https://github.com/uredan-app/uredan/actions/runs/37709097805)
performed no deletion and recorded `preview/feat/mcp-host-acceptance`
(`br-withered-night-au8kzsy5`) under the configured development project
`frosty-sunset-76415945`, retained because its PR was open. That metadata proves
the configured nonproduction project/branch and retention decision; it does not
prove the deployed database/Auth binding, an empty identity store, or a fresh
validation owner. Those checks remain required below.

The refreshed source includes [PR #657](https://github.com/uredan-app/uredan/pull/657),
which removes the competing task-details focus callback and synchronizes the
original mobile Views fixture with drawer entrance. Required CI passes on the
verified base and tree; its protected production release also passes. The
[Linux focus diagnostic](https://github.com/uredan-app/uredan/actions/runs/37727630603)
passes all 80 attempts and the
[mobile diagnostic](https://github.com/uredan-app/uredan/actions/runs/37727327131)
passes all 20 attempts, both without retries. The earlier complete #655 and #656
runs remain failed historical receipts. The
[complete eight-profile matrix](https://github.com/uredan-app/uredan/actions/runs/37728058474)
passes 534 active cases with 1,234 intentional profile/input skips, zero failures
and zero retries across all eight profiles. The tested source tree equals the
actual #657 merge. Neither these browser checks nor the public metadata audit
establishes external host OAuth.

## Reviewed configuration

| Setting                    | Isolated value or action                                                     |
| -------------------------- | ---------------------------------------------------------------------------- |
| Staging CIMD               | Enable for standards-based host negotiation                                  |
| Staging DCR                | Enable fallback for hosts without CIMD                                       |
| Default MCP resource       | `https://uredan-app-git-feat-mcp-host-acceptance-uredan.vercel.app/mcp`      |
| External sign-in URI       | `https://uredan-app-git-feat-mcp-host-acceptance-uredan.vercel.app/auth/mcp` |
| Signed owner permissions   | Original task smoke only: `tasks:read`, `tasks:write`, `tasks:delete`        |
| OAuth scopes               | `openid offline_access`                                                      |
| WorkOS credentials         | Staging-only API key and confidential introspection client                   |
| Preview application origin | Exact verified branch alias above                                            |
| Preview MCP mode           | `workos`; initially leave `UREDAN_MCP_ENABLED=false`                         |
| Preview owner cohort       | One validated owner from this disposable Neon Auth branch                    |

Scope the MCP/WorkOS variables and application origin to this Preview Git branch.
First prove the Neon branch and Auth endpoint are nonproduction, sign in with
the selected validation Google account, and derive the owner from the validated
server session. Never supply an owner ID from client input or reuse a Production
identity record. A distinct branch endpoint is not proof of an empty identity
store: [Neon Auth branching documentation](https://neon.com/docs/auth/branching-authentication)
explains that ordinary branching clones users, sessions and application data.
Before any host tool reads, verify the actual branch's data provenance and a
clean validation identity/application store using aggregate readback. If it
contains production-derived identities or tasks, select a clean nonproduction
store for acceptance; do not treat a cloned business-account record as a fresh
owner or purge copied records as part of this plan. Enable the branch's MCP flag
only after complete configuration passes readback. Keep calendar, external
work-source, and outbound-provider capabilities disabled during this original task-tool smoke.

Creating credentials and granting new access require the applicable provider
approval or handoff. No such action is recorded as completed here. Credential
values belong in the provider/Vercel secret stores, never this document, host
prompts, screenshots, logs, or a PR.

The October 4–5 Production readback found eight default Member permissions
and lacked the documented `external-drafts:write` ninth permission. Resolving that discrepancy
is a separate full-capability permission decision; this three-permission test
does not authorize changing Production.

## Same smoke in each host

Run Inspector, Codex, Claude, and a generic Streamable HTTP OAuth client against
the same reviewed deployment. Record each exact host build and client identity
without recording tokens, authorization codes, owner IDs, or task content.

1. Discover protected-resource and authorization-server metadata; verify the
   exact resource and Staging issuer, PKCE S256, and standard scopes.
2. Complete fresh consent through the Neon-to-WorkOS completion route. Verify
   signed task permissions and active local/provider authorization.
3. List tasks and get one created test task. Create, update, complete, reopen,
   move, and delete disposable tasks with all eight original tools. Compare
   browser readback, placement order, and authoritative results. Keep receipts
   limited to case names, pass/fail, host/environment, and reviewed SHA.
4. Refresh authorization, revoke it independently in Settings, verify denied
   access, and reconnect. Reject wrong-resource, wrong-environment, and
   insufficient-permission tokens without revealing another owner's tasks.
5. Confirm rollback, read-only, feature-off, partial-configuration, provider,
   rate-limit-store, and audit-store failure cases using controlled nonproduction
   fixtures. Previously committed mock/database cases remain separate evidence.

Broader hosts stay in Staging. Fresh protected Production checks use only the
accepted ChatGPT/Codex owner cohort and require their own receipt. Existing
successful reads do not satisfy fresh authorization or host setup acceptance.

## Teardown and release decision

Disable the branch's MCP flag, revoke test client grants, retire temporary
Staging credentials, and remove branch-scoped configuration after the matrix.
Close the draft PR only when its required acceptance evidence is recorded; then
the existing preview cleanup workflow may retire the disposable Neon branch.
Confirm teardown. Keep the epic and remaining child issues open until the full
browser matrix, fresh host matrix, and protected release gates actually pass.
