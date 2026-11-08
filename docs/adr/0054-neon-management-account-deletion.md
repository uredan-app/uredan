# ADR 0054: Bound Neon management access for account deletion

- Status: Accepted
- Date: 2026-11-08
- Owner decision: 2026-11-08 — scoped-key exception explicitly approved
- Scope: the owner-requested account deletion outcome in issue #23
- Related: ADR 0012, ADR 0003, ADR 0045 and ADR 0053

## Context

A disposable hosted acceptance run confirmed that Managed Neon Auth's
session-authorized `delete-user` endpoint returns 404. The canonical Uredan
route preserved the test identity and planner data and released its fence.
Neon's supported branch-scoped management API can delete that identity; this
was verified during exact-fixture teardown. The provider currently exposes no
supported self-service-deletion enablement setting. Do not edit its managed
schema or use a personal CLI OAuth token in the application.

## Approved recovery-contract exception

The owner explicitly approved the scoped-key exception for tested automatic
account deletion on 2026-11-08. This amends ADR 0045 and the repository recovery
contract: one dedicated project-scoped Neon Editor key per environment may
remain in the app's matching server environment for owner-requested deletion.
Its provider-side branch, database-role and restore powers include recovery
branches within that project. There is standing production recovery
control-plane authority while the production key is configured, and compromise
could exceed identity deletion. An application endpoint allowlist does not
restrict the credential's provider-side authority.

The exception does not authorize actual restores, drill operations, broader
runtime administration or automated recovery. Those operations remain
human-only under `uredan-operations`; ephemeral read-only drill database roles
are still revoked at teardown. No application database/Auth URL or data-plane
route may reach a recovery branch. Separate production and synthetic
nonproduction projects and credentials remain mandatory. No other management
credential may be configured in application runtime. CI and human operations
retain their separately authorized credentials; actual recovery actions remain
human-only. Move to a narrower provider-supported Auth credential when one
becomes available.

The two initial purpose keys were revoked after testing, and all four new
Production/Preview key and project-ID environment entries were removed. They
remain retired. Fresh replacement provisioning requires review of this
contract and its exact scoped setup. Following that review, distinct fresh
Production and Preview keys were configured on 2026-11-08. Own-project access,
opposite-project denial, read-only production binding and the strict hosted
audit passed, with an independent readback. The initial synthetic proof
remains historical; no production identity or planner data was mutated during
testing or configuration readback. See the
[replacement rollout receipt](../account-deletion.md#replacement-credential-rollout--2026-11-08).

## Decision

Use a narrowly allowlisted server-only management adapter inside the existing
account-administration journey. Browser requests still require same-origin,
rate limiting, a validated owner/session-bound intent and a deletion fence.
There is no assistant deletion tool and no new product flow.

Provision a dedicated project-scoped organization API key for production and
a different dedicated key for the synthetic nonproduction project. Neither is
the CI preview-cleanup key. Project-scoped keys have Editor authority over one
project, which is broader than user deletion; Neon offers no requestable
branch/Auth-management-only credential. This broader provider authority is an
accepted tradeoff. Separate projects, isolated secrets and an exact adapter
endpoint allowlist limit application use but do not remove that provider-side
authority.

Before any local connection purge, the adapter must:

1. Fetch the current provider session without its cookie cache, match the
   already validated owner and session, and require a nonexpired session
   created within the last 24 hours. Missing creation metadata fails closed.
   A stale session gives an actionable sign-out/Google-sign-in message.
2. Derive the compute endpoint only from the configured Neon Auth URL. Require
   HTTPS and the expected provider hostname/path shape. Read that endpoint's
   metadata inside the configured project; match its ID, project and application database host (and the unpooled host when configured) to the current database configuration.
3. Read that exact branch's Auth details and require its base URL and database
   name to match the current application configuration. Preview uses the
   integration's per-deployment endpoint; never configure a shared Preview
   branch ID.

Only these management calls are allowed, against the constant
`https://console.neon.tech/api/v2` origin:

- `GET /projects/{configured-project}/endpoints/{configured-auth-endpoint}`;
- `GET /projects/{configured-project}/branches/{resolved-branch}/auth`;
- `DELETE /projects/{configured-project}/branches/{resolved-branch}/auth/users/{validated-owner}`.

Revalidate the same fresh provider session immediately before DELETE. No
caller-selected owner, API origin, project, branch or endpoint reaches this
adapter. Reject redirects and unexpected response shapes; bound request
execution. Only the provider's OpenAPI and live-verified DELETE 204 is completed deletion. Do not
retry a timed-out mutation blindly or interpret a 404 as success. An uncertain
response may follow committed deletion: keep the existing missing-profile
attachment-outbox recovery and never recreate an identity as rollback.

Keep the API key server-only, redact provider bodies/errors, require distinct
production/nonproduction secret digests in the hosted contract, and pin each
environment's project. The Vercel team owner owns provisioning, rotation and
revocation. Validate nonproduction with new disposable identities, including
another unaffected owner, before production provisioning or promotion.

## Credential lifecycle

The Vercel team owner records each dedicated key's name, ID, creation date,
exact project scope and next rotation date in the private operations record.
Neon project-scoped API keys do not expire automatically; do not claim a TTL
or rely on provider rotation. Rotate at least every 90 days, after a production
restore, on project/scope/secret-owner changes, or when the adapter is retired.
Retirement revokes without replacement. Suspected exposure requires immediate
revocation, inspection of branch/role/restore and Auth operations, and the
human incident/recovery procedure; do not wait for the scheduled rotation.

Provision only with an explicit `project_id`; reject unexpected project/name
readback. Verify own-project metadata access and opposite-project denial.
Store only the matching key/project-ID pair in the app's corresponding Vercel
scope, encrypted and privately readable for required digest comparison, never
in a client/public variable or in web/Storybook. Keep the provisioning
operator's CLI/OAuth credentials out of runtime. Redact provider responses and
erase transient tokens after secure storage and validation. A failed setup
revokes only its newly created key and removes only its newly added entries.

Rotation creates a replacement scoped key, validates scope, updates only its
matching Vercel environment, checks exact database/Auth binding and strict
hosted isolation, then revokes the old key and verifies it can no longer
authorize. The endpoint/session allowlist remains unchanged. Review hosted
recovery data-plane isolation independently: key scope checks cannot prove it,
and endpoint digests cannot prove absence of control-plane key authority.

## Consequences

Self-service deletion no longer depends on an unavailable provider endpoint.
Portability stays on the existing browser/MCP application capability. Local
cleanup still precedes identity deletion, and database cascades plus the
attachment outbox remain unchanged. No schema change is required. Missing or
mismatched configuration stops before local cleanup. Auth or management
failure preserves canonical planner data when deletion was rejected; already
revoked connections are not rolled back.

An application revert is compatible but can restore the provider 404 failure;
prefer a forward fix. The dedicated management keys must never become a generic proxy,
provider administration surface, or general automation credential.

Recovery evidence version remains `1`: no verifier measurement, field or
digest changes. Prior drills remain evidence of their measured integrity and
data-plane configuration isolation, not proof of restricted control-plane key
authority. This exception is a separately recorded threat-model decision.

Primary evidence, reviewed 2026-11-08:
[Neon API key scope](https://neon.com/docs/manage/api-keys),
[project-scoped key creation](https://neon.com/docs/reference/api/organizations/create-org-api-key),
[Auth user deletion](https://neon.com/docs/reference/api/auth/delete-branch-neon-auth-user),
[requestable branch credential scopes](https://neon.com/docs/reference/api/credentials/create-credential),
[provider self-service limitation](https://github.com/neondatabase/neon-js/issues/33).
