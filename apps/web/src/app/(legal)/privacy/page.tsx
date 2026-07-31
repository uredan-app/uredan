import type { Metadata } from "next";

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
        <p className="legal-updated">Last updated July 29, 2026</p>
      </header>

      <div className="legal-summary">
        <strong>In plain language</strong>
        <p>
          We use the information needed to run Uredan, protect your account, and manage a
          subscription. We do not sell your task content.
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
        </ul>
      </section>

      <section>
        <h2>3. Why we use it</h2>
        <p>We process this information to:</p>
        <ul>
          <li>Authenticate you and provide the planner.</li>
          <li>Save, synchronize, and roll forward your tasks.</li>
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
        <h2>4. Service providers</h2>
        <p>
          Uredan uses carefully selected infrastructure and service providers. These currently
          include Neon for database and authentication, Vercel for application hosting, Google for
          sign-in, and Stripe Managed Payments for checkout, subscriptions, payment processing, tax,
          and merchant-of-record services. If you enable browser reminders, your browser&apos;s push
          service also processes the subscription endpoint and delivery request. They process
          information under their own terms or our instructions, depending on their role.
        </p>
      </section>

      <section>
        <h2>5. Retention</h2>
        <p>
          Planner data is kept while your account remains open. When you delete the account, we
          delete or de-identify product data within a reasonable operational period, subject to
          backups and records we must retain for security, dispute resolution, tax, accounting, or
          other legal obligations. Payment records may be retained separately by the merchant of
          record.
        </p>
      </section>

      <section>
        <h2>6. International transfers</h2>
        <p>
          Our providers may process information in countries outside your own. Where required, we
          and our providers use recognized safeguards for those transfers, such as adequacy
          decisions or standard contractual clauses.
        </p>
      </section>

      <section>
        <h2>7. Your choices and rights</h2>
        <p>
          Depending on where you live, you may have rights to access, correct, delete, restrict,
          object to, or receive a portable copy of personal information, and to complain to a
          data-protection authority. You can change planner information directly and delete your
          account from account settings. You can disable browser reminders in Uredan settings and in
          your browser or operating system. Use the support option in your account for another
          privacy request.
        </p>
      </section>

      <section>
        <h2>8. Cookies and local storage</h2>
        <p>
          Uredan uses strictly necessary cookies or similar storage to maintain authentication,
          security, and essential preferences. If we introduce optional analytics or advertising
          technologies, we will update this notice and request consent where the law requires it.
        </p>
      </section>

      <section>
        <h2>9. Security</h2>
        <p>
          We use access controls, encrypted connections, environment isolation, and monitoring
          intended to protect personal information. No security measure is perfect, so please keep
          your Google account secure and report suspected unauthorized access promptly.
        </p>
      </section>

      <section>
        <h2>10. Changes and contact</h2>
        <p>
          We may update this notice as Uredan changes. Material updates will be communicated through
          the service or another reasonable channel. Privacy questions can be submitted through the
          support option in your Uredan account.
        </p>
      </section>
    </article>
  );
}
