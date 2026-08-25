import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Refund policy",
  description: "How refund requests for Uredan subscriptions are handled.",
  alternates: {
    canonical: "/refunds"
  }
};

export default function RefundsPage() {
  return (
    <article className="legal-document">
      <header>
        <p className="section-kicker">Billing</p>
        <h1>Refund policy</h1>
        <p className="legal-updated">Last updated August 25, 2026</p>
      </header>

      <div className="legal-summary">
        <strong>Start with free alpha access</strong>
        <p>
          Use free alpha access without a day limit until subscriptions launch. Once purchased,
          subscriptions provide access for the period shown at checkout.
        </p>
      </div>

      <section>
        <h2>1. General policy</h2>
        <p>
          Subscription charges are generally non-refundable after the paid period begins, except
          where this policy, the merchant of record&apos;s terms, or applicable law requires
          otherwise. Cancellation stops a future renewal but does not automatically refund the
          current paid period.
        </p>
      </section>

      <section>
        <h2>2. Billing mistakes and service problems</h2>
        <p>
          Please request help if you were charged more than once for the same period, charged after
          a timely cancellation, unable to use the paid service because of a verified Uredan outage,
          or believe a charge was unauthorized. We will review the circumstances with the merchant
          of record.
        </p>
      </section>

      <section>
        <h2>3. Mandatory consumer rights</h2>
        <p>
          Nothing in this policy limits a refund, cooling-off period, withdrawal right, warranty, or
          other remedy that cannot be excluded under the law where you live. Checkout may ask for
          acknowledgements required to begin supplying a digital service immediately.
        </p>
      </section>

      <section>
        <h2>4. How to request a refund</h2>
        <p>
          Start with <Link href="/support">Uredan support</Link>, the billing link in your account,
          or the contact link shown on your payment receipt. Include the receipt or transaction
          identifier and a short explanation. Do not send full card numbers or other sensitive
          payment credentials.
        </p>
      </section>

      <section>
        <h2>5. Processing</h2>
        <p>
          The merchant of record processes approved refunds to the original payment method. Bank and
          card-network processing times vary. A refund may end paid access for the refunded period.
        </p>
      </section>

      <section>
        <h2>6. Renewals</h2>
        <p>
          To avoid another charge, cancel before the renewal date shown in billing settings. See the{" "}
          <Link href="/subscription-cancellation">subscription and cancellation policy</Link> for
          the renewal and access rules.
        </p>
      </section>
    </article>
  );
}
