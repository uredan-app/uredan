# Public support page UX impact

Date: 2026-08-25

## Support and privacy operations extension — 2026-11-08

The existing static support pattern still fits occasional account-access,
privacy, and security requests. Revalidated the [Todoist public contact
path](https://www.todoist.com/contact) and [Linear support
page](https://linear.app/contact/support) on November 8: both retain help without
requiring an authenticated product journey. Uredan's existing footer, legal
shell, visible email address, and `mailto:` handoff remain the insertion point.
No form, new destination, confirmation, or recurring step is needed. Ordinary
planning still has a zero-step delta. Contact still takes footer → Support →
email; a category-specific subject merely helps the recipient triage it.

Code and existing render tests confirm the signed-out path is independent of
planner authentication. Production route evidence in
[`plugin-marketplaces.md`](../plugin-marketplaces.md) records the active
`support@uredan.com` route in August; this is historical delivery evidence,
not proof of a new response-time service level. On November 8 the operator
confirmed that the address forwards to his working mailbox and that he handles
these requests; the private forwarding address is not published.
[`privacy-operations.md`](../privacy-operations.md) separates those operational
checks and qualified legal review from implementation evidence. Legal operator
identity and postal address were supplied directly by Aleksandar Toplek on
November 8. Reviewed the supplied reference, Signalco's [privacy
policy](https://www.signalco.io/legal/privacy-policy) and [terms of
service](https://www.signalco.io/legal/terms-of-service): its service-specific
processor list, payment provisions, and children policy are not Uredan evidence.
Retain Uredan's existing legal-capacity rule; use the reference's Croatian-law
choice with an explicit mandatory-consumer-rights safeguard. Qualified review
and processor/transfer/retention signoff remain separate evidence gates; the
implementation must not invent them.

Keep one mailbox and add clearly labelled account-access, privacy-request,
and security-report email links with fixed subjects. Reject creating unverified
`privacy@` or `security@` aliases or requiring a support account. Preserve the
same visible, copyable address and general contact action. Privacy requests
explain proportionate identity verification without asking for credentials or
identity documents in ordinary email. Export/deletion self-service stays in
Settings → Account; signed-out people retain email recovery.

The notice also needs to disclose the already installed UIER feedback loader
and explicit feedback/page captures, current US-East processing, and delayed
attachment deletion separately from account-record removal. Revalidated
[UIER's toolbar documentation](https://github.com/signalco-io/uier/blob/main/packages/toolbar/README.md):
ordinary visits fetch a loader/background account check; review and feedback
can load the fuller UI. Do not describe the third-party integration as making
no requests until submission. Brand guide, logo, Figtree, Stone tokens, native
links, and existing information-shell spacing remain appropriate and unchanged.

All new actions are native links with ordinary keyboard focus, touch, browser
Back, and mail-client cancellation behavior. Nothing moves focus automatically.
There is no fetch/mutation, loading, empty, disabled/read-only, optimistic
rollback, destructive action, or motion to add. No shared primitive or MCP
capability is introduced. The privacy guidance warns against confidential task
content in email or page captures; no export is automatically attached.

Verify the complete footer → Support → category email paths and Terms/Privacy
links; assert subjects, visible address, free-alpha statements, sensitive-data
warning, identity verification, infrastructure/feedback disclosures, and backup
limits in render tests. Inspect desktop and 375 px light/dark layouts, keyboard
focus and overflow against the existing shell. A local rendering proves layout,
not actual email delivery, monitoring, legal review, or provider agreement
coverage. Keep these separate in the PR and issue evidence.

## User outcome and frequency

People need one public, unauthenticated place to ask for help with Uredan, including account access,
planner behavior, billing, privacy, and AI-client connections. The journey is occasional and usually
problem-driven rather than part of daily planning. Marketplace reviewers also need a stable public
support URL that works before an account is connected.

The support destination must not become a recurring Planner step, a new authenticated destination,
or a prerequisite for using Uredan. It adds zero steps to ordinary planning, capture, review, and AI
access flows.

## Existing journey and regression surface

The public website currently exposes product, AI-access, pricing, comparison, and legal pages. Its
footer has Product and Legal groups, but no support link. The Terms, Privacy, and Refund pages refer
people to an account-only support option that is not available to signed-out users and is not a
valid marketplace support URL.

The closest existing implementation patterns are:

- the public legal/information shell, which provides the website header, a visible Back to Uredan
  link, a single-column readable document, responsive spacing, and the shared footer;
- the public AI access page, which explains cross-client setup and the owner-controlled permission
  boundary without making AI a Planner destination;
- the existing footer, whose links remain visible when the desktop primary navigation is hidden on
  narrow screens.

The adjacent regression surface is the shared public-site footer, static metadata and sitemap,
legal contact copy, keyboard traversal, mobile footer wrapping, and light/dark website themes. The
authenticated Planner and MCP application capabilities are not changed.

Production inspection on 2026-08-25 confirmed that the footer is visible on desktop and mobile, the
primary navigation is intentionally hidden at the narrow breakpoint, and the 375-pixel-wide layout
does not overflow horizontally.

## Current pattern evidence

Reviewed on 2026-08-25:

- [Todoist contact](https://www.todoist.com/contact) offers faster help after login but retains a
  visible “Continue without logging in” path. This confirms that account context may accelerate
  support but must not gate it.
- [Linear support](https://linear.app/contact/support) keeps support public, offers login as an
  optional shortcut, states the kinds of requests it accepts, and also exposes a direct support
  email. This confirms a single public destination can cover product, problem, and feedback paths
  without becoming part of the application navigation.

These products inform reachability and content structure only. Uredan keeps its existing visual
language and static informational-page shell.

## Options and rejected alternatives

1. Keep support account-only. Rejected because signed-out people, people unable to authenticate,
   and marketplace reviewers cannot reach it.
2. Add a public support form. Rejected for this release because it would introduce input
   validation, abuse handling, uploads, personal-data collection, storage or third-party form
   processing, loading/error states, and a new privacy surface.
3. Publish separate client-specific support pages. Rejected because ChatGPT, Codex, Claude, and
   Cursor use the same Uredan capability and permission model. Separate destinations would duplicate
   guidance and drift.
4. Add a static public support page with a direct email link and links to the relevant existing
   self-service pages. Selected because it is unauthenticated, stable, low-interruption, and does not
   collect data in the website itself.

The support link belongs in a renamed “Help & legal” footer group, not the primary header. Support is
important but infrequent, while adding it to the already full primary navigation would increase
competition with the product-evaluation journey and would disappear at the current mobile
breakpoint anyway.

## Recommended integration and before/after steps

Before:

1. A person searches the website or legal copy for help.
2. The website provides no public support destination and points some requests to an account-only
   option.
3. A signed-out person or marketplace reviewer cannot continue reliably.

After:

1. A person opens Support from the public footer or navigates directly to `/support`.
2. The page routes them to AI-access guidance, billing/cancellation, refunds, privacy, or a public
   email contact.
3. Their own mail client opens when they choose email; the visible address remains copyable if no
   mail application is configured.
4. Browser Back or the existing Back to Uredan link returns them to the previous public journey.

The same destination serves ordinary users and all current AI-client marketplace reviewers. It
does not add an automatic modal, command, Planner step, or top-level destination.

## State, responsive, accessibility, and data contract

- **Loading, empty, error, disabled, and read-only:** the page is static and performs no fetch or
  mutation, so these application states do not apply. A missing local mail handler is owned by the
  browser or operating system; the address remains visible and selectable.
- **Rollback and destructive behavior:** the page changes no account, task, billing, connection, or
  external-provider state. There is nothing to roll back or confirm.
- **Desktop and narrow viewports:** reuse the existing informational shell and footer breakpoints.
  Content stays in one readable column; footer groups collapse from the existing grid to one column
  without horizontal scrolling.
- **Keyboard and focus:** retain the site skip link, semantic heading order, native links, visible
  focus styles, and logical DOM order. No focus is moved automatically.
- **Touch:** all actions are ordinary text links in the established public-site pattern, with enough
  line height and separation to avoid overlapping targets.
- **Reduced motion:** add no animation. Existing reduced-motion rules continue to suppress link
  transitions.
- **Privacy and ownership:** the Uredan website does not collect, upload, or store the support
  message. Choosing email delegates composition and sending to the person’s mail client. The page
  asks for reproducible, privacy-safe context and warns against sending passwords, OAuth codes,
  tokens, client secrets, full task content, or full card numbers.
- **Security:** the public address must be verified as a working Uredan-controlled route before the
  page is merged and published. No response-time promise is made until an operational service level
  exists.

## Verification plan

- Render-test the page for one `h1`, canonical metadata, public email contact, AI-client guidance,
  self-service links, and the sensitive-data warning.
- Assert the shared footer exposes Support under the Help & legal label.
- Assert Terms, Privacy, and Refund pages no longer depend exclusively on an account-only support
  route.
- Add `/support` exactly once to the sitemap with its own stable last-modified date.
- Run the website unit tests, lint, typecheck, and production build, plus the repository formatting,
  architecture, and MCP registry gates.
- Inspect the locally built page at desktop and 375-pixel mobile widths in light and dark modes;
  verify heading order, keyboard focus, links, footer wrapping, and absence of horizontal overflow.
- Verify the public email route independently before merge, then verify the deployed `/support`
  response and footer link from the production website.
