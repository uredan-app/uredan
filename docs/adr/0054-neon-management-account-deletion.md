# ADR 0054: Bound Neon management access for account deletion

- Status: Proposed — awaiting explicit recovery-rule decision
- Date: 2026-11-08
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

## Blocking recovery-contract decision

The proposed production project-scoped key has provider-side Editor authority
over branches, roles and restore operations. Standing access to those
operations conflicts with ADR 0045's no-standing-access-between-drills rule
and the repository recovery-isolation contract. An application endpoint
allowlist does not restrict the credential's provider-side authority. This ADR
does not authorize an exception or weaken either existing rule.

Draft PR #763 remains unmerged pending an explicit owner decision or a
genuinely narrower supported Auth credential. Both newly created purpose keys
were revoked after testing, and all four new Production/Preview key and
project-ID environment entries were removed. Neither key is currently
configured. Production identity and planner data were never mutated.

## Proposed design

Use a narrowly allowlisted server-only management adapter inside the existing
account-administration journey. Browser requests still require same-origin,
rate limiting, a validated owner/session-bound intent and a deletion fence.
There is no assistant deletion tool and no new product flow.

If the recovery-contract decision permits this design, provision a dedicated
project-scoped organization API key for production and a different dedicated
key for the synthetic nonproduction project. Neither would be
the CI preview-cleanup key. Project-scoped keys have Editor authority over one
project, which is broader than user deletion; Neon offers no requestable
branch/Auth-management-only credential. This broader provider authority is an
unaccepted tradeoff. Separate projects, isolated secrets and an exact adapter
endpoint allowlist limit application use but do not remove that provider-side
authority. All other management credentials remain CI-only.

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

## Consequences if accepted

Self-service deletion would no longer depend on an unavailable provider endpoint.
Portability stays on the existing browser/MCP application capability. Local
cleanup still precedes identity deletion, and database cascades plus the
attachment outbox remain unchanged. No schema change is required. Missing or
mismatched configuration stops before local cleanup. Auth or management
failure preserves canonical planner data when deletion was rejected; already
revoked connections are not rolled back.

Rotation creates a replacement scoped key, updates only its matching Vercel
environment, validates the adapter, then revokes the old key. On exposure,
revoke first. An application revert is compatible but can restore the provider
404 failure; prefer a forward fix. Revoke a scoped key if the feature is
retired. The dedicated management keys must never become a generic proxy,
provider administration surface, or general automation credential.

Primary evidence, reviewed 2026-11-08:
[Neon API key scope](https://neon.com/docs/manage/api-keys),
[project-scoped key creation](https://neon.com/docs/reference/api/organizations/create-org-api-key),
[Auth user deletion](https://neon.com/docs/reference/api/auth/delete-branch-neon-auth-user),
[requestable branch credential scopes](https://neon.com/docs/reference/api/credentials/create-credential),
[provider self-service limitation](https://github.com/neondatabase/neon-js/issues/33).
