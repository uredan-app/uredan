# Linear production validation plan — 2026-10-11

The owner directed continuing implementation without the second isolated Linear
workspace and test user, then testing those cases after production deployment.
This updates the sequence accepted in [ADR 0052](../adr/0052-linear-work-sources-and-reviewed-issue-creation.md#production-validation-amendment-2026-10-11).
It records a product decision, not a new passing conformance verdict.

The owner subsequently clarified that **all remaining live testing follows
implementation**. Production account selection, OAuth setup approval and missing
Linear identities therefore do not block independent implementation work. Required
automated PR checks still run with each change. The final phase retains every
permission, identity, lifecycle, maintenance, browser/MCP and rollout case below.

Here, a test owner is an ordinary authenticated Uredan account explicitly selected
for the protected owner allowlist and labeled test tasks. No special account type
or new account is required for ordinary read/create smoke; an existing suitable
account is sufficient. Account-deletion scenarios need a disposable account.
Choose the account and obtain its individual production consent when final live
testing starts, rather than treating those choices as implementation prerequisites.

## Implementation-readiness audit, 2026-10-11

Source baseline is protected merge
`05525bb2242e1305850fa36b67ee184ce2b4970f`. The audit traced the remaining issue
criteria through the actual provider, application, transport and database code.
The implementation mechanisms below are merged; their open issues also retain
live-certification criteria. This audit does not mark those criteria passed or
replace the final whole-journey run.

| Issue         | Merged implementation and existing code evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Final live evidence still required                                                                                                                                                                                             |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| LIN-02 / #662 | Immutable manifest/resource identity and operation policy; owner/workspace/resource-kind UUID fences; connection-independent generic source links, atomic capture/replay and versioned browser/MCP projections. See `packages/application/src/integrations/provider-manifests/linear-v1.ts`, `packages/db/src/repositories/linear-capture.ts`, `linear-capture-resources.ts`, `linear-observations.ts` and `linear-task-sources.ts`. Storage/capture/source integration cases cover foreign owners/workspaces, overlapping connections, duplicate capture, Trash and unlink. The dated identity record proves one viewer's team-move UUID continuity and multi-team project reads.                                                                                                                                                                                                                                                | Independent subjects/workspaces, overlapping real access and the complete cross-owner/resource identity matrix in LIN-08/LIN-12.                                                                                               |
| LIN-03 / #663 | Individual read/targeted-create PKCE handoffs, owner/session-bound single-use state, exact callback validation, encrypted grants, identity-bound reconnect, refresh lease/CAS and bounded response-loss replay; cleanup remains available with gates or keys absent. See `apps/app/src/lib/linear-integration-service.ts`, `linear-oauth-provider.ts`, `linear-integration-route.ts`, `packages/db/src/repositories/linear-credentials.ts` and `linear-administration.ts`. Service, provider and actual credential integration cases cover cancellation/replay, stale writers, wrong identity, replaced grant, pause, terminal loss, independent accounts, disconnect and account deletion. Routes use server-validated sessions and bounded telemetry.                                                                                                                                                                           | The deployed browser principal/callback, additional real accounts/workspaces, refresh races, reconnect and provider revocation overlap under the actual final sessions.                                                        |
| LIN-08 / #668 | Fixed minimal targeted-scope transport, caller UUID reserved before I/O, durable one-dispatch coordinator, acknowledged local linking and exact outcome recovery. The configured-default v2 review/dispatcher is installed; frozen v1 stays inert. See `apps/app/src/lib/linear-issue-provider-candidate.ts`, `linear-issue-publication-protocol.ts`, `linear-issue-publication-client.ts` and `packages/db/src/repositories/linear-issue-publications.ts`. Publication integration cases prove competing confirmations, no reclaim/redispatch, uncertain holds, exact correlation, local rollback and both kill switches. Existing dated live records cover four of six conformance groups.                                                                                                                                                                                                                                      | The two unchecked conformance groups: independent grant/permission loss and notification/workflow effects, plus the final complete dated verdict.                                                                              |
| LIN-11 / #671 | Connection-scoped bounded polling, complete/delta overlap and progress commits, partial-page failure isolation, rate/backoff and exact retained-source refetch; typed project selected-scope loss; scheduled fair owner-scoped retention; deletion cleanup and prospective read/create disable with local acknowledged recovery. See `apps/app/src/lib/linear-reconciliation-service.ts`, `linear-observation-service.ts`, `packages/db/src/repositories/linear-reconciliation.ts`, `linear-maintenance.ts` and `linear-issue-publications.ts`. Actual reconciliation/retention/publication integration cases cover completed/canceled/archived/inaccessible sources, scope/grant/rollout races, unchanged canonical tasks, busy/deletion skips, transactional rollback and recovery. Reviews are stateless encrypted expiring handles; publication rows retain content-free recovery evidence rather than exported descriptions. | Hosted ticks, alerts, representative cleanup/drain capacity, deployed lifecycle/health behavior, independent access and the actual rollback/kill-switch drill.                                                                 |
| LIN-12 / #672 | Registered immutable manifest, separate default-off read/create flags, explicit owner cohort, installed Settings/Available work/Add/Add to…/desktop drop, task-details review/result recovery, versioned browser/MCP adapters and production-only public OAuth setup helper. Exact protected release 38102144001 verified the 55-migration ledger and promoted both applications at the baseline above.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Final connected end-to-end and browser/MCP matrix, remaining live provider cases, physical-device limitations, production-only OAuth/keys/consent, identified cohort, read/create/rollback smoke and complete rollout verdict. |

Existing checks are evidence at their actual scope: PR #721's protected CI passed
all 617 Storybook cases, 84 Linear Chromium desktop/touch cases, 173 application
PostgreSQL cases and 516 database capability cases; the full local native run
passed 151 Chromium/WebKit/touch cases. PR #722 added exact project scope-loss
coverage: 42 provider cases and 26 scheduled route/application/provider/PostgreSQL
cases, including active/completed/Trash restoration; all 176 local application
PostgreSQL cases passed. Its CI passed 84 native cases without retries and
intentionally skipped the PostgreSQL macro lane. General browser smoke retained
the existing mobile navigation flake's configured successful retry. PR #723's
configuration-only CI passed 313 script cases and intentionally skipped browser
and PostgreSQL lanes. These are existing results, not new runs or live deployed
authentication evidence from this audit.

If a new implementation gap is found, fix it behind the existing gates and run
its required automated checks before the final live phase. Production setup is
needed to execute that final phase, not to investigate or merge another fix.
Native issue acceptance and epic completion still require their missing evidence.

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
4. When implementation is ready for final live testing, identify the Uredan
   test account and isolated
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
