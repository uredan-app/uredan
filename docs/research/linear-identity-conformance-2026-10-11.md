# Linear issue moves and multi-team project conformance — 2026-10-11

This record follows the [targeted publication tests](./linear-live-conformance-2026-10-10.md)
and [project/Triage/default tests](./linear-destination-conformance-2026-10-10.md).
It adds live evidence for selected issue and project identity cases. It does not
certify independent users/workspaces, a hosted transport or an enabled connector.
Linear remains unregistered and its read/create rollout gates default off.

## Scope and method

The maintainer identified the **Uredan** workspace as an isolated test target and
approved disposable synthetic fixtures. One previously acknowledged, unprojected
synthetic issue and the **Uredan Synthetic Integration Tests** project were used.
The existing **Uredan** and **Uredan Synthetic Intake** teams each had the same
single test member. No user, credential, OAuth scope or team setting was added or
changed. These cases deliberately stay within the identified workspace; a
promise to provide another test workspace/user is not an authenticated identity.

Four reversible Linear UI fixture changes moved the issue to the other existing
team and back, then added that team to the project and removed it. The repository's
read adapter performed twenty bounded GraphQL queries across five phases using
the existing individual `actor=user` grant with exact `read` plus `issues:create`
scopes. The probe rejected any GraphQL mutation. **Zero GraphQL mutation requests
does not mean zero provider changes:** the four UI changes are recorded separately.
No issue was created, edited in content, deleted or archived by these cases; the
cumulative acknowledged synthetic issue total remains seventeen.

The adapter was built from merged PR #715. Each phase used fresh provider
instances and the verified viewer/workspace context, exact previously reserved
resource UUIDs, explicit selected-team/project fences and complete bounded
catalogs. No lookup used issue title or mutable identifier as identity. UI
screenshots verify the moved/restored issue and shared/restored project. Private
snapshots retain exact UUIDs and bounded metadata; this public record retains
categories, counts and verdicts without credentials, identities or source bodies.

Observation timestamps are **2026-10-10 22:08–22:11 UTC**, corresponding to
**2026-10-11 00:08–00:11 Europe/Zagreb**.

## Live result matrix

| Case                                      | Observed result                                                                                                                                                                                                            | Verdict and limit                                                                                                                                                                                                      |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Initial issue and project                 | Exact reads identify one unprojected issue and one project in the intake team. The other team's issue read rejects with `scope_mismatch`; its project read rejects with `invalid_response`.                                | Baseline verified. The project error is conservative, not an authoritative deletion or access-loss classification.                                                                                                     |
| Issue moved to the other team             | Exact UUID lookup retains the complete provider/workspace/resource identity. The identifier and canonical URL change; the projection names only the destination team.                                                      | UUID continuity verified for this same-workspace move. The newly selected team accepts the resource; the former team rejects it with `scope_mismatch`.                                                                 |
| Issue moved back                          | The same immutable identity returns to the intake team. In this fixture, the original identifier and URL also return.                                                                                                      | Restoration verified. Title, no-project relation, priority, viewer relationships and `unstarted` status remain as observed in the baseline. This is not a guarantee that every move preserves all provider properties. |
| Project temporarily belongs to both teams | A combined exact read contains both expected teams. Exact reads and complete selected lists through either team resolve the same workspace/project UUID; the other team's bounded catalog now contains that exact project. | Multi-team discovery and projection identity verified for one viewer. Independent grants, local source-link deduplication and cross-owner isolation are not proved by these reads.                                     |
| Second project team removed               | The exact project identity, title and canonical URL remain; its team projection returns to intake only. The removed team's complete catalog excludes it.                                                                   | Restoration verified. Its exact project read again fails closed with `invalid_response`; no deletion, credential loss or permission-to-redispatch is inferred.                                                         |

All five phases pass. The private first-version evidence used `providerMutations`
for the probe's GraphQL request count. The original records are retained; a
second version names that count `graphqlMutationRequests` and records the UI
fixture changes separately. No observed verdict or timestamp was replaced, and
no provider action was repeated to correct that naming ambiguity.

## Product implications and authority limits

[Linear's issue documentation](https://linear.app/docs/creating-issues) explains
that team moves change the displayed issue identifier and URL and can remap
properties. This live fixture additionally proves UUID continuity for the
observed move. Uredan must keep owner/provider/workspace/resource UUID identity
separate from current team eligibility, identifier and URL projections. An issue
leaving selected scope must not become a second task when it returns.

[Linear's project documentation](https://linear.app/docs/projects) supports
projects spanning multiple teams. These reads show one exact project identity
through either selected team. Team relationships must remain eligibility and
presentation metadata; neither a new team association nor another authorized
connection can establish a second provider resource identity.

No canonical Uredan task was captured, moved, completed or otherwise mutated in
this provider-only probe. Existing owner-scoped application, PostgreSQL and
browser/MCP identity/deduplication tests remain separate evidence. The test does
not prove hosted lifecycle isolation, account-level consent blast radius,
notification absence, private-team access or arbitrary team-move behavior.

The original team has no lasting fixture project association, the issue is back
in intake, and the approved Triage-on/configured-Todo setup was not changed.
The original fixture settings and membership were not changed. The visible
unread Inbox remained one at the bounded UI checkpoints; email and asynchronous
notifications were not inspected. Source resources remain for later verification.

## Journey impact and remaining gates

This is a conformance follow-up to the accepted identity/Available-work pattern,
with zero Uredan standard-flow step or layout changes. It adds no control,
navigation, modal, shared primitive or browser/MCP contract. Brand, responsive,
keyboard/touch, focus, loading/error, read-only/offline, rollback and destructive
product behavior remain governed by the accepted research and existing tests.
The fixture UI actions do not authorize provider-editing capabilities in Uredan.

LIN-02 now has live evidence for the team-move and multi-team-project portions
of its identity requirement; the full acceptance group remains open for
independent identities, overlapping grants/connections and collision boundaries.
LIN-11/LIN-12 may use the observed scope transitions without promoting an empty
filtered project response to a stronger retained-source state. The existing
conservative project classification remains explicit.

LIN-08 still has four of six acceptance groups complete. Initial consent denial,
real create-permission loss after preview, independent users/workspaces, broader
provider side effects and the final manifest/ship verdict remain. Public enabled
review, a certified publication/exact-recovery driver, hosted browser/MCP journeys,
physical-device, representative-capacity and cohort/rollback certification remain
separate work. Five native children stay closed and seven open.
