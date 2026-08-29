import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy notice",
  description: "How Uredan collects, uses, and protects personal information.",
  alternates: {
    canonical: "/privacy"
  }
};

export default function PrivacyPage() {
  return (
    <article className="legal-document">
      <header>
        <p className="section-kicker">Legal</p>
        <h1>Privacy notice</h1>
        <p className="legal-updated">Last updated August 29, 2026</p>
      </header>

      <div className="legal-summary">
        <strong>In plain language</strong>
        <p>
          We use the information needed to run Uredan, protect your account, show Google Calendar
          events you explicitly connect, and manage a subscription. We do not sell your task or
          Google Calendar content.
        </p>
      </div>

      <section>
        <h2>1. Who controls your information</h2>
        <p>
          Uredan is responsible for the personal information used to operate the planner. For a paid
          purchase, the merchant of record identified at checkout independently processes payment,
          tax, and transaction information under its own privacy terms.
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
            <strong>Subscription information:</strong> customer and subscription identifiers, plan,
            status, renewal date, and cancellation state. We do not receive or store your full card
            number.
          </li>
          <li>
            <strong>Technical information:</strong> security logs, device and browser information,
            IP address, and service errors needed to protect and operate Uredan.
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
        </ul>
      </section>

      <section>
        <h2>3. Why we use it</h2>
        <p>We process this information to:</p>
        <ul>
          <li>Authenticate you and provide the planner.</li>
          <li>Save, synchronize, and roll forward your tasks.</li>
          <li>
            Show selected Google Calendar events read-only beside your tasks and keep that view
            synchronized across your signed-in devices.
          </li>
          <li>Deliver browser reminders that you explicitly enable.</li>
          <li>Administer alpha access, future trials, subscriptions, and customer support.</li>
          <li>Secure, debug, and improve service reliability.</li>
          <li>Meet legal, tax, accounting, and fraud-prevention obligations.</li>
        </ul>
        <p>
          Depending on your location and the activity, our legal basis is performance of our
          contract, legitimate interests in operating and securing Uredan, compliance with law, or
          consent where required.
        </p>
      </section>

      <section>
        <h2>4. Google Calendar data</h2>
        <p>
          Connecting Google Calendar is optional and separate from signing in to Uredan. Uredan
          requests read-only access to your calendar list and events. It uses calendar-list data to
          let you choose calendars. It uses the selected, privacy-minimized event projections only
          to show events in Planner, Plan, and Timeline; let you explicitly create a separate Uredan
          task from an event; let derived automatic task placement avoid timed events that Google
          marks Busy; and, if you separately authorize Calendar access for an external client,
          answer your request through Uredan&apos;s MCP access. Uredan cannot create, edit, delete,
          accept, or decline Google Calendar events.
        </p>
        <p>
          <strong>Who receives Google user data.</strong> Uredan shares, transfers, or otherwise
          discloses Google account information and Google Calendar data only to the following
          recipients and only for the purposes stated:
        </p>
        <ul>
          <li>
            <strong>Google:</strong> Google provides sign-in, Calendar authorization, and the
            Calendar API from which Uredan requests the data you authorize.
          </li>
          <li>
            <strong>Vercel and Neon:</strong> Vercel hosts Uredan and processes sign-in and Calendar
            requests and responses. Neon provides database and authentication infrastructure where
            Google account identifiers, encrypted Calendar credentials, calendar selections, and
            bounded event projections are stored. They process Google user data on Uredan&apos;s
            behalf only to host, store, secure, and operate the user-facing sign-in and Calendar
            features.
          </li>
          <li>
            <strong>WorkOS:</strong> if you authorize an external client to use Uredan through MCP,
            WorkOS processes your Uredan owner identifier and Google-authenticated email address to
            complete that authorization. WorkOS does not receive your Calendar credentials or event
            projection.
          </li>
          <li>
            <strong>An external client you authorize:</strong> if you separately connect an AI
            assistant or another client through Uredan&apos;s MCP access and explicitly grant it
            Calendar access, Uredan returns the same bounded event projection to that client only
            when it acts on your request. Existing client grants receive no Calendar access
            automatically. The client is chosen by you and its provider&apos;s privacy terms also
            apply. Uredan permits the client to process the projection only to provide the specific
            user-facing feature you requested; Uredan does not authorize the client to retain or use
            it for another purpose.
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
          Outside the recipients and limited circumstances listed above, Uredan does not disclose
          Google user data to Stripe, browser push services, unrelated integration providers,
          advertisers, data brokers, information resellers, or credit and lending providers. We do
          not sell it or use or transfer it for advertising, credit decisions, or lending. We do not
          use or transfer Google user data to develop, improve, or train generalized or
          non-personalized artificial-intelligence or machine-learning models, and Uredan does not
          permit an authorized external client to do so.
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
          sign-in and optional Google Calendar authorization and data access, WorkOS for optional
          external-client authorization, and Stripe Managed Payments for checkout, subscriptions,
          payment processing, tax, and merchant-of-record services. If you enable browser reminders,
          your browser&apos;s push service also processes the subscription endpoint and delivery
          request. They process information under their own terms or our instructions, depending on
          their role.
        </p>
        <p>
          Only the recipients and limited circumstances identified in section 4 receive Google user
          data. Stripe and browser push services do not receive Google user data.
        </p>
      </section>

      <section>
        <h2>6. Retention</h2>
        <p>
          Planner data is kept while your account remains open. When you delete the account, we
          delete or de-identify product data within a reasonable operational period, subject to
          backups and records we must retain for security, dispute resolution, tax, accounting, or
          other legal obligations. Payment records may be retained separately by the merchant of
          record.
        </p>
        <p>
          Google Calendar event projections are limited to the planning window around today. An
          event projection that has not been confirmed for 30 days is removed. Disabling a calendar
          or disconnecting an account removes the affected local choices, credentials, and event
          projections after the server confirms the change. An exact shared event may remain if
          another connected account still provides selected access to it.
        </p>
      </section>

      <section>
        <h2>7. International transfers</h2>
        <p>
          Our providers may process information in countries outside your own. Where required, we
          and our providers use recognized safeguards for those transfers, such as adequacy
          decisions or standard contractual clauses.
        </p>
      </section>

      <section>
        <h2>8. Your choices and rights</h2>
        <p>
          Depending on where you live, you may have rights to access, correct, delete, restrict,
          object to, or receive a portable copy of personal information, and to complain to a
          data-protection authority. You can change planner information directly and delete your
          account from account settings. You can choose individual calendars, disconnect a Google
          Calendar account in Integrations, and also revoke Uredan in your Google Account access
          controls. You can disable browser reminders in Uredan settings and in your browser or
          operating system. Use <Link href="/support">Uredan support</Link> for another privacy
          request.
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
          encrypted at rest and isolated from Uredan sign-in credentials. No security measure is
          perfect, so please keep your Google account secure and report suspected unauthorized
          access promptly.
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
