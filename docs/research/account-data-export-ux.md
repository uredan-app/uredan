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
