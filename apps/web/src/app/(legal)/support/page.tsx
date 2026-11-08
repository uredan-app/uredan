import type { Metadata } from "next";
import Link from "next/link";

import { buildSeoMetadata } from "@/lib/seo";

const supportEmail = "support@uredan.com";
const supportHref = `mailto:${supportEmail}?subject=Uredan%20support%20request`;

export const metadata: Metadata = buildSeoMetadata({
  title: "Support",
  description: "Get help with Uredan, account access, privacy, or connected AI clients.",
  pathname: "/support"
});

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
          planner, privacy, or a connected AI client.
        </p>
      </div>

      <section>
        <h2>Contact support</h2>
        <p>
          Email <a href={supportHref}>{supportEmail}</a>. The address stays visible so you can copy
          it if this device does not have a mail app configured. Uredan's operator handles account,
          privacy, and security requests sent to this address.
        </p>
        <p>
          Choose a subject to help us route your request. Each link uses the same support address.
        </p>
        <ul>
          <li>
            <a href={`mailto:${supportEmail}?subject=Uredan%20account%20access`}>Account access</a>
            {" — "}sign-in problems or an account you cannot access.
          </li>
          <li>
            <a href={`mailto:${supportEmail}?subject=Uredan%20privacy%20request`}>
              Privacy request
            </a>
            {" — "}access, correction, portability, deletion, or another information right.
          </li>
          <li>
            <a href={`mailto:${supportEmail}?subject=Uredan%20security%20report`}>
              Security report
            </a>
            {" — "}suspected unauthorized access or a vulnerability. Describe the affected surface
            without sending a working exploit, another person's data, or a secret.
          </li>
        </ul>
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
        <h2>Privacy and security</h2>
        <p>
          Read the <Link href="/privacy">privacy notice</Link> for information choices and requests.
          If you can sign in, Settings → Account offers a data export and account deletion. You can
          still email us if you cannot sign in. Before releasing personal information or acting on
          an account request, we may need to verify that the account is yours. We ask only for
          information proportionate to that check; do not email identity documents unless we have
          agreed a suitable secure route.
        </p>
        <p>
          If you believe someone has accessed your account without permission, secure the connected
          Google account first and contact Uredan support promptly.
        </p>
      </section>

      <section>
        <h2>Keep sensitive information out of email</h2>
        <p>
          Do not send passwords, OAuth authorization codes, access or refresh tokens, client
          secrets, payment details, or sensitive task content. Describe the smallest reproducible
          example and redact personal information that is not needed to investigate it. Check any
          screenshot or page capture before sharing it through email or the feedback tool.
        </p>
      </section>
    </article>
  );
}
