# ADR 0051: Read-only GitHub Discussions work sources

- Status: Accepted
- Date: 2026-09-06
- Extends:
  [ADR 0012](./0012-mcp-first-application-access.md),
  [ADR 0038](./0038-read-only-github-work-sources.md), and
  [ADR 0040](./0040-bounded-provider-integration-platform.md)
- UX impact:
  [GitHub work sources UX](../research/github-work-sources-ux.md#github-discussions-available-work)

## Context

ADR 0038 accepted GitHub Issues and Pull Requests as Uredan's first read-only
work source. The Available work panel later gained compact **All / Issues /
PRs** kind tabs. GitHub Discussions were an explicit follow-up: the GitHub App
did not request the Discussions permission, and the retained projection,
canonical URL, lifecycle, and MCP contracts accepted only Issue and Pull
Request identity.

Owners still copy Discussion titles into Uredan before they can plan that work.
Automatic import, a Discussions destination, Discussion bodies or comments, or
write-back would conflict with the quiet personal-planner model and with
ADR 0038's privacy-minimal projection.

This ADR accepts a bounded Discussions expansion inside the existing GitHub
connection and Available work journey. It does not accept GitHub Discussions
as a second provider, a top-level destination, or a permission increase bundled
with Issues and Pull Requests.

## Decision

Accept GitHub Discussions as a third read-only GitHub work-item kind. A
Discussion and a Uredan task remain distinct canonical records. Uredan may list
a privacy-minimal projection and explicitly create one linked task; it never
mutates GitHub.

### Product and interaction boundary

- Discussions reuse the existing GitHub connection in Settings and the
  provider-neutral **Available work** panel. They add no destination, onboarding
  step, Planner-header action, or Settings duplicate.
- When GitHub Available work is shown, the existing kind tablist includes
  **Discussions** beside All, Issues, and PRs. Missing Discussions permission
  yields an empty Discussions list rather than hiding the tab or failing
  Issue/PR refresh.
- **Add**, **Add to...**, desktop drag, Quick Add of an exact canonical
  Discussion URL, keyboard/touch alternatives, loading, empty, error, stale,
  offline, and read-only behavior retain ADR 0038's atomic capture contract.
- GitHub Discussion lifecycle is informational. Closing or answering a
  Discussion never completes a task, and task changes never write to GitHub.
- Relationship filters stay the shared Available work set. Discussions expose
  only Author or none; Assigned and Review requested never match a Discussion.

### Access and provider boundary

Request GitHub App **Discussions: read** in addition to the ADR 0038 bundle.
Do not request Discussions write, Discussion comment write, or any previously
excluded permission.

Issues and Pull Request observation continue to require only repository
metadata, Issues read, and Pull requests read. Discussions observation is a
separate `available_discussions_work` capability whose minimum scopes are
repository metadata read and Discussions read. Existing GitHub installations
keep listing Issues and Pull Requests when the Discussions permission is
missing; Uredan skips Discussion discovery for that installation instead of
failing the GitHub refresh.

Use the documented GitHub GraphQL Discussions API for list and exact-item
repair. Treat GraphQL as an observation transport, not a second identity
system: the immutable resource id remains the GitHub GraphQL node ID. REST
Issue and Pull Request discovery is unchanged.

Webhook `discussion` deliveries are signed, deduplicated, content-free change
hints and trigger the same authoritative refetch as Issue and Pull Request
events. Scheduled reconciliation remains correctness authority.

### Data and identity boundary

Persist the same privacy-minimal projection as Issues and Pull Requests, with
kind `discussion`. Supported source URLs are canonical HTTPS
`github.com/{owner}/{repository}/discussions/{positive-number}` paths only.

Lifecycle values are `open` and `closed`. Do not invent draft, merged, or
answered lifecycle states. Do not ingest bodies, comments, answers, categories,
labels, reactions, participants, avatars, or raw GraphQL/REST payloads.

v1 `work_sources.available.list` / `work_items_available` continues to accept
and return only Issue and Pull Request kinds. v2 `work_sources.available.list_v2`
/ `work_items_available_v2` add `discussion` as an additive item kind so the
browser and MCP share the Discussions filter and result contract. Create-task
and unlink keep their existing item-id capabilities.

### Rollout and rollback

Discussions follow the existing GitHub work-source gates:
`UREDAN_WORK_SOURCES_ENABLED`, `UREDAN_GITHUB_ENABLED`, and the optional
`UREDAN_GITHUB_ROLLOUT_OWNER_IDS` owner allowlist. There is no independent
Discussions environment flag. When GitHub Available work is shown, Discussion
discovery, the Discussions tab, Quick Add URL recognition, and capture are on.

Installations that have not accepted Discussions read, repositories with
Discussions disabled, or GraphQL `FORBIDDEN` skip Discussion discovery without
failing Issue/PR refresh.

Production still requires a GitHub App Discussions-read permission, installation
`new_permissions_accepted` evidence, and GraphQL read of public and private
Discussions. Rollback sets `UREDAN_GITHUB_ENABLED=false` and does not increase
GitHub permissions.

## Consequences

- Available work can capture GitHub Discussions without becoming a GitHub
  client or expanding Issue/PR permissions.
- Existing GitHub App installations must accept a Discussions read permission
  update before Discussion rows appear.
- Additive `discussion` identity, URL, CHECK, and v2 schema coverage is
  required, plus GraphQL observation and `discussion` webhook hints.
  Migration `0047_simple_maria_hill` widens the existing `item_kind` CHECKs;
  existing Issue and Pull Request rows remain valid. Rollback sets
  `UREDAN_GITHUB_ENABLED=false` and leaves the wider CHECKs in place.
- Repositories with Discussions disabled, missing permission, or GraphQL
  `FORBIDDEN` skip Discussion discovery without failing Issue/PR refresh.
