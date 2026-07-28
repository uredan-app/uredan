import { Logo } from "@nunc/brand";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { getViewerSession } from "@/lib/runtime";
import { isMockAuthMode } from "@/lib/runtime";

import { SignInClient } from "./sign-in-client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sign in"
};

function safeReturnTo(value: string | string[] | undefined): string {
  const candidate = Array.isArray(value) ? value[0] : value;
  return candidate?.startsWith("/") && !candidate.startsWith("//") ? candidate : "/planner";
}

export default async function SignInPage({
  searchParams
}: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const { headers } = await import("next/headers");
  const session = await getViewerSession(new Headers(await headers()));
  const returnTo = safeReturnTo((await searchParams).returnTo);
  const websiteUrl = process.env.NEXT_PUBLIC_WEB_URL?.replace(/\/$/, "") ?? "http://localhost:3001";

  if (session && !isMockAuthMode()) redirect(returnTo);

  return (
    <main className="grid min-h-dvh place-items-center bg-stone-50 pb-[max(3rem,env(safe-area-inset-bottom))] pl-[max(1.25rem,env(safe-area-inset-left))] pr-[max(1.25rem,env(safe-area-inset-right))] pt-[max(3rem,env(safe-area-inset-top))]">
      <section className="w-full max-w-sm rounded-2xl border border-stone-200 bg-white p-7 shadow-[0_18px_60px_rgba(28,25,23,0.08)] sm:p-9">
        <Link href="/" aria-label="Nunc home" className="inline-flex">
          <Logo appearance="day" size={36} variant="mark" title="Nunc" />
        </Link>
        <h1 className="mt-7 text-2xl font-semibold tracking-tight">Make space for now.</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Sign in to start your free 3-day trial. No card required.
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
