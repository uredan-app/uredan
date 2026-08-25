import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Terms of service",
  description: "The terms that govern your use of Uredan.",
  alternates: {
    canonical: "/terms"
  }
};

export default function TermsPage() {
  return (
    <article className="legal-document">
      <header>
        <p className="section-kicker">Legal</p>
        <h1>Terms of service</h1>
        <p className="legal-updated">Last updated August 25, 2026</p>
      </header>

      <div className="legal-summary">
        <strong>In plain language</strong>
        <p>
          Uredan helps you plan tasks. Keep your account secure, use the service lawfully, and
          review the renewal total before subscribing.
        </p>
      </div>

      <section>
        <h2>1. Agreement</h2>
        <p>
          These terms govern your access to and use of the Uredan website, planner, and related
          services. By creating an account or using Uredan, you agree to these terms and our{" "}
          <Link href="/privacy">privacy notice</Link>. If you do not agree, do not use the service.
        </p>
      </section>

      <section>
        <h2>2. Your account</h2>
        <p>
          Uredan is currently intended for individual users who can legally enter into a contract.
          You sign in through Google and are responsible for maintaining control of that Google
          account. Tell us promptly through <Link href="/support">Uredan support</Link> if you
          believe access has been compromised.
        </p>
      </section>

      <section>
        <h2>3. The service</h2>
        <p>
          Uredan provides task capture, daily planning, task movement, completion, and rollover. We
          may improve or change features over time. We will not materially reduce a paid service
          without reasonable notice, except where a change is needed for security, legal compliance,
          or service reliability.
        </p>
      </section>

      <section>
        <h2>4. Alpha access and paid service</h2>
        <p>
          During alpha, an eligible account receives free access without providing a payment method
          and without a day limit. Alpha access remains active until subscription capability
          launches. It does not convert automatically or create a charge.
        </p>
        <p>
          When subscriptions launch, editing may require an active subscription after any available
          trial. Your existing tasks remain readable if access becomes read-only.
        </p>
        <p>
          Paid subscriptions renew automatically until cancelled. Current prices, billing intervals,
          cancellation behavior, and renewal terms are explained in our{" "}
          <Link href="/subscription-cancellation">subscription and cancellation policy</Link>. The
          checkout page shows the binding charge before you pay.
        </p>
      </section>

      <section>
        <h2>5. Acceptable use</h2>
        <p>You must not:</p>
        <ul>
          <li>Use Uredan for unlawful, fraudulent, or abusive activity.</li>
          <li>Attempt to bypass access controls, probe security, or disrupt the service.</li>
          <li>
            Use automated methods to overload, scrape, or reverse engineer the service except where
            applicable law expressly permits it.
          </li>
          <li>Upload malware or content that violates another person&apos;s rights.</li>
        </ul>
      </section>

      <section>
        <h2>6. Your content</h2>
        <p>
          You retain ownership of the task titles and notes you enter. You give us only the limited
          permission needed to host, process, secure, and display that content to you. We do not
          sell your task content.
        </p>
      </section>

      <section>
        <h2>7. Availability and changes</h2>
        <p>
          We work to keep Uredan reliable, but no online service can be guaranteed to be
          uninterrupted or error-free. We may temporarily suspend access for maintenance, security,
          or circumstances beyond our reasonable control.
        </p>
      </section>

      <section>
        <h2>8. Suspension and termination</h2>
        <p>
          You may stop using Uredan and delete your account at any time. We may suspend or terminate
          access where reasonably necessary to address a serious breach of these terms, security
          risk, fraud, or legal requirement. Where practical, we will give notice and an opportunity
          to remedy the issue.
        </p>
      </section>

      <section>
        <h2>9. Liability</h2>
        <p>
          Uredan is a planning aid, not professional, medical, financial, or legal advice. To the
          fullest extent permitted by law, we are not responsible for indirect or consequential loss
          or for decisions made from your task plan. Nothing in these terms excludes liability or
          consumer rights that cannot lawfully be excluded.
        </p>
      </section>

      <section>
        <h2>10. Changes to these terms</h2>
        <p>
          We may update these terms as the service changes. If a change materially affects your
          rights, we will provide reasonable notice. Continued use after the effective date means
          the updated terms apply.
        </p>
      </section>

      <section>
        <h2>11. Contact</h2>
        <p>
          Questions about these terms can be sent through{" "}
          <Link href="/support">Uredan support</Link>. The legal operator and merchant details
          applicable to a paid purchase also appear at checkout and on your receipt.
        </p>
      </section>
    </article>
  );
}
