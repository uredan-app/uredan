import type { Metadata } from "next";
import Link from "next/link";

const supportEmail = "support@uredan.com";
const supportHref = `mailto:${supportEmail}?subject=Uredan%20support%20request`;

export const metadata: Metadata = {
  title: "Support",
  description: "Get help with Uredan, account access, billing, privacy, or connected AI clients.",
  alternates: {
    canonical: "/support"
  },
  openGraph: {
    title: "Uredan support",
    description: "Get help with Uredan, account access, billing, privacy, or connected AI clients.",
    url: "/support"
  }
};

export default function SupportPage() {
  return (
    <article className="legal-document">
      <header>
        <p className="section-kicker">Help</p>
        <h1>Uredan support</h1>
      </header>

      <div className="legal-summary">
        <strong>Start here</strong>
        <p>
          Find the relevant Uredan guidance below, or email us for help with an account, the
          planner, billing, privacy, or a connected AI client.
        </p>
      </div>

      <section>
        <h2>Contact support</h2>
        <p>
          Email <a href={supportHref}>{supportEmail}</a>. The address stays visible so you can copy
          it if this device does not have a mail app configured.
        </p>
        <p>
          To help us understand the problem, include the affected Uredan surface or connected
          client, its version if available, the step that failed, and the exact error message. A
          privacy-safe request ID is useful when Uredan shows one.
        </p>
      </section>

      <section>
        <h2>AI access and connected clients</h2>
        <p>
          ChatGPT and Codex reconnection is available only to the approved protected-production
          owner cohort. Google has approved Uredan&apos;s read-only Calendar data-access review, but
          public setup, Claude, Cursor, generic clients, and Uredan&apos;s separate assistant
          handoffs remain unavailable behind their own release gates. Read the current{" "}
          <Link href="/ai">AI access status</Link>. For help with an earlier authorization, email
          support and name the client you used.
        </p>
      </section>

      <section>
        <h2>Subscriptions, cancellation, and refunds</h2>
        <p>
          Review the{" "}
          <Link href="/subscription-cancellation">subscription and cancellation policy</Link> for
          renewal and access rules. For a charge or refund question, see the{" "}
          <Link href="/refunds">refund policy</Link> and include only the receipt or transaction
          identifier needed to locate the purchase.
        </p>
      </section>

      <section>
        <h2>Privacy and security</h2>
        <p>
          Read the <Link href="/privacy">privacy notice</Link> for information choices and requests.
          If you believe someone has accessed your account without permission, secure the connected
          Google account first and contact Uredan support promptly.
        </p>
      </section>

      <section>
        <h2>Keep sensitive information out of email</h2>
        <p>
          Do not send passwords, OAuth authorization codes, access or refresh tokens, client
          secrets, full task content, or full card numbers. Describe the smallest reproducible
          example and redact personal information that is not needed to investigate it.
        </p>
      </section>
    </article>
  );
}
