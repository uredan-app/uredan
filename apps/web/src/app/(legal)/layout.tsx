import Link from "next/link";
import type { ReactNode } from "react";

import { ArrowLeft } from "lucide-react";

export default function LegalLayout({ children }: { children: ReactNode }) {
  return (
    <main className="legal-main" id="main-content" tabIndex={-1}>
      <div className="site-shell legal-shell">
        <Link className="legal-back" href="/">
          <ArrowLeft aria-hidden="true" size={16} />
          Back to Uredan
        </Link>
        {children}
      </div>
    </main>
  );
}
