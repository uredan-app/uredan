import { Logo } from "@uredan/brand";
import { AlphaFlag } from "@uredan/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { getViewerSession } from "@/lib/runtime";
import { isMockAuthMode } from "@/lib/runtime";

import { safeSignInReturnTo } from "./safe-return-to";
import { SignInClient } from "./sign-in-client";

export const metadata: Metadata = {
  title: "Sign in"
};

function SignInLoading() {
  return (
    <main
      className="uredan-app-canvas grid min-h-dvh place-items-center pb-[max(3rem,env(safe-area-inset-bottom))] pl-[max(1.25rem,env(safe-area-inset-left))] pr-[max(1.25rem,env(safe-area-inset-right))] pt-[max(3rem,env(safe-area-inset-top))]"
      data-uredan-theme-scope
      data-visual-theme="neutral"
      aria-label="Loading sign in"
    >
      <section
        className="w-full max-w-sm rounded-2xl border bg-card p-7 shadow-[var(--uredan-shadow-overlay)] sm:p-9"
        role="status"
      >
        <span className="sr-only">Loading sign in…</span>
        <div className="h-9 w-24 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
        <div className="mt-7 h-8 w-56 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
        <div className="mt-3 h-12 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
        <div className="mt-6 h-11 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" />
      </section>
    </main>
  );
}

async function SignInContent({
  searchParams
}: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const { headers } = await import("next/headers");
  const session = await getViewerSession(new Headers(await headers()));
  const returnTo = safeSignInReturnTo((await searchParams).returnTo);
  const websiteUrl = process.env.NEXT_PUBLIC_WEB_URL?.replace(/\/$/, "") ?? "http://localhost:3001";

  if (session && !isMockAuthMode()) redirect(returnTo);

  return (
    <main
      className="uredan-app-canvas grid min-h-dvh place-items-center pb-[max(3rem,env(safe-area-inset-bottom))] pl-[max(1.25rem,env(safe-area-inset-left))] pr-[max(1.25rem,env(safe-area-inset-right))] pt-[max(3rem,env(safe-area-inset-top))]"
      data-uredan-theme-scope
      data-visual-theme="neutral"
    >
      <section className="w-full max-w-sm rounded-2xl border bg-card p-7 text-card-foreground shadow-[var(--uredan-shadow-overlay)] sm:p-9">
        <div className="flex items-center gap-2">
          <Link
            href="/"
            aria-label="Uredan home"
            className="inline-flex rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Logo appearance="day" size={36} variant="mark" title="Uredan" />
          </Link>
          <AlphaFlag />
        </div>
        <h1 className="mt-7 text-2xl font-semibold tracking-tight">Make space for now.</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Sign in for free alpha access. There is no time limit until subscriptions launch.
        </p>
        <SignInClient returnTo={returnTo} mock={isMockAuthMode()} />
        <p className="mt-6 text-center text-xs leading-5 text-muted-foreground">
          By continuing, you agree to our{" "}
          <a className="underline underline-offset-4" href={`${websiteUrl}/terms`}>
            terms
          </a>{" "}
          and{" "}
          <a className="underline underline-offset-4" href={`${websiteUrl}/privacy`}>
            privacy policy
          </a>
          .
        </p>
      </section>
    </main>
  );
}

export default function SignInPage({
  searchParams
}: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  return (
    <Suspense fallback={<SignInLoading />}>
      <SignInContent searchParams={searchParams} />
    </Suspense>
  );
}
