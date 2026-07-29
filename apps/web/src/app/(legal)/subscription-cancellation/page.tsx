import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Subscriptions and cancellation",
  description: "Uredan subscription prices, renewals, trial, and cancellation terms.",
  alternates: {
    canonical: "/subscription-cancellation"
  }
};

export default function SubscriptionCancellationPage() {
  return (
    <article className="legal-document">
      <header>
        <p className="section-kicker">Billing</p>
        <h1>Subscriptions and cancellation</h1>
        <p className="legal-updated">Last updated July 27, 2026</p>
      </header>

      <div className="legal-summary">
        <strong>The essentials</strong>
        <p>
          The trial is free and cardless. Weekly billing is €9.99. Annual billing is €407.49
          upfront, equivalent to €7.99 per week.
        </p>
      </div>

      <section>
        <h2>1. Three-day free trial</h2>
        <p>
          Your trial starts when you first enter the authenticated Uredan app and lasts exactly 72
          hours. It requires no payment method and does not convert automatically. You receive full
          planner access during the trial.
        </p>
        <p>
          If you do not subscribe, the planner becomes read-only at trial expiry. Your tasks remain
          visible and are not deleted. If you subscribe before expiry, billing starts immediately
          and the remaining trial time ends.
        </p>
      </section>

      <section>
        <h2>2. Subscription choices</h2>
        <div className="legal-price-table">
          <div>
            <strong>Weekly</strong>
            <span>€9.99 every week</span>
          </div>
          <div>
            <strong>Annual</strong>
            <span>€407.49 every year</span>
          </div>
        </div>
        <p>
          The annual price is displayed as €7.99/week for comparison. It is one annual payment of
          €407.49—not a weekly charge. The weekly figure is display copy; checkout clearly shows the
          single annual charge before payment.
        </p>
        <p>
          Prices are denominated in EUR. The hosted checkout shows the final amount, applicable tax
          treatment, merchant details, and renewal cadence before you confirm payment.
        </p>
      </section>

      <section>
        <h2>3. Automatic renewal</h2>
        <p>
          A paid subscription renews automatically on the same weekly or annual cadence until
          cancelled. The payment method held by the merchant of record is charged at renewal. You
          can review the next renewal date and current status in billing settings.
        </p>
      </section>

      <section>
        <h2>4. Cancellation</h2>
        <p>
          You can cancel through the hosted billing-management link in account settings.
          Cancellation stops the next renewal. It does not remove access immediately: you keep full
          planner access until the end of the period already paid for.
        </p>
        <p>
          After that period, Uredan becomes read-only and preserves your existing tasks. Deleting
          the account also attempts to cancel any renewable subscription before product data is
          removed.
        </p>
      </section>

      <section>
        <h2>5. Failed payments</h2>
        <p>
          If a renewal payment fails, we or the merchant of record may retry the payment and ask you
          to update your payment method. Uredan provides a 72-hour grace period before becoming
          read-only. Access is restored when payment is confirmed.
        </p>
      </section>

      <section>
        <h2>6. Plan changes and pricing updates</h2>
        <p>
          Switching directly between weekly and annual plans is not initially supported. Cancel the
          current plan and choose another after the paid period ends. If subscription pricing
          changes, existing subscribers receive reasonable advance notice before the new price
          applies at a renewal.
        </p>
      </section>

      <section>
        <h2>7. Refunds</h2>
        <p>
          Payments are subject to our <Link href="/refunds">refund policy</Link>, the merchant of
          record&apos;s terms, and mandatory consumer rights that apply where you live.
        </p>
      </section>
    </article>
  );
}
