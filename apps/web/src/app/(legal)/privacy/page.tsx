import type { Metadata } from "next";
import Link from "next/link";

import { buildSeoMetadata } from "@/lib/seo";

export const metadata: Metadata = buildSeoMetadata({
  title: "Privacy notice",
  description: "How Uredan collects, uses, and protects personal information.",
  pathname: "/privacy"
});

export default function PrivacyPage() {
  return (
    <article className="legal-document">
      <header>
        <p className="section-kicker">Legal</p>
        <h1>Privacy notice</h1>
        <p className="legal-updated">Last updated November 8, 2026</p>
      </header>

      <div className="legal-summary">
        <strong>In plain language</strong>
        <p>
          We use the information needed to run Uredan, protect your account, show Google Calendar
          events you explicitly connect, provide optional bounded task suggestions when available,
          and, only when separately enabled and authorized, explicitly capture the Gmail message
          already in view as one linked task or prepare a fully reviewed Gmail-owned draft. We do
          not sell your task, Google Calendar, Gmail account, captured-message metadata, or
          reviewed-draft content.
        </p>
      </div>

      <section>
        <h2>1. Who controls your information</h2>
        <p>
          Aleksandar Toplek operates Uredan and is the controller responsible for the personal
          information used to operate the planner. Postal address: Ulica Julija Knifera 3, 10000
          Zagreb, Croatia. You can contact the operator through{" "}
          <Link href="/support">Uredan support</Link> or email{" "}
          <a href="mailto:support@uredan.com?subject=Uredan%20privacy%20request">
            support@uredan.com
          </a>
          .
        </p>
      </section>

      <section>
        <h2>2. Information we collect</h2>
        <ul>
          <li>
            <strong>Account information:</strong> your Google account identifier, name, email
            address, and profile image where Google provides them.
          </li>
          <li>
            <strong>Planner content:</strong> task titles, notes, completion state, dates, ordering,
            estimates, and preferences such as timezone and appearance choices.
          </li>
          <li>
            <strong>Technical information:</strong> security logs, device and browser information,
            IP address, and service errors needed to protect and operate Uredan.
          </li>
          <li>
            <strong>Support and feedback:</strong> your contact information, request, and any
            context you choose to share. The website and app load UIER's feedback toolbar, which
            receives ordinary connection information when its scripts or account checks load. When
            you use feedback or review, UIER can process your submitted text, page context, and any
            screenshot or page capture you share. Review captures before submission and avoid
            sensitive task content, credentials, tokens, and payment details.
          </li>
          <li>
            <strong>Notification information:</strong> if you enable browser reminders, we store
            your browser&apos;s push-service endpoint, public encryption key, authentication secret,
            and expiry information. Reminder messages contain generic copy rather than task content.
          </li>
          <li>
            <strong>Google Calendar information:</strong> if you connect a Google Calendar account,
            we store its verified email label, readable calendar names, access roles, timezones,
            your calendar selections, and the minimum event projection needed for Planner, Plan, and
            Timeline. That projection can include an event title or <strong>Busy</strong>, dates and
            times, all-day state, timezone, recurrence identity, update markers, and a validated
            Google Calendar link. We do not retain event descriptions, attendee identities,
            organizer addresses, locations, conference details, attachments, or raw Google
            responses.
          </li>
          <li>
            <strong>
              Gmail connection, current-message capture, and reviewed-draft information:
            </strong>{" "}
            if the separately gated Gmail integration is available to you and you connect an
            account, we store its verified email label, a pseudonymous binding to the immutable
            Google account, granted permission and connection-health state, and encrypted
            credentials. If you explicitly invoke current-message capture from the Gmail add-on,
            Uredan processes only the exact message already in view and retains a bounded
            projection: its message and thread identifiers, subject, normalized reply address, valid
            reply-thread identifiers, capture time, and a provider-generated, account-aware backlink
            after exact validation. If you explicitly prepare a draft, Uredan processes the exact
            connected account, task and task version, To, Cc, and Bcc recipients, subject, complete
            body, and whether to create a new message or use an eligible retained thread. Uredan
            does not scan or search a mailbox or retain Gmail message bodies, snippets, quoted
            history, attachments, labels, or raw Gmail responses from capture.
          </li>
        </ul>
      </section>

      <section>
        <h2>3. Why we use it</h2>
        <p>We process this information to:</p>
        <ul>
          <li>Authenticate you and provide the planner.</li>
          <li>Save, synchronize, and roll forward your tasks.</li>
          <li>
            Provide optional task-property suggestions and automatic new-task duration when those
            features are available and enabled.
          </li>
          <li>
            Show selected Google Calendar events read-only beside your tasks and keep that view
            synchronized across your signed-in devices.
          </li>
          <li>
            When separately enabled for your protected alpha cohort and explicitly invoked from the
            Gmail add-on, validate the exact current message and connected account, then atomically
            create one linked Uredan task without scanning the mailbox or creating an unlinked
            fallback.
          </li>
          <li>
            When the separately enabled Gmail draft capability is available and you explicitly
            confirm its exact account and complete editable fields, ask Gmail to create one
            provider-owned draft. Uredan never sends the draft or reads, lists, updates, deletes,
            archives, labels, or otherwise changes Gmail content.
          </li>
          <li>Deliver browser reminders that you explicitly enable.</li>
          <li>Administer alpha access and customer support.</li>
          <li>Secure, debug, and improve service reliability.</li>
          <li>Respond to information-rights requests and meet applicable legal obligations.</li>
        </ul>
        <p>
          Depending on your location and the activity, our legal basis is performance of our
          contract, legitimate interests in operating and securing Uredan, compliance with law, or
          consent where required.
        </p>
      </section>

      <section>
        <h2>4. Google Calendar and Gmail data</h2>
        <p>
          Connecting Google Calendar is optional and separate from signing in to Uredan. Uredan
          requests read-only access to your calendar list and events. It uses calendar-list data to
          let you choose calendars. It uses the selected, privacy-minimized event projections only
          to show events in Planner, Plan, and Timeline; let you explicitly create a separate Uredan
          task from an event; let derived automatic task placement avoid timed events that Google
          marks Busy. Uredan cannot create, edit, delete, accept, or decline Google Calendar events.
        </p>
        <p>
          Connecting Gmail is optional and separate from Google sign-in and every Google Calendar
          connection. Gmail account administration, current-message capture, and reviewed-draft
          creation are separate capabilities, independently disabled by default, and limited to a
          protected owner cohort while their provider and release gates are evaluated. When capture
          is enabled for you, the Gmail add-on acts only after you invoke it for the message already
          in view. It resolves that exact message under temporary current-message authority and
          obtains a provider-generated, account-aware backlink. Uredan validates the exact account,
          message, thread, host, path, and bounded link fields before any write. Only then does one
          transaction create the canonical task, source link, bounded Gmail projection, and
          content-free receipt. A missing or unsafe backlink creates none of them and never creates
          an unlinked fallback task.
        </p>
        <p>
          Current-message capture keeps only the minimal metadata described in section 2. The add-on
          does not traverse the thread, scan or search the mailbox, or retain a message body,
          snippet, quoted history, attachment, label, temporary current-message token, or raw
          provider event. A broader temporary current-message permission is not permission for
          Uredan to inspect other messages or retain their content.
        </p>
        <p>
          If reviewed-draft creation is separately enabled and you invoke it for one connected
          account, Uredan requests Google&apos;s restricted <code>gmail.compose</code> permission
          just in time. Google describes that permission as allowing draft management and sending,
          but Uredan&apos;s provider adapter uses only Gmail&apos;s create-draft operation. It
          contains no send, read, list, update, delete, archive, or label operation. You review and
          may edit the exact account, To, Cc, Bcc, subject, complete body, and thread-association
          choice before explicit confirmation. Uredan reports only draft creation acknowledged by
          Gmail; editing, sending, or deleting that Gmail-owned draft remains entirely in Gmail and
          never changes the Uredan task.
        </p>
        <p>
          Before the provider request, Uredan binds the reviewed fields to the exact owner, task
          version, Gmail connection and permission revision, preview revision and digest, and a UUID
          idempotency key. The reviewed recipients, subject, body, and trusted thread context enter
          only a bounded encrypted replay command. If Gmail may have created a draft but its
          response is lost, Uredan records <strong>Creation uncertain</strong> and never calls Gmail
          again for that same key. A new possible duplicate always requires a new explicit action.
        </p>
        <p>
          <strong>Availability and provider approval.</strong> Implemented code, local tests, a
          configured OAuth client, and a deployed route are not Google approval or live proof.
          Google OAuth verification, the restricted-scope security assessment, Workspace Marketplace
          or add-on approval and listing visibility, supported-host conformance, protected-cohort
          smoke, exact-release deployment, and live production behavior are separate evidence gates.
          Until the applicable gates pass for each capability, Gmail draft creation and Gmail
          current-message capture stay default-off and unavailable outside the approved protected
          cohort. Enabling one does not enable the other. A protected alpha enablement is not public
          Marketplace availability or global release.
        </p>
        <p>
          <strong>Who receives Google user data.</strong> Uredan shares, transfers, or otherwise
          discloses Google account information, Google Calendar data, and the separately enabled
          Gmail data described above only to the following recipients and only for the purposes
          stated:
        </p>
        <ul>
          <li>
            <strong>Google:</strong> Google provides sign-in, Calendar authorization, Gmail
            authorization, the explicitly invoked Gmail add-on, and the Google APIs from which
            Uredan requests the data you authorize. During separately enabled current-message
            capture, Google supplies temporary authority for only the message in view and the
            provider-generated backlink that Uredan validates. Only after you explicitly confirm a
            separately enabled reviewed-draft action does Uredan transfer its exact reviewed MIME
            content to Gmail&apos;s create-draft endpoint for the connected account.
          </li>
          <li>
            <strong>Vercel and Neon:</strong> Vercel hosts Uredan and processes sign-in and Calendar
            requests and responses, plus separately enabled Gmail requests and responses. Neon
            provides database and authentication infrastructure where Google account identifiers,
            encrypted Calendar credentials, encrypted Gmail credentials, calendar selections,
            bounded event projections, bounded Gmail current-message projections and capture
            receipts, encrypted draft replay commands, and content-free draft receipts are stored.
            They process Google user data on Uredan&apos;s behalf only to host, store, secure, and
            operate the corresponding user-facing features.
          </li>
          <li>
            <strong>Vercel AI Gateway and OpenAI:</strong> when optional built-in task suggestions
            are enabled, Vercel AI Gateway is Uredan&apos;s only AI gateway and routes requests only
            to OpenAI&apos;s <code>openai/gpt-6.2-sol</code> model. Manual-suggestion content is
            limited to the bounded task title and limited notes, applicable active label names
            represented by request-local references, or the selected task titles needed for the
            requested result. A manual or automatic duration request can also include up to four
            relevant prior task titles and planned-duration-minute values. Automatic new-task
            duration is on by default when this feature is available, and you can disable it in
            Planning settings; its request uses the new task&apos;s bounded title and limited notes.
            A task you explicitly create from a Calendar event keeps the copied event title and
            planned date; a timed event can also supply planned start and planned-duration minutes.
            Of those copied values, its title may later be included in a manual duration, label, or
            grouping-title suggestion, and its title and duration, when present, may be included in
            a relevant history example for a later manual or automatic duration request. Calendar
            credentials, calendar-list data, raw event responses, attendee identities, descriptions,
            organizer addresses, locations, conference details, attachments, and Google event links
            are excluded. Gmail credentials, raw Gmail responses, message and thread identifiers,
            draft recipients, reviewed draft subject and body, MIME content, and provider draft IDs
            are also excluded from this built-in suggestion pathway. Each request carries a one-way
            owner pseudonym and content-free environment, feature, and suggestion-kind tags for
            abuse controls and routing; Uredan does not send your email address or Google account
            identifier for this purpose. Vercel AI Gateway does not store prompt content in
            Uredan&apos;s request logs, and Uredan has not enabled optional data sharing for model
            training or improvement. OpenAI states that API inputs and outputs are not used to train
            or improve its models by default unless the API customer explicitly opts in. No other
            downstream model provider, self-hosted model, or offline model is used for this feature.
            Uredan does not claim Zero Data Retention: OpenAI may retain API inputs and outputs in
            its default abuse-monitoring logs for up to 30 days unless longer retention is legally
            required.
          </li>
          <li>
            <strong>Protected ChatGPT and Codex access from OpenAI:</strong> for the approved
            production owner cohort, after you deliberately complete OAuth, the connected client
            receives only the Uredan tool results you request. Those results may include selected
            read-only Calendar projections and ordinary task fields, including a copied event title,
            planned date, planned start, or planned-duration minutes that remain in a task after
            Unlink, Calendar disconnect, or duplication as described above. The purpose is to let
            you view and manage your own Uredan planner in that client. If Gmail reviewed drafts are
            separately enabled and you deliberately invoke that MCP tool, the client sends Uredan
            the exact task reference, Gmail connection selection, To, Cc, Bcc, subject, complete
            body, thread-association choice, explicit confirmation, preview binding, and UUID
            idempotency key. The requested preview can return the exact reviewed fields and bounded
            account label; creation returns only its state and content-free receipt. Uredan does not
            send Google credentials, raw Google responses, unselected calendars, attendee
            identities, Calendar details excluded above, temporary Gmail tokens, raw message
            metadata, or Gmail message or thread identifiers through MCP. Browser and MCP draft
            inputs do not accept message IDs, thread IDs, provider headers, temporary tokens, or raw
            message metadata as trusted values. Retained-thread context, if it later becomes
            eligible, is resolved only on the server. This protected validation requires the
            approved host account&apos;s account-wide model-improvement control to remain off.
          </li>
          <li>
            <strong>WorkOS:</strong> when external-client access is available and you authorize a
            client to use Uredan through MCP, WorkOS processes your Uredan owner identifier and
            Google-authenticated email address to complete that authorization. WorkOS does not
            receive your Calendar credentials or event projection, or your Gmail credentials or
            reviewed draft content. During protected validation, WorkOS assigns all nine canonical
            Uredan permissions from your account role because dynamic clients cannot select a
            smaller custom-permission subset. The ninth permission includes external-draft write
            authority, but assigning it does not enable Gmail, authorize an account, bypass explicit
            review, or override the default-off provider and capability gates. Connected-client
            revocation is available in authenticated Settings, and account deletion revokes provider
            access before deleting the Uredan identity or stops if that cleanup cannot be confirmed.
          </li>
          <li>
            <strong>Security, support, and legal recipients:</strong> authorized Uredan personnel or
            contractors may access specific data only with your permission for support, when
            necessary to investigate security or abuse, or when required by law. We may disclose the
            minimum data required to courts, regulators, law enforcement, or other competent public
            authorities when legally obligated.
          </li>
          <li>
            <strong>A business successor:</strong> a transfer as part of a merger, acquisition, or
            sale of assets would occur only after obtaining your explicit prior consent.
          </li>
        </ul>
        <p>
          <strong>MCP access is limited to protected validation.</strong> Only the approved
          production owner cohort may authorize the validated ChatGPT or Codex account described
          above. OAuth completion, bearer use, and Settings reject non-cohort owners. Public setup,
          Claude from Anthropic, Cursor from Anysphere, and other compatible MCP clients remain
          unavailable because Uredan cannot infer their model, account or service tier, workspace
          policy, or provider data-use setting from a client name. Ordinary provider-neutral copy
          remains available for the owner&apos;s own use. Google approved Uredan&apos;s read-only
          Calendar data-access review on August 31, 2026. That approval does not approve another
          owner, another external-client provider plan, or public marketplace access. Optional
          built-in task suggestions remain a separate, reviewed in-app capability governed by the
          provider, field-minimization, no-training, retention, rollout, and rollback terms above.
        </p>
        <p>
          <strong>Explicit local task handoffs:</strong> Copy for assistant writes one selected task
          to your device clipboard. Open in Codex opens an unsent local composer. Both include the
          task ID, visible title, notes, checklist, authenticated attachment links, and any optional
          before/after messages saved on your device. Visible text may include content originally
          copied from Google Calendar. Attachment links require your existing Uredan authentication
          and grant no access by themselves. You choose the receiving client, review the content,
          and submit it there yourself; Uredan never submits the prompt or starts work
          automatically. Before sharing, use a client whose training, retention, and workspace
          settings are appropriate for the content. Uredan cannot enforce those settings for a local
          export. Assistant copy settings apply only to these two actions.
        </p>
        <p>
          Outside the protected OpenAI client, explicit owner-directed local exports, and other
          recipients and limited circumstances listed above, Uredan does not disclose Google user
          data to external AI clients, browser push services, unrelated integration providers,
          advertisers, data brokers, information resellers, or credit and lending providers. We do
          not sell it or use or transfer it for advertising, credit decisions, or lending. We do not
          use or transfer Google user data to develop, improve, or train generalized or
          non-personalized artificial-intelligence or machine-learning models.
        </p>
        <p>
          Uredan&apos;s use and transfer of information received from Google Workspace APIs adheres
          to the{" "}
          <a
            href="https://developers.google.com/terms/api-services-user-data-policy"
            target="_blank"
            rel="noreferrer"
          >
            Google API Services User Data Policy
          </a>
          , including its Limited Use requirements.
        </p>
      </section>

      <section>
        <h2>5. Service providers</h2>
        <p>
          Uredan uses carefully selected infrastructure and service providers. These currently
          include Neon for database and authentication, Vercel for application hosting, Google for
          sign-in, optional Google Calendar authorization and data access, and separately gated
          Gmail authorization, explicit current-message capture, and draft creation; WorkOS for
          optional external-client authorization; Vercel AI Gateway and OpenAI for the optional
          bounded task suggestions described in section 4. A separately authorized ChatGPT or Codex
          client operates under OpenAI&apos;s terms during the protected owner-cohort validation
          described in section 4. Other MCP clients and public MCP setup remain unavailable.
          Explicit local task exports follow the review boundary described in section 4. If you
          enable browser reminders, your browser&apos;s push service also processes the subscription
          endpoint and delivery request. They process information under their own terms or our
          instructions, depending on their role.
        </p>
        <p>
          Vercel Blob stores uploaded task attachments. UIER provides the feedback and review tool;
          its screenshot storage uses Azure Blob. Support email and feedback records are handled
          separately from your planner account; Google processes the operator's support email. Do
          not use those channels to share Google Calendar or Gmail data, secrets, or sensitive task
          content.
        </p>
        <p>
          Only the recipients and limited circumstances identified in section 4 receive Google user
          data. Browser push services do not receive Google user data from Uredan.
        </p>
      </section>

      <section>
        <h2>6. Retention</h2>
        <p>
          Planner data is kept while your account remains open. When you delete the account, we
          remove the account's product records through the account-deletion process. Physical
          attachment-file cleanup runs separately and retries failures; an outage or cleanup backlog
          can delay removal from storage. Limited records needed for security, handling a request,
          dispute resolution, or another applicable legal obligation may be retained separately for
          that purpose. Our database provider keeps point-in-time restore history for a limited
          window, currently at least seven days, so deleted planner data remains in that restore
          history until the window passes. A data export you download is your own copy; deleting
          your account does not remove a file already saved to your device.
        </p>
        <p>
          Support correspondence and feedback submissions are kept separately for as long as needed
          to investigate and resolve the request and meet applicable obligations. Deleting a planner
          account does not automatically erase a separate email thread or UIER feedback submission.
          Include those records in a privacy request if you want us to review their deletion, and we
          will explain any applicable retention requirement.
        </p>
        <p>
          Google Calendar event projections are limited to the planning window around today. An
          event projection that has not been confirmed for 30 days is removed. Disabling a calendar
          or disconnecting an account removes the affected local choices, credentials, and event
          projections after the server confirms the change. An exact shared event may remain if
          another connected account still provides selected access to it.
        </p>
        <p>
          A task you explicitly create from a Calendar event is separate ordinary planner data. It
          keeps the copied event title and chosen planned date; a timed event also supplies a
          planned start and planned-duration minutes. Each copied task field remains until you
          change that field, permanently delete the task, or delete your Uredan account. Moving the
          task to Trash does not erase these fields; Trash retains it until permanent deletion.
        </p>
        <p>
          Choosing <strong>Unlink</strong> removes the task&apos;s current Calendar origin, source
          link, and event association, but it does not erase the copied task fields. Disconnecting a
          Calendar account removes that connection&apos;s credentials, selections, and event
          projections, but it does not alter a task already created from an event or remove that
          task&apos;s Calendar origin and source link. You can separately Unlink, edit, move to
          Trash, or permanently delete that task. Duplicating it creates a separate unlinked task
          that keeps ordinary copied fields including its title, planned date, and duration when
          present, but not its Calendar source link or planned start. Those duplicated fields follow
          the same edit, permanent-deletion, and account-deletion retention rules.
        </p>
        <p>
          An explicit Gmail capture retains the exact message and thread identifiers, bounded
          subject and reply metadata, validated account-aware backlink, capture timestamps, source
          state, and a content-free interaction receipt with the linked task. The task and source
          remain local Uredan data when completed, moved, or recoverably trashed. Disconnect removes
          the credential, account label, permission state, retained subject, and future-draft reply
          metadata and makes the source action unavailable; it does not change the task or Gmail.
          Removing the Gmail link follows Uredan&apos;s recoverable unlink flow. Permanent task
          deletion removes the link and eligible unreferenced Gmail source identity, and Uredan
          account deletion removes the remaining Gmail capture data. Neither action deletes or
          changes a Gmail message.
        </p>
        <p>
          A temporary Gmail authorization transaction stores its encrypted OAuth handshake and
          bounded outcome metadata and expires after 15 minutes. Owner-independent cleanup runs
          hourly and normally deletes expired transactions in the next sweep; an outage or
          bounded-cleanup backlog can delay physical deletion, so Uredan does not promise an exact
          deletion time.
        </p>
        <p>
          A reviewed Gmail draft&apos;s exact To, Cc, Bcc, subject, body, and trusted thread context
          are stored only inside an encrypted replay command. The current replay window is 24 hours,
          and the application refuses any configured replay window longer than seven days. An
          owner-independent cleanup runs hourly and normally erases expired command ciphertext in
          the next sweep; an outage or a bounded-cleanup backlog can delay physical deletion. Before
          erasing a command that may have reached Gmail, Uredan records a content-free{" "}
          <strong>Creation uncertain</strong> receipt so that the same idempotency key cannot call
          Gmail again.
        </p>
        <p>
          A durable draft receipt contains no recipient, subject, body, MIME content, credential,
          raw provider response, or provider exception. It retains only the owner-scoped task,
          connection and permission-revision binding, version and content digests, UUID idempotency
          key, acknowledged or uncertain status, bounded timestamps, and, after acknowledgement, the
          provider draft ID and a validated safe link when available. It can remain after task
          deletion or Gmail disconnect so a replay cannot create a duplicate, and is deleted with
          the Uredan account. Disconnect purges retained encrypted commands, removes the local Gmail
          credential, account label, permission state, and provider configuration after server
          confirmation, and does not delete or change a Gmail draft.
        </p>
        <p>
          When optional built-in task suggestions are enabled, application and Vercel AI Gateway
          request logs do not store prompt content. Uredan may retain content-free operational
          records such as a request identifier, model, token counts, latency, outcome, and a one-way
          owner pseudonym. As described in section 4, Uredan does not claim Zero Data Retention:
          OpenAI may retain API inputs and outputs in its default abuse-monitoring logs for up to 30
          days unless longer retention is legally required.
        </p>
      </section>

      <section>
        <h2>7. International transfers</h2>
        <p>
          The current production database and application server functions run in US East. Our
          providers may also process information in other countries outside your own. Contact{" "}
          <Link href="/support">Uredan support</Link> to ask about the providers, processing
          locations, and transfer safeguards applicable to your information.
        </p>
      </section>

      <section>
        <h2>8. Your choices and rights</h2>
        <p>
          Depending on where you live, you may have rights to access, correct, delete, restrict,
          object to, or receive a portable copy of personal information, and to complain to a
          data-protection authority. You can change planner information directly. In account
          settings you can download a portable, machine-readable JSON copy of your tasks, Lists,
          labels, statuses, and planning preferences, and delete your account. The export excludes
          sign-in credentials, connected-account tokens and attachment file contents, and remains
          available when your planner is read-only. When AI access is available to you, a client you
          authorized with both task and preference read permissions can request the same copy. You
          can choose individual calendars, disconnect a Google Calendar account in Integrations, and
          also revoke Uredan in your Google Account access controls. If the separately gated Gmail
          connection is available to you, you decide whether to connect each account, whether to
          invoke current-message capture for a message already in view, and whether to request its
          separate restricted draft permission. You can remove a retained Gmail source link without
          changing Gmail. Disconnect first purges retained encrypted commands and removes the local
          connection. Only after that local cleanup succeeds does Uredan ask Google to revoke the
          grant. When Google cannot confirm remote revocation, Uredan reports it as unconfirmed
          rather than claiming success, and you can revoke Uredan directly in Google Account access
          controls. A local cleanup failure keeps the connection and skips remote revocation rather
          than claiming that it was removed. Denying or revoking draft permission leaves ordinary
          Uredan tasks unchanged. You may also revoke an authorized MCP client in Settings; its
          ninth external-draft permission does not bypass the Gmail connection, rollout, exact
          review, or confirmation requirements. When built-in task suggestions are available, you
          choose whether to request a manual suggestion; automatic new-task duration is on by
          default and can be disabled in Planning settings. You can disable browser reminders in
          Uredan settings and in your browser or operating system. Use{" "}
          <Link href="/support">Uredan support</Link> for another privacy request.
        </p>
        <p>
          You do not need to sign in to contact us. Before disclosing personal information or
          changing an account on request, we verify ownership using proportionate information; we do
          not ask for your password or sign-in tokens. Where the GDPR applies, we respond without
          undue delay and within one month of receiving a rights request. If complexity or the
          number of requests requires up to two further months, we explain the extension within the
          first month. If we cannot act on your request, we explain the reason and your options to
          complain to a supervisory authority or seek a judicial remedy.
        </p>
      </section>

      <section>
        <h2>9. Cookies and local storage</h2>
        <p>
          Uredan uses strictly necessary cookies or similar storage to maintain authentication,
          security, essential preferences, offline task access, and a bounded read-only cache of
          Calendar events you requested. Calendar cache data is owner- and session-bound and is
          cleared when the corresponding calendar or account access is removed. If we introduce
          optional analytics or advertising technologies, we will update this notice and request
          consent where the law requires it.
        </p>
      </section>

      <section>
        <h2>10. Security</h2>
        <p>
          We use access controls, encrypted connections, environment isolation, and monitoring
          intended to protect personal information. Google Calendar refresh credentials are
          encrypted at rest and isolated from Uredan sign-in credentials. Gmail credentials and
          reviewed-draft replay commands use separate encrypted envelopes and keyrings and are not
          reused from sign-in or Calendar connections. No security measure is perfect, so please
          keep your Google account secure and report suspected unauthorized access promptly.
        </p>
      </section>

      <section>
        <h2>11. Changes and contact</h2>
        <p>
          We may update this notice as Uredan changes. Material updates will be communicated through
          the service or another reasonable channel. Privacy questions can be submitted through{" "}
          <Link href="/support">Uredan support</Link>.
        </p>
      </section>
    </article>
  );
}
