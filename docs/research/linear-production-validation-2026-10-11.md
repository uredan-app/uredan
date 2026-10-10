# Linear production validation plan — 2026-10-11

The owner directed continuing implementation without the second isolated Linear
workspace and test user, then testing those cases after production deployment.
This updates the sequence accepted in [ADR 0052](../adr/0052-linear-work-sources-and-reviewed-issue-creation.md#production-validation-amendment-2026-10-11).
It records a product decision, not a new passing conformance verdict.

## Evidence and deferred work

The [targeted-scope and recovery record](./linear-live-conformance-2026-10-10.md),
[destination/default record](./linear-destination-conformance-2026-10-10.md), and
[identity follow-up](./linear-identity-conformance-2026-10-11.md) remain valid
within their stated limits. One verified viewer/workspace, seventeen acknowledged
synthetic issues, caller-UUID recovery, selected project/Triage behavior and
reversible team moves do not prove independent identities. Their prior pending
session statements are historical; this plan governs the next steps.

| Work                                                         | Required sequence and evidence                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LIN-02/LIN-03 model, connection and isolation implementation | Continue now. Complete manifest/operation policy and owner/workspace/connection fences with deterministic and database coverage. Live second-user/workspace evidence moves to LIN-08/LIN-12 after deployment; no implementation claim silently marks it passed.                                                                        |
| LIN-09 enabled review                                        | Continue now. Add separately versioned browser/MCP contracts consuming configured-default context v2, exact editable account/workspace/team/title/description/project review and just-in-time targeted permission. Frozen inert v1 remains unchanged.                                                                                  |
| LIN-10 installed publication and recovery                    | Continue now. Install the reviewed gated dispatcher and exact reserved-UUID resolver only with the bound review/default version, current authority checks and durable single dispatch. Cover unknown result, local linking, pending recovery and retained source behavior.                                                             |
| LIN-11 lifecycle and maintenance                             | Continue now. Complete connection-isolated health, retention, account deletion, selected-scope/lifecycle projection and both kill-switch paths. Source status never mutates the local task lifecycle.                                                                                                                                  |
| Default-off protected production deployment                  | Follow passing required CI, relevant root/build/UX/browser/MCP/database checks, exact tested merge and additive migration release. Keep both Linear gates off. This may precede the missing authenticated second identity.                                                                                                             |
| Hosted first-identity smoke                                  | After deployment, use one explicitly identified synthetic Uredan owner and individually authorized isolated Linear identity, separate production credentials and the exact deployed SHA. Stage read and create separately. Missing second-identity evidence does not block this bounded cohort.                                        |
| Deferred independent-identity tests                          | After deployment, once the identities are available: second user in the same workspace, second workspace, overlapping access to an exact resource, cross-owner/workspace collision boundaries, wrong-account reconnect and grant/revocation blast radius. Record each actual combination; one combination cannot stand in for another. |
| General availability and epic completion                     | Follow complete live identity, permission, lifecycle, whole-journey, accessibility, hosted receipt/recovery and rollback evidence. Missing tests remain unchecked and prevent expansion beyond the synthetic validation cohort.                                                                                                        |

## Deployment and smoke procedure

1. Finish the implementation with separate read/create gates and the existing
   explicit owner cohort. Register only reviewed immutable manifest versions;
   neither a manifest digest nor an environment flag constitutes certification.
   Keep unsupported fields and scopes outside the operation allowlist.
2. Run the change's required deterministic, PostgreSQL, browser/MCP, Storybook
   and root gates. Preserve existing GitHub and Gmail contracts and the frozen
   Linear v1 review. Record fresh checks, reused evidence and known limitations
   separately. Merge through the protected exact-candidate checks and let the
   serialized automatic production release verify migrations and promote.
3. Verify the deployed SHA and release run while
   `UREDAN_LINEAR_ENABLED=false` and
   `UREDAN_LINEAR_ISSUE_CREATE_ENABLED=false`. Confirm ordinary task journeys,
   Settings cleanup, retained provenance and pending local recovery still work.
4. Before a cohort smoke, identify the synthetic Uredan owner and isolated
   Linear target. Configure a separate production OAuth application with the
   exact HTTPS production callback, production-only client secret and independent
   credential/identity keyrings. Do not reuse or copy the current private
   localhost app, development grant, local fixture keys or customer data.
   An existing development login does not supply production consent.
5. Admit only that identified synthetic owner through
   `UREDAN_LINEAR_ROLLOUT_OWNER_IDS`; use no open or all-owner cohort. Enable
   `UREDAN_LINEAR_ENABLED` first under the work-source platform gate, leaving
   create off. Exercise connect/select, issue/sub-issue/project browse, Add,
   Add to..., valid desktop drop, source details and local detach. Verify the
   resulting canonical task and link through the matching MCP contracts.
6. Once the installed publication checks and prior live targeted-scope/exact
   recovery prerequisites are satisfied, separately enable
   `UREDAN_LINEAR_ISSUE_CREATE_ENABLED` for the same synthetic owner. Use one
   fully reviewed, labeled synthetic issue and just-in-time individual
   `read,issues:create` consent. Inspect the exact acknowledgement, canonical
   source link, inbound exclusion and recovery on both browser and MCP. Confirm
   the current configured default and selected project; record provider workflow
   and notification effects rather than claiming their absence.
7. Exercise create-disable/read-disable and local acknowledged recovery. Use
   only a deliberately controlled synthetic fault to validate an unknown result;
   hold its reserved UUID before I/O and reconcile exactly without redispatch.
   Never manufacture a lost response against an ordinary user task. Disable both
   provider gates after the smoke unless a recorded bounded cohort decision
   retains them. Preserve tasks, source links and minimal uncertain receipts;
   remove test grants through normal cleanup when no longer needed.
8. Run the deferred second-identity/workspace matrix on the deployed version
   when those authenticated sessions become available. Include denial leaving
   read discovery usable, permission loss after preview and independent account
   recovery in the final hosted conformance pass. Keep each missing combination
   pending and all noncohort owners excluded until the rollout evidence is complete.

Store only bounded verdicts, counts, versions/digests, exact source SHA, release
run and gate/cohort decision in public evidence. Credentials, user/workspace
identifiers, issue bodies and raw provider responses stay out of repository,
issues, pull requests and telemetry. A failed or inaccessible exact read never
proves noncreation or grants permission to dispatch again.

## UX impact and verification

This is a rollout-sequence amendment to the accepted
[Linear UX research](./linear-integration-ux.md), not an additional product
journey. The existing Settings, contextual Available work, task-details review
and inline recovery patterns remain applicable. Brand/UI guidance, Stone paired
surfaces, Figtree, tokens, assets and Base UI need no change. Standard Planner,
capture, completion and review step delta is zero. There is no new navigation,
modal, control, shared primitive, focus transition or recurring planning step.

Desktop, 375 px, keyboard/touch, loading/empty/error, disabled/read-only/offline,
reduced-motion, cancellation and focus-return behavior retain the accepted
contract. Deployment with gates off has the existing disabled presentation.
Only identified synthetic owners later see the existing gated controls; an
untested second identity is never attached to another owner's connection.
Rollback preserves editable canonical tasks, retained source context and durable
pending recovery. No new destructive capability is introduced.

Verify the document links, gate names, unchanged environment contract and source
diff for this amendment. Subsequent implementation PRs must include their actual
state/whole-journey tests and applicable root gates before the protected deploy;
this documentation change does not substitute for those checks or close an
unfinished implementation child. LIN-08 retains four of six acceptance groups;
five native children are closed and seven remain open at this decision.
