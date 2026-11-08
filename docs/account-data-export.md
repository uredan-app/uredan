# Account data export

Owners can download a portable copy of the planner data Uredan stores for them
from **Settings -> Account -> Download data export**. An MCP client with both
`tasks:read` and `preferences:read` can request the same document with
`account_export_v1`. Both adapters call the `account.export_v1` application
capability; see [mcp.md](./mcp.md#account-data-export) for the parity decision
and [the UX brief](./research/account-data-export-ux.md) for the interaction.

## Contract

| Property      | Value                                                                                  |
| ------------- | -------------------------------------------------------------------------------------- |
| Format        | JSON, UTF-8, `format: "uredan.account-export"`                                         |
| Version       | `schemaVersion: 1`; a breaking change adds version 2 and a new capability and tool     |
| Browser route | `GET /api/account/export`, same-origin fetch only, `Cache-Control: no-store`           |
| Filename      | `uredan-export-YYYY-MM-DD.json` (UTC date of `exportedAt`)                             |
| MCP tool      | `account_export_v1`, scopes `tasks:read` + `preferences:read`, empty input             |
| Rate limit    | Five exports per owner per hour, shared by the browser route and the MCP tool          |
| Access        | Any signed-in owner, including offline recovery states                                 |
| Authority     | Owner from the validated session or MCP grant only; every query has an owner predicate |

The schema is the strict `accountExportOutputSchemaV1` in
`packages/application/src/account-export/schemas.ts`. A golden document in
`packages/application/tests/fixtures/account-export-v1.json` fails tests when
version 1 drifts. Additive fields still require a new schema version because
every object is strict.

## Document shape

Top-level keys appear in this order:

| Key                     | Contents                                                                                                                                                                      |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `format`                | Always `uredan.account-export`.                                                                                                                                               |
| `schemaVersion`         | Always `1` for this version.                                                                                                                                                  |
| `exportedAt`            | ISO 8601 timestamp of the snapshot.                                                                                                                                           |
| `access`                | `canWrite`, `entitlementState`, `entitlementReason`, `expiresAt` at export time.                                                                                              |
| `profile`               | Timezone, locale, color mode, visual theme, working hours, planning increment, daily capacity, automatic duration, last weekly review week, legacy trial timestamps, created. |
| `subscription` (legacy) | `plan`, provider `status`, `currentPeriodEnd`, `cancelAtPeriodEnd`, `pastDueSince`, or `null`.                                                                                |
| `dailyPlanningSessions` | Guided-planning ritual progress per local date: `currentStep`, `completedAt`.                                                                                                 |
| `lists`                 | Lists with icon, color, parent List, sibling `position`, archive time, and any uploaded custom icon as base64.                                                                |
| `labels`                | Labels with optional owning List, color, icon, `position`, archive time, and custom icon.                                                                                     |
| `statusCatalogs`        | Global and per-List status catalogs with their ordered statuses.                                                                                                              |
| `savedViews`            | Saved views with their stored definition and `position`.                                                                                                                      |
| `recurrenceSeries`      | Recurrence rules, task templates, anchor kind, timezone, and skipped `exceptionDates`.                                                                                        |
| `tasks`                 | Every task, including completed and trashed tasks (see below).                                                                                                                |

Each task carries its title, notes, priority, `placement` (`braindump`, a
`date`, or a Monday `backlog` week), planned and start minutes, due date and
time, `statusId`, `labelIds`, `completedAt`, `rolloverCount`, `trashedAt`,
created and updated times, recurrence membership, checklist items (with any
linked task), reminders, attachment metadata, assistant work sessions, and
`sources` provenance.

Ordering is exported as one-based positions rather than internal sort keys:

- `placementPosition` is the order inside the task's placement (one day, one
  backlog week, or Braindump). Trashed tasks have `null`.
- `listPosition` is the order inside the task's List, or among tasks without a
  List. Trashed tasks have `null`.
- List (among siblings), label (within its List), saved-view, and checklist
  `position` values are one-based and follow the order the app shows. Status
  `position` is the stored zero-based order inside its catalog.

Task `sources` describe provenance without provider authority:

- `calendar_event`: the copied Google Calendar event link, if any.
- `external_work`: the GitHub repository, item number, kind, title, link, and
  link state.
- `integration_source`: the provider (for example Gmail or Linear), resource
  type, link state, and link timestamps. Provider message and issue identifiers
  are not exported in version 1.

IDs are opaque UUIDs that relate records inside one document. They grant no
access on their own: every Uredan read still requires the owner's session or
MCP grant.

## Never exported

The persistence adapter selects an explicit column allowlist, and the strict
schema rejects any extra field, so an accidental addition fails closed with
"The export could not be prepared" instead of leaking. The export never
contains:

- the owner's internal user ID, sign-in identity, or session data;
- OAuth, MCP, Calendar, Gmail, GitHub, Linear, or Azure DevOps credentials,
  grants, connection records, scopes, or OAuth transactions;
- Stripe customer or subscription identifiers, billing events, or payment
  details (Uredan never stores card numbers);
- browser push endpoints and keys;
- attachment storage paths or file contents (download files from task
  details);
- external calendar event projections, provider observations, webhook
  deliveries, draft commands or receipts, import staging, sync revisions,
  mutation receipts, rate-limit records, and MCP audit events.

## Behavior

Export is a pure read. It runs in one read-only, repeatable-read transaction,
does not run rollover or reminder reconciliation, and does not change any
planner data. Dates in task placement are the persisted values, so an
incomplete task from an earlier day keeps that date until the planner's next
rollover moves it.

Under mock auth (`UREDAN_AUTH_MODE=mock`), planner tasks live in the browser's
offline replica, so the mock route returns a schema-valid document with mock
preferences and empty collections, matching the other mock routes.

## Limitations

- An account export includes server-held records, not unsynchronized changes
  waiting in this device's outbox or conflict review. Account deletion blocks
  while those device changes remain, preserving local records and sending no
  deletion request. Open Planner's sync Review to retry or explicitly resolve
  pending changes; Offline capture also offers Retry and Copy for captured
  titles. Copying alone does not resolve the queue, and a title copy does not
  include every pending edit or note. See the
  [pending-work UX brief](./research/account-data-export-ux.md#pending-device-work-before-account-deletion--2026-11-08).
- Account deletion does not recall an export file already saved to a device.
- Deleted data remains in the database provider's point-in-time restore
  history until that window passes; see
  [backup deletion limits](./recovery.md#backup-deletion-limits).
- The MCP transport caps one tool result at 8 MiB of serialized text. A larger
  export fails closed through `account_export_v1` with "The account export is
  temporarily unavailable"; the browser route has no such cap, so the owner can
  still download it from Settings.
- There is no import of this format yet. Version 1 is designed so a future
  import can map records by ID.
