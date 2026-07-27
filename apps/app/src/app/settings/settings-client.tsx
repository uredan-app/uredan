"use client";

import type { BillingMode } from "@/lib/billing-mode";
import { getAuthClient } from "@nunc/auth/client";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  PricingCard,
  type PricingPlan,
  type PricingPlanKey,
  buttonVariants,
  cn
} from "@nunc/ui";
import { ArrowLeftIcon, ExternalLinkIcon, LogOutIcon, Trash2Icon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

const plans: PricingPlan[] = [
  {
    key: "weekly_eur",
    name: "Weekly",
    price: "€9.99",
    interval: "/ week",
    description: "A flexible weekly subscription.",
    billingNote: "€9.99 charged every week",
    features: ["Full planner access", "Braindump and rollover", "Cancel any time"]
  },
  {
    key: "annual_eur",
    name: "Annual",
    price: "€7.99",
    interval: "/ week",
    description: "One annual payment, with the lowest weekly equivalent.",
    weeklyEquivalent: "€7.99/week equivalent",
    billingNote: "€407.49 charged once per year",
    badge: "Best value",
    features: ["Full planner access", "Braindump and rollover", "Best annual value"]
  }
];

export type SettingsClientProps = {
  user: { name: string; email: string };
  subscription: {
    plan: PricingPlanKey | null;
    status: string;
    periodEnd: string | null;
    hasBillingAccount: boolean;
  };
  billingMode: BillingMode;
};

export function SettingsClient({ user, subscription, billingMode }: SettingsClientProps) {
  const [checkoutPlan, setCheckoutPlan] = useState<PricingPlanKey | null>(null);
  const [portalPending, setPortalPending] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const billingUnavailable = billingMode === "disabled";

  async function openEndpoint(path: string, body?: object) {
    const response = await fetch(path, {
      method: "POST",
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
    const payload = (await response.json()) as { url?: string; error?: string };
    if (!response.ok || !payload.url) throw new Error(payload.error ?? "The request failed.");
    window.location.assign(payload.url);
  }

  async function startCheckout(plan: PricingPlanKey) {
    setError(null);
    setCheckoutPlan(plan);
    try {
      await openEndpoint("/api/billing/checkout", { plan });
    } catch (checkoutError) {
      setError(checkoutError instanceof Error ? checkoutError.message : "Checkout failed.");
      setCheckoutPlan(null);
    }
  }

  async function openPortal() {
    setError(null);
    setPortalPending(true);
    try {
      await openEndpoint("/api/billing/portal");
    } catch (portalError) {
      setError(portalError instanceof Error ? portalError.message : "Billing portal failed.");
      setPortalPending(false);
    }
  }

  async function signOut() {
    setError(null);
    try {
      await getAuthClient().signOut();
      window.location.assign("/sign-in");
    } catch (signOutError) {
      setError(signOutError instanceof Error ? signOutError.message : "Sign out failed.");
    }
  }

  async function deleteAccount() {
    setDeleting(true);
    setError(null);
    try {
      const response = await fetch("/api/account", { method: "DELETE" });
      if (!response.ok) {
        const payload = (await response.json()) as { error?: string };
        throw new Error(payload.error ?? "Account deletion failed.");
      }
      window.location.assign("/sign-in?deleted=1");
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Account deletion failed.");
      setDeleting(false);
    }
  }

  return (
    <main className="min-h-dvh bg-stone-50">
      <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-10">
        <Link
          href="/planner"
          className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "-ml-2")}
        >
          <ArrowLeftIcon />
          Back to planner
        </Link>

        <header className="mt-6">
          <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
            Account
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">Settings</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Manage your profile, plan, and Nunc account.
          </p>
        </header>

        {error ? (
          <div
            role="alert"
            className="mt-6 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            {error}
          </div>
        ) : null}

        <section className="mt-8 rounded-xl border bg-white p-5 sm:p-6">
          <h2 className="text-base font-semibold">Profile</h2>
          <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Name</dt>
              <dd className="mt-1 font-medium">{user.name}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Email</dt>
              <dd className="mt-1 font-medium">{user.email}</dd>
            </div>
          </dl>
          <div className="mt-5 border-t pt-5">
            <Button type="button" variant="outline" onClick={() => void signOut()}>
              <LogOutIcon />
              Sign out
            </Button>
          </div>
        </section>

        <section className="mt-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">Subscription</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {subscription.plan
                  ? `Current plan: ${subscription.plan === "annual_eur" ? "Annual" : "Weekly"}`
                  : "Choose a plan after your no-card trial."}
              </p>
            </div>
            {subscription.hasBillingAccount ? (
              <Button
                type="button"
                variant="outline"
                disabled={portalPending || billingUnavailable}
                onClick={() => void openPortal()}
              >
                <ExternalLinkIcon />
                {portalPending
                  ? "Opening…"
                  : billingUnavailable
                    ? "Billing unavailable"
                    : "Manage billing"}
              </Button>
            ) : null}
          </div>

          <div className="mt-5 grid gap-4 md:grid-cols-2">
            {plans.map((plan) => (
              <PricingCard
                key={plan.key}
                plan={plan}
                selected={subscription.plan === plan.key}
                loading={checkoutPlan === plan.key}
                disabled={
                  billingUnavailable || checkoutPlan !== null || subscription.plan === plan.key
                }
                onSelect={(key) => void startCheckout(key)}
              />
            ))}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            {billingMode === "mock"
              ? "Demo billing is enabled; no payment will be created."
              : billingUnavailable
                ? "Subscriptions are not available yet. No payment can be created."
                : "Secure checkout and tax handling are provided by Stripe Managed Payments."}
          </p>
        </section>

        <section className="mt-10 rounded-xl border border-red-200 bg-white p-5 sm:p-6">
          <h2 className="text-base font-semibold text-red-900">Delete account</h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
            This permanently removes your planner data. An active Stripe subscription is canceled
            before your account is deleted.
          </p>
          <Dialog>
            <DialogTrigger className={cn(buttonVariants({ variant: "destructive" }), "mt-5")}>
              <Trash2Icon />
              Delete my account
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Delete your Nunc account?</DialogTitle>
                <DialogDescription>
                  Your tasks and profile will be permanently removed. This cannot be undone.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose disabled={deleting} className={buttonVariants({ variant: "outline" })}>
                  Keep account
                </DialogClose>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={deleting}
                  onClick={() => void deleteAccount()}
                >
                  {deleting ? "Deleting…" : "Delete permanently"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </section>
      </div>
    </main>
  );
}
