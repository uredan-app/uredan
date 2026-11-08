# Account data export UX impact

Reviewed 2026-11-03 for GitHub issue #23 (export half).

## User outcome and frequency

An owner downloads one portable, machine-readable copy of the planner data
Uredan stores for them, so they can keep an archive, move to another tool, or
exercise the access and portability rights the privacy notice already
describes. The expected frequency is rare: a few times a year, before account
deletion, or after a privacy request. Success means a single JSON file with a
documented schema version lands in the browser's downloads without changing
any planner data.

The same owner-scoped document is available to an authorized MCP client as
`account_export_v1`, so an assistant the owner has already granted
`tasks:read` and `preferences:read` can produce the same archive.

## Existing journey and regression surface

- Current journey: Settings -> Account shows **Sign out** and a separated
  **Delete account** zone with a destructive confirmation dialog. There is no
  way to obtain a copy of the data; the privacy notice tells owners to contact
  support for "another privacy request".
- Settings navigation, the Account section heading, Sign out, and the delete
  dialog (focus trap, `Keep account`, `Delete permanently`, error copy) must
  remain unchanged.
- Expired trials and subscriptions make the planner read-only. Export must
  remain available in that state because portability does not depend on a
  paid entitlement.
- Mock auth keeps planner tasks in the browser's offline replica and the
  server returns empty task collections; the mock export follows the same
  contract and is schema-valid with empty collections.

## Current pattern evidence

- Remember The Milk: Settings -> Account settings -> Export offers a direct
  **Download Export** JSON file described as the full backup for archiving or
  moving to another service; no email hand-off
  ([help](https://rememberthemilk.com/help/answer/accounts-backup), reviewed
  2026-11-03).
- Todoist: Settings -> Backups lists downloadable ZIP backups for paid plans on
  web and desktop only; a full personal-data export is requested from support
  and delivered by an expiring emailed link
  ([help](https://www.todoist.com/help/articles/download-or-restore-backups-in-todoist-ywaJeQbN),
  reviewed 2026-11-03).
- TickTick: Settings -> Account -> Backup & Import -> **Generate Backup**
  downloads a CSV from the web app (third-party guides only; the official help
  centre was not reachable from the review environment).

Shared pattern: export lives inside account settings next to other account
administration, is a single explicit button, produces a download rather than a
modal flow, and is unavailable on no primary planning surface. Uredan's dataset
is small enough for a synchronous response, so the support-ticket and emailed
link patterns add delay without a benefit.

## Options and rejected alternatives

1. **Inline button in Settings -> Account (chosen).** One click downloads the
   file. Pending, success, rate-limit, and error states render inline under the
   button. No new destination, modal, or recurring step.
2. Plain `<a href download>` link. Rejected: a failed or rate-limited response
   would download an error body or navigate away, so the owner gets no
   recoverable inline error.
3. A confirmation dialog before downloading. Rejected: export is read-only and
   non-destructive; ADR 0007 reserves modals for irreversible or externally
   interruptive decisions.
4. Emailed or asynchronous archive. Rejected for the MVP: adds a background
   job, email delivery, and link expiry for a dataset that fits a single
   response. Revisit only if exports exceed the synchronous budget.
5. A new top-level Settings section ("Data & privacy"). Rejected: adds a
   destination for one rare action; Account already holds the related
   deletion action.
6. Treating export as an account-administration MCP exemption. Rejected: the
   document is owner user data already readable through `tasks:read` and
   `preferences:read`, so ADR 0012 requires browser/MCP parity rather than an
   exemption (see `docs/mcp.md`).

## Recommended integration and before/after steps

Settings -> Account gains an **Export your data** block between Sign out and
the Delete account zone:

- Heading, one sentence describing contents (tasks, Lists, labels, statuses,
  planning preferences, and subscription status as JSON) and exclusions
  (sign-in credentials, connected-account tokens, payment details, and
  attachment file contents).
- An outline **Download data export** button with a download icon.

Before: obtaining data required contacting support (out-of-product). After:
Settings -> Account -> Download data export = one action. The standard
planning flow gains zero steps. Delete account gains no new step; the copy
mentions that the owner can export first, without blocking deletion.

## State, responsive, accessibility, and data contract

- Entry/completion: clicking the button sends `GET /api/account/export`. On
  success the browser saves `uredan-export-YYYY-MM-DD.json` (filename from
  `Content-Disposition`) and an inline polite status reads "Export downloaded."
  Focus stays on the button.
- Loading: the button is disabled with `aria-busy` and reads "Preparing
  export…"; repeated activation is ignored.
- Rate limited (429): inline error "Too many exports were requested. Try again
  in N minutes." derived from `Retry-After`; the button re-enables.
- Error/offline: inline `InlineError` with the server message or "The export
  could not be prepared. Try again."; no partial file is saved.
- Read-only access: export is enabled and identical; the document records the
  read-only entitlement state.
- Empty: a new owner still receives a valid document with empty collections.
- Disabled: only while pending. Destructive/rollback: not applicable — export
  never mutates planner data and does not run rollover.
- Keyboard: native button, Enter/Space, visible focus ring; status and errors
  are announced through `role="status"` / `role="alert"`.
- Touch and 375 px: the block stacks; the button wraps to full available width
  without horizontal scroll. Reduced motion: no animation is added.
- Data contract: the server derives the owner from the validated session (or
  verified MCP grant), reads every table with an explicit owner predicate, and
  emits `format: "uredan.account-export"` with `schemaVersion: 1`. Secrets,
  provider credentials, payment identifiers, push-subscription keys, internal
  sync revisions, and blob paths are never selected. The format is documented
  in `docs/account-data-export.md`.

## Verification plan

- Unit: application capability scope checks, strict output schema, secret
  exclusion, read-only access, and a format-stability snapshot.
- Route: authentication, rate-limit 429 with `Retry-After`, read-only owner,
  `Content-Disposition`, `no-store`, and owner derivation from the session.
- PostgreSQL integration: two owners with overlapping data; each export
  contains only its own rows and never another owner's IDs.
- MCP: the tool is registered with both required scopes and missing scopes are
  denied.
- Playwright: Settings -> Account downloads a schema-valid file under mock auth;
  existing Sign out and Delete account controls remain present.
- Manual: desktop and 375 px rendering, keyboard-only activation, and the
  delete dialog regression path.

## Pending device work before account deletion — 2026-11-08

### User outcome and frequency

An owner who rarely deletes an account must not lose unsynchronized device
changes if the server later refuses deletion. The existing confirmation is
the insertion point; ordinary capture/planning and fully synced deletion gain
zero steps.

### Existing journey and regression surface

Settings → Account → Delete my account → Delete permanently currently passes
`discardPending: true` to the replica session-end transaction. That can erase
device-only outbox/conflict records before any server request. The same
transaction already supports blocking without modifying records, as used by
ordinary sign-out. Revalidate [ADR 0010](../adr/0010-offline-first-task-storage-and-synchronization.md):
sign-out/account deletion check pending work, and a data-free fence protects
the later clear from other tabs. Preserve that fence and existing verified
session recovery for synced data after a server failure.

### Current pattern evidence and options

The accepted [sync queue recovery research](./sync-queue-recovery-ux.md)
and current `PlannerSyncConflictDialog`, `PlannerSyncNotice`, shared
`SyncStatus`, and `OfflineCaptureStatus` match this exact recovery pattern.
Planner exposes Review/Review queued changes, Retry sync, attempted changes,
and explicit conflict decisions. Offline capture exposes Retry and Copy for
the captured title. Those controls were checked in current code and tests;
copying a title is not a complete archive of an arbitrary pending note/edit.
Additional competitor research would not change this narrow repair of an
accepted transaction boundary.

Choose the existing transactional `discardPending: false` check and an inline
error inside the existing confirmation. Reject another modal, automatic
discard, automatic export, or reconstructing records after an uncertain
deletion. A server export contains server-held records and cannot back up
unsynced changes on this device. Copying by itself does not resolve a queue;
the owner must synchronize or explicitly resolve the retained work before
deletion can proceed.

### Integration, states, and accessibility

If blocked, preserve every IndexedDB record and the active session. Send no
DELETE, install no fence, run no cleared-replica recovery, and do not navigate.
An `InlineError` points to Planner or Offline capture to sync, review, or copy
the work. Keep account closes the existing dialog and returns focus to Delete
my account; Delete permanently remains available for a later retry. With no
pending work, retain the clear/fence-before-network sequence, disabled pending
controls, success navigation, and server-failure recovery.

The existing Base UI dialog, native buttons, semantic alert, Figtree/Stone
tokens, logo, and motion policy remain appropriate. Desktop, 375 px, keyboard,
touch, reduced motion, and read-only paths use the same dialog; pending work
blocks even in read-only/offline states. Empty/synced replicas continue through
the existing flow. No new shared component, canonical capability, Auth
provider, server operation, credential, schema, or recovery policy is added.

### Whole-journey verification

Exercise Settings → Account → confirmation with actual ReplicaDatabase/session
logic backed by fake-indexeddb: outbox-only and conflict-only fixtures must
survive byte-for-byte, without DELETE, navigation, fence, or recovery. Verify
cancellation focus return, synced clear/fence before DELETE, success navigation,
and verified recovery after a definite server rejection. Run the existing
replica-session, sync Review and offline-capture tests/stories as adjacent
coverage; check the rendered blocked dialog at desktop/375 px when practical.
Mocked provider responses and in-process IndexedDB tests do not prove hosted
account deletion. A separate Chromium check against the local mock app seeded
synthetic pending records in native IndexedDB, opened the actual Settings
dialog by keyboard, and confirmed unchanged records, no DELETE, no horizontal
overflow, and cancellation focus return at 1280 px and 375 px. Both rendered
screenshots were inspected. The UIER boundary was stubbed; no external feedback
or account mutation was sent. This native fixture proves the local block, not
hosted Auth/provider deletion.

## Account deletion boundary proof (2026-11-08)

### User outcome and frequency

The owner can export before the existing, rare account deletion action and gets
a success result only after the identity provider confirms deletion. ADR 0053
removes billing and cancellation from this journey; retained v1 subscription
export fields are historical records, not a payment dependency.

### Existing journey and current pattern evidence

Revalidated the accepted Account pattern above and the account-cleanup brief in
[Linear research](./linear-integration-ux.md#linear-account-deletion-cleanup-ux-impact-2026-10-09)
against Settings, the account route, Auth proxy, attachment outbox and tests.
The current journey is Settings -> Account -> Delete my account -> Delete
permanently; Keep account cancels and returns focus to the initiating control.
The generic Auth proxy also exposes provider deletion endpoints that skip the
canonical cleanup. The unused Auth client deletion method targets that bypass.
This is a boundary repair of the accepted workflow, so another product's UI
would not change the integration decision. Local mock deletion cannot prove
Neon or database behavior.

### Options and recommended integration

Keep deletion in the existing Account confirmation and canonical DELETE route.
Reject proxying provider delete-user (including verification callbacks) or
admin/remove-user: those cannot perform Uredan's owner/session validation and
cleanup. Remove the unused browser Auth shortcut. Keep the private server
provider call, and require its explicit completed-deletion acknowledgement; an
HTTP 200 that only sends verification mail is not completion. The
[provider's deletion contract](https://github.com/better-auth/better-auth/blob/main/packages/better-auth/src/api/routes/update-user.ts)
distinguishes those outcomes (reviewed 2026-11-08).

### State, responsive, accessibility and data contract

The ordinary Planner and Account flows gain zero steps. The existing dialog,
keyboard focus, touch targets, 375 px layout, pending lock, reduced motion,
error and online-recovery behavior stay unchanged; brand guide, UI guide,
logo assets and tokens remain applicable. There is no new shared component.
Export remains a read with loading, empty, error and read-only coverage above.
Deletion has no Undo. Missing/changed sessions, invalid input and foreign
origins stop before cleanup. A local cleanup failure stops before Auth deletion
and releases the fence. An Auth rejection preserves the identity and canonical
planner records; provider connections may already have been removed and must
be reconnected. Prepared attachment cleanup is not drainable while the profile
still exists. If Auth commits but its response is lost, deletion is unconfirmed
and cannot be described as a rollback; the existing online recovery message
applies. After identity deletion the durable attachment outbox survives for
retry. A second signed-in attempt safely repeats cleanup.

### Whole-journey verification plan

Prove blocked proxy deletion never contacts upstream, while canonical server
deletion does. Cover rejected, malformed, verification-only and confirmed Auth
responses; inject account-route Auth failure and retry, plus authentication,
origin and session-token failures. In disposable PostgreSQL apply the actual
migration chain, seed two owners, remove one synthetic Auth row and verify
profile, tasks, legacy subscription and related product rows cascade while
the other owner survives. Inject a database deletion failure and verify
transaction rollback and safe retry. Verify the attachment cleanup outbox
survives successful identity deletion and remains dormant on failure. Hosted
Neon/Google proof remains a separate acceptance step with an explicitly chosen
disposable identity; no customer or operator account is a test fixture.

### Supported management adapter amendment

The isolated 2026-11-08 hosted run proved export and failure preservation but
found provider self-service DELETE unavailable (404). ADR 0054 accepts a
server-only, exact-project/branch management adapter to complete the same
confirmed Account journey. Preflight configuration, endpoint binding and a
fresh provider session before removing any connections; revalidate the same
owner/session before deleting identity. A session older than 24 hours uses the
existing inline error with a sign-out/Google-sign-in instruction. Missing
configuration or provider failure uses the existing inline retry/support
message. No controls, standard-flow steps, modal, focus transition, token or
Storybook primitive change. Preserve desktop, keyboard, touch, narrow viewport,
read-only, pending, cancellation and online-recovery behavior above. The live
acceptance rerun must prove canonical 204, session rejection, cascade readback,
an unaffected control owner and exact-fixture teardown with no provider config
change or production data.

### Pending device work guard (2026-11-08)

Revalidation of ADR 0010 and the existing sign-out journey found account
deletion explicitly discarded pending outbox/conflict records before its
network request. A later Auth failure could therefore lose device-only work.
Use the same transactional pending-work check as ordinary sign-out, with
`discardPending: false`. If blocked, retain every IndexedDB record and the
active session; do not purge, fence, send DELETE, recover a cleared replica or
navigate. The existing confirmation displays one actionable inline error:
open Planner or Offline capture to sync, review or copy saved device changes
before deletion. Keep account still closes and returns focus normally.

This is a narrow safety repair of the accepted local-session boundary. A new
warning modal or backup/recreation flow is rejected: neither is needed to stop
before destruction, and recreating data after an uncertain deletion would be
unsafe. Synced deletion retains its existing clear/fence-before-network order,
zero additional steps, pending lock and success navigation. Definite server
failure restores only server-backed data through the existing verified session
recovery. Keyboard, touch, 375 px, reduced-motion, read-only and focus behavior
reuse the same dialog and InlineError. Component interaction tests must use a
real IndexedDB outbox/conflict fixture, prove blocked data survives and no
DELETE occurs, then cover synced success and existing failure recovery.
