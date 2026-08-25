# ADR 0038: Read-only GitHub work sources

- Status: Accepted
- Date: 2026-08-20
- Amended: 2026-08-25
- Extends:
  [ADR 0010](./0010-offline-first-task-sync.md),
  [ADR 0012](./0012-mcp-first-application-access.md), and
  [ADR 0027](./0027-read-only-calendar-integrations.md)
- UX impact and implementation plan:
  [GitHub work sources plan](https://github.com/uredan-app/uredan/pull/344)

## Context

GitHub work currently has to be copied into Uredan before it can be planned.
That loses durable source identity and makes reviewing active repository work a
separate workflow. Automatic imports, a new GitHub destination, broad OAuth
scopes, or issue-tracker write-back would conflict with Uredan's quiet personal
planning model and with its browser/MCP application boundary.

The reviewed UX plan compares current Uredan journeys with Sunsama, Akiflow,
Morgen, Linear, and GitHub's primary platform guidance. It selects explicit
task creation from a provider-neutral Available work panel, direct placement,
and repository-scoped GitHub App access. This ADR accepts that boundary so
implementation may proceed.

## Decision

Accept GitHub Issues and Pull Requests as the first read-only external work
source. A GitHub item and a Uredan task remain distinct canonical records.
Uredan may list a privacy-minimal projection and explicitly create one linked
task; it never mutates GitHub.

### Product and interaction boundary

- Settings owns GitHub identity, GitHub App installation, repository-access
  handoff, reconnect, and disconnect. GitHub is not top-level navigation.
- One provider-neutral **Available work** panel shows all active unlinked items
  in configured scope. Assignment, review request, authorship, repository, kind,
  lifecycle, and provider are filters rather than hidden inclusion rules.
- **Add** creates a linked task in the current host's deterministic default
  destination. In Planner that destination is the selected day represented by
  the `date` URL state, or saved-local Today when the URL does not select a day;
  in a writable deterministic Tasks view it is that view's existing capture
  destination. **Add to...** and a completed desktop drag atomically create the
  task, link, deterministic destination properties, and exact order. A host
  without a valid contextual destination may retain Braindump as its explicit
  safe default. Invalid or ambiguous destinations never guess or fall back.
- Quick Add may recognize an exact canonical GitHub Issue or Pull Request URL,
  but it remains ordinary text until the owner accepts the suggestion.
- GitHub lifecycle and relationship state are informational. GitHub closure or
  merge never completes a task, and task changes never write to GitHub.
- A link remains through completion and recoverable Trash. Explicit unlink or
  permanent deletion releases the item. Duplicate and recurrence do not copy
  the association.

### Access and provider boundary

Use separate production and nonproduction GitHub Apps. Request only mandatory
repository metadata, Issues read, and Pull requests read. Do not request
Contents, Actions, Checks, commit, deployment, administration, workflow,
secret, issue-write, pull-request-write, or webhook-write permission.

GitHub owns installation and repository selection. Uredan supports multiple
GitHub identities for one owner and may observe one installation through more
than one identity. Authorization uses expiring GitHub App user tokens,
Authorization Code with PKCE, owner/session-bound state, environment-isolated
encryption, exact callbacks, and just-in-time installation tokens. Uredan never
persists installation access tokens.

Disconnect purges local credentials and otherwise-unreferenced projections but
does not uninstall an organization-owned GitHub App. Existing linked tasks keep
only their bounded Uredan-owned provenance snapshot. Uncertain remote
revocation never prevents local cleanup and is described honestly.

### Data and synchronization boundary

Persist only opaque Uredan identity, provider/repository/item identity, Issue or
Pull Request kind, bounded repository owner/name and item number, bounded
title, Open/Draft/Closed/Merged state, Assigned/Review requested/Author
relationship, validated canonical URL, provider and confirmation time, stale
state, and content-free failure metadata.

Do not ingest bodies, comments, reviews, diffs, files, commits, branches,
checks, deployments, labels, milestones, projects, reactions, participants,
avatars, email addresses, repository contents, or raw provider payloads.
Provider strings are normalized bounded plain text. Supported source URLs are
canonical HTTPS `github.com/{owner}/{repository}/issues/{positive-number}` and
`/pull/{positive-number}` paths only.

Owner-initiated discovery enumerates granted repositories with bounded complete
pagination and an opaque composite cursor; GitHub Search result ceilings do not
define “all.” Webhooks are signed, deduplicated content-free change hints and
trigger authoritative refetch. Scheduled reconciliation remains correctness
authority and respects GitHub rate limits. Unlinked projections expire after
seven days without confirmation; webhook delivery handles expire after 30
days.

### Application and MCP boundary

Add a server-only provider-neutral `work-sources` slice in
`@uredan/application`. Browser routes and MCP tools construct trusted
principals and call the same use cases:

- `work_sources.available.list` / `work_items_available` requires
  `work-sources:read`;
- `work_sources.items.create_task` / `work_item_create_task` requires
  `work-sources:read` and `tasks:write`; and
- `tasks.external_source.unlink` / `task_external_source_unlink` requires
  `tasks:write`.

Connection administration uses ADR 0012's account-administration exemption.
Existing MCP grants do not gain `work-sources:read` implicitly. No input accepts
an owner ID, raw provider identity as authority, token, credential, arbitrary
smart-view properties, or provider URL as identity.

### Rollout and rollback

Use independent default-off `UREDAN_WORK_SOURCES_ENABLED` and
`UREDAN_GITHUB_ENABLED` gates plus the smallest initial
`UREDAN_GITHUB_ROLLOUT_OWNER_IDS` allowlist. Provider disablement stops new
authorization, discovery, refresh, Add, and drag while retaining stale task
provenance and Settings cleanup. Rollback promotes a compatible application,
leaves additive records for a forward fix, and never reverses production
migrations or increases GitHub permissions.

## Consequences

- Uredan gains a bounded external-work capture path without becoming a GitHub
  client or automation system.
- Available work and linked provenance require new loading, stale, offline,
  read-only, conflict, focus-return, responsive, keyboard, touch, and drag
  coverage.
- Additive connection, installation, item, observation, link, idempotency, and
  webhook-delivery storage increases operational and retention work.
- Production enablement requires a verified production GitHub App, isolated
  credentials, webhook and reconciliation capacity, privacy-safe telemetry,
  exact-commit release evidence, and authenticated public/private repository
  smoke tests.
- Other work providers, GitHub Enterprise hosts, write-back, automatic import,
  notifications, code review, and workflow automation require later decisions.
