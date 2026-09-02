# ADR 0050: Alpha Gmail Apps Script capture and provider-neutral source links

- Status: Accepted
- Date: 2026-09-02
- Extends:
  [ADR 0012](./0012-mcp-first-application-access.md),
  [ADR 0040](./0040-bounded-provider-integration-platform.md), and
  [ADR 0048](./0048-gmail-explicit-message-capture-and-reviewed-draft-handoff.md)
- Supersedes in part:
  [ADR 0042](./0042-online-plural-source-link-transition.md) and
  [ADR 0048](./0048-gmail-explicit-message-capture-and-reviewed-draft-handoff.md)
- UX impact:
  [Gmail explicit message capture and reviewed draft handoff UX](../research/gmail-integration-ux.md)

## Context

ADR 0048 accepted Gmail current-message capture but held the capability
unavailable until Uredan had provider-supported account-aware backlink evidence
without the thread-capable
`gmail.addons.current.message.readonly` scope. It also depended on the staged
GitHub-specific transition in ADR 0042 before a non-GitHub source link could be
persisted.

On 2026-09-02 an isolated tester-only Google Cloud project and unpublished
Apps Script Workspace add-on exercised one synthetic Gmail message. With the
temporary current-message access token installed through
`GmailApp.setCurrentMessageAccessToken`, `GmailApp.getMessageById` resolved the
exact current message and `message.getThread().getPermalink()` returned a Gmail
web URL containing an explicit account slot. That URL reopened the same
synthetic thread. No real mailbox content or provider credential was retained.

The product is still in alpha. The owner has explicitly accepted an incomplete,
breakable v1 integration in development and accepted the broader temporary
current-message readonly scope for this bounded action. Waiting for the full
GitHub online cutover would make Gmail depend on an unrelated migration while a
new additive table can safely own only new provider-neutral links.

## Decision

Ship the Gmail v1 alpha as an Apps Script Workspace add-on and enable both
accepted Gmail outcomes behind environment and owner-cohort gates:

1. explicit capture of the message currently in view into one linked canonical
   Uredan task; and
2. creation of one fully reviewed Gmail-owned draft from a task.

This accepts `gmail.addons.current.message.readonly` only for the Apps Script
current-message capture runtime. It does not accept mailbox browsing, search,
watching, body retention, background import, sending, archive, read/unread,
labels, deletion, or task/provider lifecycle coupling. `gmail.compose` remains
a separate just-in-time grant for draft creation. Deployed environments remain
fail-closed unless the platform, provider, capability, and cohort gates are
explicitly enabled.

### Add-on authority and bounded message projection

Every card render and capture action recomputes its projection from the active
Gmail message. The Apps Script runtime must:

- install the temporary current-message access token;
- resolve only the event's exact current message ID;
- read only the bounded subject, thread ID, reply address, RFC Message-ID, and
  References projection already accepted by ADR 0048;
- obtain the backlink only from `message.getThread().getPermalink()` during that
  verified invocation; and
- discard message objects, tokens, raw headers, bodies, snippets, quoted
  history, attachments, labels, and raw events after the invocation.

Card parameters are presentation state, not authority. A capture action
re-reads the exact current message and sends one bounded command to Uredan with
the owner-edited title and placement, provider projection, backlink, and a
fresh interaction ID. It never trusts a card-supplied owner, account,
connection, message, thread, URL, token, or provider label.

The Apps Script runtime authenticates its call with a Google identity token.
Uredan verifies the Google issuer, lifetime, verified subject, and the exact
environment-specific Apps Script OAuth client audience, then maps that subject
to one connected Gmail account. Email remains presentation only. The server
derives the Uredan owner and connection; no browser or add-on input supplies
either authority.

### Exact staged-web backlink validator

The alpha validator accepts only the staged shape observed from
`GmailThread.getPermalink()`:

- HTTPS with no credentials, port, or fragment;
- host exactly `mail.google.com`;
- path exactly `/mail/u/<non-negative-account-slot>/`;
- query keys limited to `view`, `th`, `search`, `source`, and `tf`, with each
  key present at most once;
- `view=pt` and `th` equal to the exact current thread ID; and
- bounded values with no control characters or nested URL.

The validator returns a normalized retained URL only after all checks pass. A
different host, scheme, path, query key, duplicate key, thread, or malformed
encoding fails closed and commits no task, link, or receipt. This is web-alpha
evidence only. iOS and Android source-return behavior remains unavailable until
separate physical-device evidence accepts a provider-supported representation.

### Additive provider-neutral source persistence

Add a new `task_integration_source_links` authority for Gmail and later
provider-neutral sources. Each row references one canonical
`integration_source_resources` resource, one owner and task, carries the
versioned relationship/direction state, and supports active or detached
history. Partial uniqueness permits at most one active task for one exact
owner/resource while allowing a task to retain multiple active sources.

Add a Gmail message projection keyed by the canonical resource. It retains
only the accepted message/thread identity, reply metadata, validated backlink,
capture time, and provider/link version. Add a durable capture receipt keyed by
owner and interaction ID. Task creation, source upsert, Gmail projection, link,
and receipt commit in one transaction; exact replays return the first result.

The existing `task_external_work_links` table remains the sole GitHub authority
during this release. No GitHub row is copied, read from, or written to the new
table, so the two tables never own the same provider link. ADR 0042 remains the
required transition for legacy GitHub rows; this ADR supersedes only its claim
that every new provider must wait for that physical-table cutover. The release
is additive and does not remove or weaken an existing column, constraint,
index, writer, reader, or rollback path.

### Application, presentation, and parity

The provider action calls one owner-scoped `@uredan/application` capture use
case. That use case owns entitlement, exact identity, destination validation,
task creation, deduplication, source lifecycle, and receipts. Provider-only
current-message initiation retains the narrow presentation exemption accepted
by ADR 0048 because browser and MCP clients never receive temporary message
authority and may not submit copied Gmail identifiers as trusted capture input.

Task/source list, detail, open-link eligibility, and committed detach semantics
are provider-neutral application capabilities with browser/MCP parity. The
browser's Undo cancels the delayed detach before it commits; a committed detach
cannot be restored directly in alpha v1 and exact recapture creates the next
active link under ordinary deduplication rules. Draft
preview and creation retain their existing browser/MCP parity and
`external-drafts:write` authority. Gmail appears through the existing neutral
source presentation and Settings hierarchy; it adds no destination, recurring
Planner step, provider-colored task surface, or automatic notification.

## Rollout and rollback

Development and isolated alpha cohorts may enable platform, Gmail, capture,
and draft gates together. Production remains default-off until its environment
contract, database migration, provider deployment, consent, restricted-scope
review, owner-cohort smoke, and rollback evidence are separately complete.

The capture kill switch blocks new add-on work while Settings cleanup and
retained task provenance stay available. Rollback disables the capability and
promotes a compatible reader; additive tables and rows remain for a forward
fix. Rollback never deletes tasks, links, credentials, drafts, or provider
messages and never reverses a shared database migration.

## Rejected alternatives

- **Keep capture blocked until the GitHub cutover:** rejected for alpha because
  Gmail can use an additive provider-neutral authority without sharing one
  provider's link between two tables.
- **Trust a card parameter or browser URL:** rejected because neither proves the
  current message, account, thread, or provider origin.
- **Use current-message readonly to inspect a thread:** rejected. The broader
  temporary grant is accepted only to call the exact current message and obtain
  its provider-generated thread permalink.
- **Persist a body, snippet, quoted history, attachment, or raw event:**
  rejected because none is required for the task or backlink outcome.
- **Enable Gmail for every deployment implicitly:** rejected because an alpha
  decision does not remove environment, credential, cohort, or kill-switch
  boundaries.

## Consequences

- Gmail capture can proceed in alpha with a provider-generated backlink and a
  reviewed exact validator.
- The accepted temporary scope is broader than the retained projection, so
  endpoint allowlisting, no-thread-following tests, consent copy, and provider
  review remain mandatory.
- Gmail gains provider-neutral plural source persistence without destabilizing
  the deployed GitHub storage contract.
- Staged web behavior can be tested now; physical mobile source-return proof,
  Marketplace publication, OAuth verification, production enablement, and live
  production evidence remain separate gates.
