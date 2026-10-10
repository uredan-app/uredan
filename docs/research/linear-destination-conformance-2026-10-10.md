# Linear project and intake conformance, 2026-10-10

The approved disposable project and intake team verify positive project
assignment, Triage routing and explicit status under the exact individual
`read,issues:create` grant. They also expose a **live omitted-status mismatch**:
when Triage is off and the team's UI default is Todo, real API creation enters
Todo, with and without a project. Uredan's inert v1 documented-default candidate
predicts Backlog. **Publication remains unavailable; this is a partial no-ship
verdict**, not permission to install the candidate transport.

This extends the [earlier targeted-creation and recovery record](./linear-live-conformance-2026-10-10.md),
[accepted UX research](./linear-integration-ux.md) and
[ADR 0052](../adr/0052-linear-work-sources-and-reviewed-issue-creation.md).
Application/provider source was `ff45d746ac695ee1a5fc85d6aa5994eeb90f7bc1`;
the relevant adapters are unchanged from the earlier record. Observations were
made on 2026-10-10 between 21:20 and 21:29 UTC.

## Approved fixtures and boundary

The maintainer explicitly approved creation in the isolated **Uredan** workspace:

- Team **Uredan Synthetic Intake**, key **USI**, with Triage on and UI default
  Todo. It has only the authorizing creator as a member. No members were added.
- Project **Uredan Synthetic Integration Tests**, belonging only to that new
  team, with no project members or lead selected.
- Clearly labeled synthetic issues for project, Triage and changed-default tests.

Fixture setup used the authenticated Linear UI. No broad `write`/`admin`
OAuth permission, project-creation API, attachment, webhook or paid trial was
used. During the ordinary-intake comparison only the disposable team's Triage
was temporarily turned off, then restored to on. Todo remains its UI default.
The existing **Uredan** team's Triage-off/Backlog default, one member and empty
project catalog were confirmed unchanged.

Provider calls used the already approved encrypted individual grant, exact
workspace/viewer checks, complete team/workflow/project catalogs and reserved
caller UUIDs. Every mutation was held in an exclusive private ledger before
I/O; failed assertions did not cause redispatch. These are actual provider
observations and candidate transport checks, **not hosted Neon Auth, deployed
browser/MCP journeys or full application review of a live destination change**.

## Destination and permission matrix

| Configuration / operation                                                   | Observed result                                                                         | Meaning                                                                             |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Triage on, UI default Todo, omitted status, no project                      | Acknowledgement and exact UUID read identify the catalog Triage state                   | Triage routing passes for this configuration                                        |
| Triage on, UI default Todo, omitted status, selected compatible project     | Exact team/project/creator/UUID acknowledged and read; state is Triage                  | `projectId` passes under targeted consent                                           |
| Triage on, explicit Todo, selected compatible project                       | Exact Todo state acknowledged and read                                                  | Explicit `stateId` overrides Triage; investigation only                             |
| Triage off, UI default Todo, omitted status, selected project               | Actual issue is Todo; exact UUID read confirms it                                       | Does not match the documented Backlog candidate                                     |
| Triage off, UI default Todo, omitted status, no project                     | Acknowledgement and exact read agree on Todo; team configuration is stable before/after | Control rules out project assignment as the sole cause of the mismatch              |
| Native empty issue composer in that team                                    | Displays Todo without selecting a template or publishing                                | Confirms the configured UI default; no saved draft or UI issue was created          |
| Fresh metadata after changing Triage                                        | Complete-catalog digest changes                                                         | Existing review must be invalidated                                                 |
| Candidate preflight against an earlier Triage-on digest while Triage is off | `authority_changed`, one fresh metadata check, zero mutation requests                   | Bounded transport preflight passes; full application/hosted review remains required |

Together with the earlier record, the researched caller UUID, title,
description, team, project, status, self-assignee, priority, due date and label
inputs have live targeted-grant evidence. Optional field permission does not
add export controls, status synchronization or automatic mapping. The minimal
candidate allowlist remains UUID, team, optional compatible project, reviewed
title and description.

## Default-contract blocker

The current [official GraphQL documentation](https://linear.app/developers/graphql),
revalidated 2026-10-10, describes first Backlog when status is omitted and Triage
when that feature is enabled. The two real ordinary-intake issues instead
entered the configured Todo state. The existing-team case, where UI default and
Backlog agree, cannot distinguish those rules. The
[UI issue-property guidance](https://linear.app/docs/issue-property) documents
the configurable default. These sources do not override the live mismatch or
establish behavior across every template, automation, permission or workspace.

Keep `liveVerified: false` and `publicationAuthorized: false` in v1. Before
LIN-09/LIN-10 enable publication, a **new versioned destination/review contract**
must bind complete, exact current default metadata and the verified effective
creation state. It must reject missing, unknown, archived, ambiguous or changing
defaults and disclose the actual expected state. Do not label the Backlog
candidate live-verified, infer an enabled protocol from its digest, silently
change v1 semantics or add an implicit explicit-status override to force the
documentation's result. Explicit status is a separately reviewed field choice,
not an invisible repair for incorrect destination disclosure.

The temporary Triage change also demonstrates external authority: after
restoration, exact reads show that the two initially Triage issues are now Todo
and their update timestamps differ from creation. Their original create
acknowledgements/exact reads proved Triage. This is an observed workflow side
effect during the fixture configuration change, not a claim that Uredan changed
those issues or a complete audit of Linear's transition mechanism. Local Uredan
completion and placement must remain independent.

## Selected-scope reads and conservative classification

The real adapter enumerates and exactly reads the selected project. The
original team's filtered catalog does not expose it. A selected-team issue
whose project is excluded is rejected with `scope_mismatch`.

Exact project reads outside the selected team return no selected-team metadata
and fail closed with `invalid_response`. They do not expose a projection, but
this is **not authoritative proof of an out-of-scope retained-source state**.
Incomplete/empty metadata must not be translated into deletion, grant loss or
permission to retry creation. LIN-11 must preserve that distinction or separately
establish and test a bounded authoritative project-scope classification.
No incompatible-destination mutation was attempted.

The first scope assertion incorrectly required `scope_mismatch` for this project
case. Its failed verdict is retained privately. Read-only diagnostics established
the conservative classification; original issue mutations were not repeated.
The ordinary-intake Backlog assertion is a real provider-contract mismatch,
not a corrected test expectation or a passing Backlog verdict.

## Side effects, retained evidence and remaining work

Five new synthetic issues were acknowledged; the cumulative total is seventeen.
All five final exact subscriber reads show only the creator subscribed. The UI
unread Inbox checkpoint was one before and one after these probes. This does
not prove absence of email, other-member notifications or asynchronous effects;
no other users were assigned and no email was inspected. Triage Intelligence,
Slack broadcasts and loops were not enabled in the fixture.

Resources remain available in the isolated workspace for follow-up. Public
records retain bounded categories, counts and verdicts; credential envelopes,
resource UUIDs, identities, raw responses and synthetic descriptions stay in
owner-only local storage. No database or production data was used in these
additional provider probes. Screenshot evidence verifies fixture creation,
Todo selection, the native composer, Triage restoration and the actual Todo
issue without exposing credentials.

LIN-08's field/destination investigation has this additional evidence, including
the negative default verdict. It remains open for the final manifest/ship
decision, real create-permission loss after review, initial escalation denial
and independent identities/workspaces. The maintainer will provide the second
test workspace/user; no identity or authorization is inferred from that promise.
LIN-09/LIN-10 remain gated on a verified new destination/review version and
certified driver/resolver. LIN-11/LIN-12 also retain authoritative lifecycle,
hosted, physical-device, representative-capacity and cohort/rollback gates.
Linear remains unregistered and both rollout gates default off.

## Internal configured-default context follow-up

The [v2 impact brief](./linear-integration-ux.md#configured-default-context-v2-ux-impact-2026-10-10)
records an additive internal resolver/fixed read for exact configured default
metadata. Metadata-only live checks at 21:38–21:39 UTC resolve Triage when on,
configured Todo when off and Triage after restoration. They create no additional
issue and keep `liveVerified: false` and `publicationAuthorized: false`.
The first seven fixed reads and existing production review/v1 output remain
unchanged. The eighth read validates against the pinned official SDK schema.
This prepares a default-aware context; the public enabled review, certified
driver, independent identities and hosted conformance still require their
separate evidence and implementations.

## Subsequent identity fixture follow-up

The [2026-10-11 identity record](./linear-identity-conformance-2026-10-11.md)
verifies exact issue UUID continuity through a reversible same-workspace team
move and one project identity through both selected teams. The issue and project
team associations were restored; no additional issue was created. These reads
retain the conservative `invalid_response` project-scope distinction. Independent
users/workspaces, hosted lifecycle and final certification remain open.
