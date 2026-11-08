# Support and privacy operations

Reviewed: November 8, 2026. Related: [issue #24](https://github.com/uredan-app/uredan/issues/24),
[account export](./account-data-export.md), [recovery](./recovery.md),
[observability](./observability.md), and [ADR 0053](./adr/0053-defer-payments-and-remove-billing.md).

## Operator, route, and ownership

Aleksandar Toplek is Uredan's operator and personal-data controller. The
operator supplied the postal address **Ulica Julija Knifera 3, 10000 Zagreb,
Croatia** and authorized its publication in the Terms and Privacy notice on
November 8. The public contact for general help, account access, privacy, and
security is **support@uredan.com**. Category links change only the email
subject, not the destination or the requester's rights.

The operator confirmed on November 8 that this address forwards to his working
Google mailbox and that he handles the requests. The private forwarding
address stays out of source, logs, screenshots, and public support copy.
Historical deployed-route evidence is in [plugin marketplaces](./plugin-marketplaces.md).
No automated message was sent during this work and no new response-time SLA
was inferred from delivery. `uredan-operations`, currently held by the same
operator, is the accountable incident role; see
[incident ownership](./recovery.md#incident-ownership).

The operator checks the mailbox each working day, prioritizes security/access
incidents and approaching privacy deadlines, and keeps a private handover
contact if unavailable. Review forwarding and reply delivery after any mailbox
or domain change and at least monthly. Record a date, result, and responsible
person privately; do not include a real support message in a public issue.
Delivery failures go to the operator through the private incident channel,
with a public contact correction if necessary. A release check of `mailto:`
syntax proves neither delivery nor monitoring.

## Intake and request tracking

Keep correspondence and the request register in operator-controlled storage
with access limited to people handling the case. Do not put identity evidence,
task content, email addresses, exports, or screenshots in GitHub, application
telemetry, an AI prompt, or public UIER feedback. Use a synthetic reproduction
when a code issue must be filed. UIER feedback and support email are separate
records, so a planner-account cascade does not erase them automatically.

For each request, record:

- an opaque case reference, received date, category, assigned handler, and
  statutory response deadline where applicable;
- a private contact reference, ownership-verification method/outcome, and
  requested scope; avoid duplicating the person's data in the register;
- action/status, systems and recipients checked, response date and method;
- reasons for any limitation, extension, refusal, or retained record, its
  legal basis where relevant, and its next review/deletion date.

Accept rights requests without a prescribed subject or authenticated session.
Classify account recovery, access, correction, portability, erasure,
restriction/objection, and suspected security incidents. Acknowledge receipt
without exposing account existence. Escalate suspected compromise to
`uredan-operations`; follow incident response before taking an irreversible
action. An ordinary support conversation does not authorize remote provider
writes, identity reassignment, or deletion of someone else's account.

## Identity verification and fulfillment

Prefer the existing signed-in, owner-scoped Settings → Account export and
deletion paths. For an email request, verify control using the account's
existing trusted channel or a securely agreed process. A matching `From`
address alone is not conclusive for a high-impact disclosure or deletion;
never accept a client-supplied owner ID as authority. Verify representatives'
authority separately. If control cannot be established, keep the case open
and explain the next proportionate step rather than disclosing data or
deleting the account.

Ask for extra identity information only where there are reasonable doubts,
and only what is necessary to resolve them. Do not ask for Google passwords,
OAuth codes, tokens, payment details, or sensitive task content. Do not
request identity documents by ordinary email; if exceptional evidence is
needed, agree a restricted transfer route, record the verification result,
and remove the evidence when no longer needed. Do not retain a copy merely
to prove that a check occurred.

For GDPR requests, respond without undue delay and within one month of
receipt. An extension of up to two further months requires documented
complexity/volume and notice with reasons during the first month. Record
the original deadline and any identity-verification question; do not assume
a clarification silently resets the clock. Explain any refusal or limitation,
and the right to complain to a competent supervisory authority and seek a
judicial remedy. Apply other mandatory local rules where relevant. This is
the operational baseline, not evidence of qualified legal review.

Exports must use the canonical owner-scoped capability. Deliver personal data
only through an authenticated or separately verified private channel, never
a public link. For erasure, distinguish product deletion, asynchronous Blob
cleanup, backup expiry, the operator's correspondence, UIER submissions, and
external provider resources. Confirm the actual outcome; do not report a
failed or uncertain deletion as complete. See the account/recovery runbooks
for failure-safe retries and restore handling. Do not manually bypass release
or migration safeguards while fulfilling a request. If data was disclosed to
other recipients, assess and document required recipient notifications.

## Processing and retention inventory

The public notice describes purposes and retention criteria. Maintain the
private inventory of provider agreement/version, role, location, applicable
transfer mechanism, configured retention window, access holders, and review
date. A provider's generic privacy policy alone is not proof that the
operator has the required agreement or safeguards for this account.

| System                                     | Data and purpose                                                                      | Deletion/retention boundary                                                                                                                         |
| ------------------------------------------ | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Google and Neon Auth                       | Sign-in identity and authenticated session                                            | Managed identity deletion; verify the actual Auth result.                                                                                           |
| Neon Postgres                              | Owner-scoped profile, tasks, preferences, source links and related product records    | Account cascade; point-in-time restore history expires separately. Current recovery contract requires at least seven days, not a seven-day maximum. |
| Vercel and Vercel Blob                     | Application hosting, bounded operational records, private attachments                 | Product metadata removal and retryable attachment-object cleanup are separate. Verify configured log/drain retention privately.                     |
| Google Calendar and gated Gmail            | Separately authorized bounded provider projections, credentials and reviewed commands | Connection-specific cleanup and accepted provider retention contracts; does not delete external Calendar events or Gmail messages.                  |
| WorkOS                                     | Gated external-client authorization                                                   | Follow authorization/grant cleanup and provider account retention; do not confuse this with Neon sign-in.                                           |
| Vercel AI Gateway and OpenAI               | Optional bounded suggestions                                                          | No application prompt-content logs; provider abuse-monitoring limits are disclosed in the notice.                                                   |
| Support Google mailbox                     | Contact/request and necessary troubleshooting context                                 | Separately held correspondence, purpose-based review and deletion, including after account deletion.                                                |
| UIER and its Azure Blob screenshot storage | Loader connection metadata, explicit feedback, page context and captures              | Separately held feedback; assess access and deletion directly, not through the planner cascade.                                                     |

Current checked-in deployment evidence places Neon and application functions
in US East; [deployment](./deployment.md#function-regions) records the region
decision. It does not establish every provider's processing location. Document
the transfer mechanism for each actual provider account and update the public
notice when processing changes. No payment service is part of the runtime;
old payment requirements in issue #24 are historical under ADR 0053.

At each monthly review, remove resolved-case content and identity evidence
that no longer serves the stated purpose, and remove redundant captures or
copies. A retention hold needs a specific purpose, reason, owner, and review
date; blanket indefinite retention is not an operational policy. Keep only
the minimum accountability record needed for the applicable obligation.
Before calling the retention review complete, the operator and qualified
reviewer must record defensible maximum periods for support, feedback,
security logs, and request-accountability records in the private inventory.
No arbitrary fixed period is presented here as already approved.

## Legal review and completion evidence

The operator asked to use Signalco's [privacy
policy](https://www.signalco.io/legal/privacy-policy) and [terms of
service](https://www.signalco.io/legal/terms-of-service) as a reference. Both
were read on November 8. Signalco's older payment, region, age, analytics,
and processor claims were not copied into Uredan. Its Croatian-law choice
informs the Terms, with mandatory consumer rights expressly preserved.

The following remain external evidence gates for issue #24:

- Qualified review of the actual operator/controller identity and disclosures,
  age/legal-capacity policy, Croatian law and cross-border consumer rights,
  liability, rights-request procedure, and free-alpha terms.
- Account-specific processor agreements, international-transfer safeguards,
  lawful bases, and maximum retention schedules, including support and UIER.
- A dated private record of reviewer, scope, document version or commit,
  findings, resolution, and signoff. No reviewer or signoff has been supplied.

Do not describe a code review, successful deployment, or Signalco reference as
qualified legal approval. Keep issue #24 open until these gates have evidence.
Do not reintroduce payment-only gates: any future charging needs a new accepted
product decision and its own legal review.

Primary rights-handling guidance reviewed November 8:
[GDPR Articles 5, 12–22, 28 and Chapter V](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng)
and the [EDPB small-business rights guide](https://www.edpb.europa.eu/sme/be-compliant/respect-individuals-rights_en).
These support the workflow; they do not substitute for the qualified review.
