# Linear targeted creation conformance, 2026-10-10

The approved private **Uredan Development** app and isolated **Uredan** Linear
workspace now prove targeted issue creation and exact-result recovery for the
ordinary intake destination. This is a **partial, no-ship verdict** for
[LIN-08 #668](https://github.com/uredan-app/uredan/issues/668). It does not install
a production protocol, register Linear, authorize an enabled review response,
or close the remaining integration gates.

This record extends [the accepted UX research](./linear-integration-ux.md) and
[ADR 0052](../adr/0052-linear-work-sources-and-reviewed-issue-creation.md).
Application/provider source was `c129a3e85abfca9ea1308fad9e90ae560ec0ed7a`.
Live observations below were made on 2026-10-10 between 19:55 and 20:15 UTC.
The later [project/Triage/default follow-up](./linear-destination-conformance-2026-10-10.md)
supersedes the fixture-unavailable observations below and establishes a new
ordinary-intake default mismatch. Both records retain a partial no-ship verdict.

## Authority and evidence boundary

The maintainer explicitly authorized the exact app/workspace, `read` plus
`issues:create`, and clearly labeled synthetic field, duplicate-dispatch and
response-loss tests. The existing user-actor/PKCE adapter validated single-use
loopback session/state, exactly those returned scopes, the same workspace/user
as the earlier read grant, and an encrypted rotating grant. No `write`, `admin`,
attachment operation, webhook, client-credentials grant or other-user assignment
was requested.

The OAuth callback was a loopback provider probe with a synthetic session,
**not deployed Neon Auth or the complete Uredan connection service callback**.
Provider tests used real Linear responses. Application recovery tests used the
actual application review/publication coordinators and repositories, the entire
55-migration chain on disposable local PostgreSQL, trusted synthetic browser/MCP
principals, an owner-bound in-memory handle fixture and a temporary explicit
protocol port. The port is not installed by product code. Direct application
calls with both principal types do not certify deployed browser/MCP transports.

All requests use the individual grant and the exact selected team/resource.
Linear's read authority remains account-wide; selected teams/projects are Uredan
fences. Both production rollout gates remain off and Linear remains unregistered.
The public v1 destination/review still reports `liveVerified: false` where
applicable and `publicationAuthorized: false`.

## Live permission and destination matrix

| Input / operation                                               | Live result                                                                                                                             | Product decision                                                                                                                                 |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `actor=user`, PKCE, `read,issues:create`                        | Exact returned scopes, same workspace/user, encrypted rotating grant                                                                    | Keep individual authorization and just-in-time creation consent                                                                                  |
| Caller UUID v4, `title`, reviewed `description`, exact `teamId` | Real issue acknowledged with the reserved UUID, current creator and exact destination; exact UUID read succeeds                         | Candidate minimal create allowlist is supported in this fixture                                                                                  |
| Omitted `stateId`                                               | The exact catalog Backlog state; Triage is off and UI default is Backlog                                                                | Ordinary intake only is verified; do not infer Triage/template behavior                                                                          |
| Explicit `stateId`                                              | Selected existing Unstarted state acknowledged and exactly read                                                                         | Investigation result only; do not add a product status control                                                                                   |
| `assigneeId`                                                    | Self-assignment acknowledged and exactly read                                                                                           | Investigation result only; no other-user assignment or notification claim                                                                        |
| `priority`                                                      | Value 2 acknowledged and exactly read                                                                                                   | Investigation result only; planned minutes remain local                                                                                          |
| `dueDate`                                                       | Date-only `2030-01-15` acknowledged and exactly read                                                                                    | Investigation result only; local task date remains independent                                                                                   |
| `labelIds`                                                      | One existing non-group label acknowledged and exactly read                                                                              | Investigation result only; no implicit label mapping                                                                                             |
| `projectId`                                                     | No project exists in the selected team; positive fixture unavailable                                                                    | Compatible project membership remains unverified                                                                                                 |
| Earlier `read` token after separate creation consent            | Exact created-issue read succeeds; minimal creation attempt returns HTTP 400 / `FORBIDDEN`, no acknowledgement                          | Separate grant retains read access and does not acquire create authority in this observed overlap case                                           |
| Cancelled fresh creation-consent handoff after the upgrade      | State/session validated, cancellation recorded, no new grant stored; both existing grants still read their exact identity               | Cancellation retains the existing read connection in this observed consent context                                                               |
| Revoke the older read refresh token                             | Provider returns 200; renewal becomes unavailable while the separate create grant reads and refreshes with exactly `read,issues:create` | One grant's revocation does not invalidate the separate grant in this same-user/workspace case; multiple identities/workspaces remain unverified |

Optional field probes each created one separate synthetic issue. They do not
widen the candidate transport, which still permits only caller UUID, team,
optional compatible project, title and description.

Read-only introspection of the deployed schema found `issueCreate`, the ten
researched input fields, and no mutation name matching issue/draft. Its fixed
query SHA-256 was
`8ee63ab846c26df3732fdda2739dffcb5e7d3960b2467e721581e9bef2179e96`.
The previously validated official SDK snapshot was commit
`7d2bc4279f1887cf763c59f9a173d9c590620023`, Git blob
`d8934579de8d31152bd189c4612b14b9e103bf94`. This is a bounded public-schema
observation, not proof of an undisclosed native draft API. Keep the accepted
choice: editable preparation in Uredan, then a **real published issue** on exact
confirmation. Backlog is published work.

Primary sources revalidated on this date:
[OAuth and targeted scope](https://linear.app/developers/oauth-2-0-authentication),
[GraphQL creation and omitted-state default](https://linear.app/developers/graphql),
and [UI issue properties](https://linear.app/docs/issue-property). Documentation
supports the investigation; the live matrix above supplies the scoped verdict.

## Description and backlink behavior

The transport sent the exact reviewed title and description. Linear preserved
the title but normalized a plain synthetic HTTPS backlink into Markdown of the
form `[url](<url>)`. Exact reads of all three core issues confirmed that this was
the only description change: the URL, surrounding text and destination were
preserved. Therefore description **byte equality is not a provider guarantee**.
Review binds the outbound content; recovery binds the immutable issue identity,
creator, workspace, team, project and validated provider URL. It never recovers
by matching a normalized title or description.

The actual application review generated its normal canonical Uredan task
backlink, and the real create transport sent that reviewed description. No
attachment was created. An independent backlink failure must never permit a
second issue creation or turn a published issue into an unsent draft.

## Exact-key and durable recovery verdict

| Scenario                                                                      | Observed result                                                                                                                                                                                                     |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Same caller UUID / same content, separate dispatch                            | HTTP 200 GraphQL `INPUT_ERROR`; original exact issue remains readable and semantically unchanged                                                                                                                    |
| Same caller UUID / changed content                                            | `INPUT_ERROR`; original title and description remain unchanged                                                                                                                                                      |
| Concurrent raw provider creates with the same UUID                            | One acknowledgement, one `INPUT_ERROR`, one exact original resource                                                                                                                                                 |
| Response lost after real provider commit                                      | Candidate retains `unknown_result`; independent exact UUID read recovers the original creator/workspace/team/project and canonical URL without redispatch                                                           |
| Concurrent application browser/MCP calls for one operation                    | Real durable repository chooses one claimant; exactly one provider create, acknowledgement persisted before linking                                                                                                 |
| Local linking unavailable after acknowledgement                               | Durable `provider_acknowledged` / `link_pending`; a fresh application instance links one exact source while its new-create gate is disabled; replay performs no further provider I/O                                |
| Lost provider response through the application                                | Durable `creation_uncertain`; a new application instance performs one exact read, persists acknowledgement, then separately completes the local link with creation disabled                                         |
| Abrupt process exit after provider commit, before application acknowledgement | First process exits with durable `dispatching`, reserved UUID and no acknowledgement; a separate new Node process performs one exact read and commits one source link; repeated recovery performs no additional I/O |
| Task or local grant revision changed after durable begin                      | Actual review revalidation records `request_not_sent`; zero provider requests in both scenarios                                                                                                                     |
| Foreign synthetic owner                                                       | Cannot read the other owner's publication or link; stored receipt contains no reviewed content or token                                                                                                             |

Caller UUID acceptance plus duplicate errors **does not establish an idempotent
success API, a generic Idempotency-Key contract or safe redispatch under every
permission/race condition**. Retain ADR 0052's durable no-redispatch decision.
After any possible mutation, null, inaccessible, partial or lost exact reads
remain Checking creation. Expiry, reconnect or a new review must not release
the original hold into another publication. Only an exact acknowledged result
may complete the local transaction; authoritative preflight non-dispatch is the
separate `request_not_sent` case.

## Side effects, retention and test limits

The live Linear issue UI shows the synthetic issue as published workspace work,
the individually authorized creator and the creator subscribed. Inbox contained
an unread notification, but no pre-test baseline was recorded, so no causal
notification count or absence of email/other-member notification is claimed.
The review must continue to disclose visibility and possible Linear
notifications. Workflow side effects for Triage, changed defaults/templates,
projects and other configurations remain unverified.

Revocation is not instant provider-side access invalidation in the observed
case. Immediately after the refresh-token revocation at 20:12:09 UTC, the older
access token still read its identity and its refresh failed with the adapter's
bounded `provider_response` classification. At 20:14:21 UTC, a later exact
identity read failed with `invalid_identity`. No explicit access-token
revocation was sent between those observations. The separate creation grant
remained usable, including a real refresh with exact scopes and encrypted
replacement storage. These checkpoints do not establish a general propagation
SLA or justify mapping generic provider errors to definitive grant loss.
Disconnect must continue to purge local authority before best-effort provider
revocation; a 200 response must not promise immediate remote invalidation of
every historical access token.

Twelve synthetic provider issues were acknowledged across the core, five
optional-field, application recovery and process-crash probes. This includes
one issue from an earlier application fixture assertion failure. Three raw
duplicate dispatches and one old-read-token attempt were rejected. Resource
UUIDs, identities, credentials, raw errors and descriptions were not retained
in this public record. Private local ledgers reserved IDs before I/O and blocked
accidental reruns; grants stayed encrypted in owner-only ignored storage.
The synthetic Linear resources remain available for follow-up verification.

Original failed local verdicts are retained privately. Fixture corrections were
needed for the destination's `apiDefaultCandidate.id`, provider Markdown
normalization, independent bounded provider sessions during concurrent review,
and the distinction between an internal source-resource ID and its immutable
provider UUID. Core mutations were not repeated to correct the first two
read-only assertions. The final application probe reran with new reserved
synthetic identities after the fixture corrections. No product code was changed
to make these assertions pass.

Both disposable PostgreSQL runs used local-only containers and the full
checked-in migration chain. Rows were reset and containers removed after the
complete recovery probes, including the fresh-process crash test. No shared or
production data was used. Physical mobile devices, live hosted Neon principals,
deployed transport journeys, multiple identities/workspaces and representative
capacity are not covered by these local tests.

## Remaining gate and consumers

The approved compatible-project/Triage/changed-default fixtures subsequently
ran in the [dated follow-up](./linear-destination-conformance-2026-10-10.md).
They verify targeted project permission, Triage routing and explicit Todo, but
ordinary omitted-status creation enters the configured Todo instead of the v1
documented Backlog candidate. This newly observed mismatch blocks enabled
destination disclosure until a verified new contract exists. The follow-up also
records bounded subscriber/Inbox checkpoints and workflow side effects.

LIN-08 remains open for real create-permission loss after review, independent
connections and multiple workspace identities, broader notification/workflow
effects, and the final manifest/ship verdict.
Initial escalation denial before any create grant also remains distinct from
the verified post-upgrade cancellation case. The maintainer approved the
disposable fixtures, and the original team's settings/membership remained
unchanged. A second isolated workspace/user has been promised but is not yet
identified or authenticated.

LIN-09 must consume the verified destination/permission contract through a new
enabled response version rather than changing inert v1 semantics. LIN-10 must
implement an independently gated protocol and exact resolver, retain the durable
no-redispatch hold and validate current principal, entitlement, grant, selected
scope and catalog before I/O. A digest or this document cannot install that
driver. LIN-11/LIN-12 still require independent lifecycle, hosted and rollout
verification. The integrations roadmap #193 and Linear epic #660 must retain
these open gates rather than report a deployed connector.

The [2026-10-11 identity follow-up](./linear-identity-conformance-2026-10-11.md)
subsequently verifies a same-workspace issue move and a shared multi-team project
using the approved disposable fixtures. It creates no new issues, restores both
associations and preserves the distinction between conservative filtered metadata
failure and authoritative source deletion/access loss. It does not satisfy the
independent-user/workspace or hosted-journey gates above.
