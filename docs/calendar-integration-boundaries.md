# Calendar integration orchestration and provider boundaries

This document records the `origin/main` contract inspected before issue 285's
behavior-preserving extraction. It is an implementation map, not a new product
decision. [ADR 0027](./adr/0027-read-only-calendar-integrations.md) remains the
authority for product, ownership, privacy, synchronization, and rollout rules.

## Compatibility surface and call sites

`apps/app/src/lib/calendar-integration-service.ts` remains the compatibility
facade. Existing consumers continue to import the same factory, helpers, error,
and public types.

| Consumer                                                                             | Facade calls                                                                                                                              | Observable side effects                                                                                                                                             |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/app/src/app/settings/settings-page.tsx`                                        | `getCalendarAccountsState` / `accounts`                                                                                                   | Reads owner-scoped connections, calendars, health, and projection epoch.                                                                                            |
| `apps/app/src/app/api/integrations/calendar/accounts/route.ts`                       | `accounts`                                                                                                                                | Returns the no-store Settings projection.                                                                                                                           |
| `apps/app/src/app/api/integrations/calendar/google/connect/route.ts`                 | `beginAuthorization`                                                                                                                      | Persists an owner/session-bound OAuth transaction before redirecting.                                                                                               |
| `apps/app/src/app/api/integrations/calendar/accounts/[accountId]/reconnect/route.ts` | `beginAuthorization`                                                                                                                      | Persists a subject-bound reconnect transaction.                                                                                                                     |
| `apps/app/src/app/api/integrations/calendar/google/callback/route.ts`                | `completeAuthorization`                                                                                                                   | Consumes the OAuth transaction, validates identity/scopes, discovers calendars, confirms one connection, and schedules selected calendars.                          |
| `apps/app/src/app/api/integrations/calendar/accounts/[accountId]/calendars/route.ts` | `selectCalendar`, `updateCalendarPreferences`                                                                                             | Atomically changes one owner/connection calendar selection or presentation override; deselection stops only matching watches.                                       |
| `apps/app/src/app/api/integrations/calendar/accounts/[accountId]/retry/route.ts`     | `retryConnection`                                                                                                                         | Marks the selected calendars of one connection due without a provider request.                                                                                      |
| `apps/app/src/app/api/integrations/calendar/accounts/[accountId]/route.ts`           | `disconnect`                                                                                                                              | Quarantines the subject, attempts connection-scoped watch stop and grant revocation, then purges the local connection.                                              |
| `apps/app/src/app/api/integrations/calendar/google/notifications/route.ts`           | `notification`                                                                                                                            | Validates a bodyless content-free Google hint and marks exactly one selected source due.                                                                            |
| `apps/app/src/app/api/cron/sync-calendar-integrations/route.ts`                      | `rediscoverConnections`, `syncDue`, `renewWatches`, `maintenance`, `operationalHealth`, `keyRetirement`                                   | Claims bounded work, refreshes provider access, persists observations/cohorts and watches, prunes retention, rotates keys, and emits aggregate content-free health. |
| `apps/app/src/app/api/account/route.ts`                                              | `beginCalendarConnectionsForAccountDeletion`, `revokeCalendarConnectionsForAccountDeletion`, `clearCalendarConnectionsForAccountDeletion` | Acquires one owner deletion claim, quarantines subjects, settles bounded remote cleanup, purges locally, and clears only a failed request's claim.                  |

The factory still returns these 17 methods: `accounts`, `accountDeletion`,
`beginAccountDeletion`, `clearAccountDeletion`, `beginAuthorization`,
`completeAuthorization`, `disconnect`, `keyRetirement`, `maintenance`,
`notification`, `operationalHealth`, `rediscoverConnections`, `renewWatches`,
`retryConnection`, `selectCalendar`, `updateCalendarPreferences`, and
`syncDue`.

## Stable inputs, errors, and bounds

The facade accepts explicit injection for the lifecycle repository, key-rotation
repository, neutral `CalendarProviderAdapter`, compatibility Google transport
overrides, clock, environment/configuration, owner access lookup,
account-deletion remote budget, and bounded authorization/watch failure
reporters. Tests use deterministic repository ports and provider transports;
the Google adapter and production defaults are composed only in the facade.

`CalendarIntegrationServiceError` codes and route mappings remain stable:

| Code               | HTTP | Public route meaning                                                 |
| ------------------ | ---: | -------------------------------------------------------------------- |
| `invalid_request`  |  400 | Invalid bounded input or notification.                               |
| `read_only`        |  403 | The current planner entitlement cannot mutate integration state.     |
| `not_found`        |  404 | The owner-scoped account or calendar does not exist.                 |
| `conflict`         |  409 | State changed, quarantine failed, or local cleanup could not commit. |
| `nothing_to_retry` |  409 | The account has no enabled calendar.                                 |
| `selection_limit`  |  409 | The owner-wide 100-calendar selection cap was reached.               |
| `unavailable`      |  503 | The platform/provider/configuration gate is unavailable.             |

`GoogleCalendarProviderError` retains `invalid_configuration`, `invalid_grant`,
`invalid_identity`, `missing_scope`, `provider_response`, `rate_limited`, and
`sync_token_gone`. The Google adapter maps that class to the neutral
`CalendarProviderErrorCode` allowlist. Orchestration sees only classified codes
or `unexpected`; it never imports the Google error class or reports raw provider
messages.

The extraction preserves these operational limits:

| Boundary                                                  |                                   Limit |
| --------------------------------------------------------- | --------------------------------------: |
| OAuth transaction lifetime                                |                              10 minutes |
| Healthy sync and discovery interval                       |                              15 minutes |
| Transient failures before opening one source circuit      |                                       5 |
| Half-open circuit retry                                   |                                  1 hour |
| Service event requests per claim, including one 410 reset |                                       3 |
| Provider items per claim                                  |                                   7,500 |
| Google event items per response page                      |                                   2,500 |
| Google CalendarList pages / accepted calendars            |                               4 / 1,000 |
| Provider request timeout                                  | 4 seconds (validated range 1–30,000 ms) |
| Provider JSON response                                    |                                  10 MiB |
| Watch lifetime / renewal lead                             |                          6 days / 1 day |
| Accepted watch TTL range                                  |                       60 seconds–7 days |
| Account-deletion remote cleanup                           |                   10 seconds, 4 workers |
| Cancellation tombstone retention                          |                                  7 days |
| Route form/JSON body                                      |                             4,096 bytes |
| Owner connections / selected calendars                    |                                25 / 100 |

An incremental response with no changes across all pages confirms the active
cohort in place after Google returns the final sync token. Projection reads and
the 30-day content retention cutoff use the selected source's last successful
confirmation. Cancellation tombstones keep their own expiration. Changes and
full refreshes publish a shadow cohort only after the final page succeeds.

## Extracted modules

The compatibility facade composes these provider-neutral orchestration modules:

- `settings-orchestrator.ts`: Settings projection, calendar selection,
  presentation preferences, and one-connection retry;
- `authorization-orchestrator.ts`: owner/session-bound OAuth transaction and
  immutable-subject connection confirmation;
- `connection-lifecycle-orchestrator.ts`: quarantine-first disconnect,
  revocation, and account-deletion cleanup;
- `sync-orchestrator.ts`: discovery claims, pagination/cohort/reset handling,
  retry/circuit transitions, watch renewal, and notification scheduling;
- `maintenance-orchestrator.ts`: retention, credential rotation, retirement
  evidence, and aggregate operational health; and
- `provider-access.ts`: the injected refresh-token-to-access-token seam shared
  by Settings cleanup and synchronization; and
- `provider-contracts.ts`: neutral authorization, identity, token, calendar,
  event-page, watch, notification, and error-classification contracts.

`google-provider-adapter.ts` is the provider-selection/default-composition
boundary. It maps Google access roles to neutral access levels, owns live/mock
configuration, OAuth URL and PKCE construction, mock fixtures, required refresh
and sync-token checks, webhook configuration and header parsing, and
`GoogleCalendarProviderError` classification. Authorization, lifecycle, and
sync orchestration do not import Google transport modules.

`apps/app/src/lib/google-calendar-provider.ts` is also a compatibility facade.
Its implementation is separated into `contracts`, bounded shared `transport`,
`oauth-client`, `calendar-transport`, pure `event-normalization`, and
`watch-transport` modules. Network code accepts an injected fetch function;
normalization and notification validation require no orchestration repository.

Tests mirror those boundaries: service authorization, service
settings/lifecycle, service sync/watch, Google OAuth/token, Google calendar and
event normalization, and Google watch/notification suites share deterministic
test-support ports without sharing mutable production state.

## Security and connection-scoping invariants

The extraction does not change these constraints:

- OAuth state, session binding, nonce, PKCE, exact read-only scopes, ID-token
  signature/audience/issuer/expiry checks, verified email, and access-token
  binding remain mandatory.
- Provider identity is the immutable issuer/subject. HMAC candidates support
  key rotation; email remains display metadata. Reconnect cannot replace a
  connection with another subject.
- Refresh credentials, granted scopes, calendars, cursors, claims, watches,
  health, retry, quarantine, disconnect, and cleanup stay scoped to one
  connection. A failure transition receives the claimed owner, connection, and
  calendar hash, so it cannot stale a sibling account.
- Canonical event observations retain exact calendar/event/recurrence identity.
  Normalization preserves Busy/Free, private-event redaction, declined and
  working-location removals, date-only all-day values, bounded presentation
  text, and validated Google event links.
- Watch creation validates channel identity and the exact Google resource URI.
  Notifications are bodyless and compare channel, token, resource ID, resource
  URI, state, and message number before scheduling work.
- Disconnect and account deletion quarantine before remote revocation and
  always settle started remote workers before releasing local uniqueness.
- Logs and reporter payloads exclude OAuth codes, credentials, provider IDs,
  event content, URLs, headers, and raw payloads. Cron output is aggregate and
  content-free.

## Future provider boundary

A future accepted provider belongs in its own sibling transport and adapter
under `apps/app/src/lib/`. It implements `CalendarProviderAdapter` and is chosen
at the facade's provider-selection/configuration boundary; authorization,
identity/token transport, calendar/event response parsing, normalization,
provider error mapping, watch configuration, and notification header parsing
remain inside that adapter. The orchestration modules continue to consume only
the neutral contract. A future adapter must not add provider details to
`packages/application/src/calendar/*`: authenticated event queries/actions,
owner predicates, task/event separation, projection windows, and browser/MCP
parity remain provider-neutral there.

Adding an adapter is not authorized by this refactor. It still requires the
provider decision and conformance evidence required by ADR 0027, including
multiple independent accounts, exact resource identity, connection-scoped
failure/cleanup, least privilege, bounded transport, and rollback. The existing
database repository compatibility entrypoint remains an injected port; its
internal split is deliberately outside issue 285.

## Zero product-flow delta and verification surface

No route, method name, schema, capability ID, permission, flag, UI state, or
database contract changes in this extraction. Verification must retain the
existing Settings connect/reconnect/select/retry/disconnect paths, callback
replay and wrong-account behavior, minute cron synchronization, 410 reset,
multi-account isolation, notification validation, revocation uncertainty, and
account-deletion fencing, plus the unchanged Planner event projection tests.
