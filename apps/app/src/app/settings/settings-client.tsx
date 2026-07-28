"use client";

import type { BillingMode } from "@/lib/billing-mode";
import { errorMessage } from "@/lib/error-message";
import {
  activatePlannerReplicaSession,
  preparePlannerReplicaForSessionEnd,
  recoverPlannerReplicaSession
} from "@/lib/planner-replica";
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
  InlineError,
  Input,
  PricingCard,
  type PricingPlan,
  type PricingPlanKey,
  buttonVariants,
  cn
} from "@nunc/ui";
import { ArrowLeftIcon, ExternalLinkIcon, Globe2Icon, LogOutIcon, Trash2Icon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useState, useSyncExternalStore } from "react";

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
  user: { id: string; name: string; email: string };
  subscription: {
    plan: PricingPlanKey | null;
    status: string;
    periodEnd: string | null;
    hasBillingAccount: boolean;
  };
  billingMode: BillingMode;
  replicaSessionBinding: string | null;
  timezone: string;
};

function canonicalBrowserTimezone(timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en", { timeZone: timezone }).resolvedOptions().timeZone;
  } catch {
    return timezone;
  }
}

function timezoneOffsetLabel(timezone: string): string {
  try {
    const offset = new Intl.DateTimeFormat("en", {
      timeZone: timezone,
      timeZoneName: "shortOffset"
    })
      .formatToParts(new Date())
      .find((part) => part.type === "timeZoneName")?.value;
    return offset?.replace("GMT", "UTC") ?? "UTC offset unavailable";
  } catch {
    return "UTC offset unavailable";
  }
}

function subscribeToBrowserTimezone(): () => void {
  return () => undefined;
}

function getBrowserTimezone(): string | null {
  const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return detected ? canonicalBrowserTimezone(detected) : null;
}

function getServerTimezone(): null {
  return null;
}

export function SettingsClient({
  user,
  subscription,
  billingMode,
  replicaSessionBinding,
  timezone
}: SettingsClientProps) {
  const router = useRouter();
  const [checkoutPlan, setCheckoutPlan] = useState<PricingPlanKey | null>(null);
  const [portalPending, setPortalPending] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedTimezone, setSavedTimezone] = useState(timezone);
  const [timezoneInput, setTimezoneInput] = useState(timezone);
  const [timezonePending, setTimezonePending] = useState(false);
  const [timezoneError, setTimezoneError] = useState<string | null>(null);
  const [timezoneMessage, setTimezoneMessage] = useState<string | null>(null);
  const [mismatchDismissed, setMismatchDismissed] = useState(false);
  const browserTimezone = useSyncExternalStore(
    subscribeToBrowserTimezone,
    getBrowserTimezone,
    getServerTimezone
  );
  const savedTimezoneOffset = browserTimezone === null ? null : timezoneOffsetLabel(savedTimezone);
  const billingUnavailable = billingMode === "disabled";
  const timezoneMismatch =
    browserTimezone !== null &&
    browserTimezone !== canonicalBrowserTimezone(savedTimezone) &&
    !mismatchDismissed;

  useEffect(() => {
    if (!replicaSessionBinding) return;
    let cancelled = false;
    void activatePlannerReplicaSession(user.id, replicaSessionBinding).catch(() => {
      if (!cancelled) {
        setError("This planner session could not be activated. Reload and try again.");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [replicaSessionBinding, user.id]);

  async function recoverCurrentReplicaSession(): Promise<boolean> {
    if (!replicaSessionBinding) return false;
    try {
      await recoverPlannerReplicaSession(user.id, replicaSessionBinding);
      return true;
    } catch {
      return false;
    }
  }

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
    let localReplicaCleared = false;
    try {
      const result = await preparePlannerReplicaForSessionEnd(user.id, {
        sessionBinding: replicaSessionBinding
      });
      if (result.status === "blocked") {
        throw new Error(
          "Open the planner to finish, review, or discard saved device changes before signing out."
        );
      }
      localReplicaCleared = result.hadReplica || result.fenced;
      await getAuthClient().signOut();
      window.location.assign("/sign-in");
    } catch (signOutError) {
      const message = signOutError instanceof Error ? signOutError.message : "Sign out failed.";
      const recovered = localReplicaCleared && (await recoverCurrentReplicaSession());
      setError(
        recovered
          ? `${message} This device’s saved planner was cleared; reload the planner online to restore server data.`
          : localReplicaCleared
            ? `${message} Sign-out could not be confirmed, so this device’s saved planner remains cleared. Reconnect and try again.`
            : message
      );
    }
  }

  async function deleteAccount() {
    setDeleting(true);
    setDeleteError(null);
    let localReplicaPurged = false;
    try {
      const result = await preparePlannerReplicaForSessionEnd(user.id, {
        discardPending: true,
        sessionBinding: replicaSessionBinding
      });
      localReplicaPurged = result.status === "cleared" && (result.hadReplica || result.fenced);
      const response = await fetch("/api/account", {
        method: "DELETE",
        headers: replicaSessionBinding ? { "content-type": "application/json" } : undefined,
        body: replicaSessionBinding
          ? JSON.stringify({ scopeToken: replicaSessionBinding })
          : undefined
      });
      if (!response.ok) {
        const payload = (await response.json()) as { error?: string };
        throw new Error(payload.error ?? "Account deletion failed.");
      }
      window.location.assign("/sign-in?deleted=1");
    } catch (deleteFailure) {
      const message = errorMessage(deleteFailure, "Account deletion failed.");
      const recovered = localReplicaPurged && (await recoverCurrentReplicaSession());
      setDeleteError(
        recovered
          ? `${message} This device’s saved planner was cleared; open the planner online to restore server data.`
          : localReplicaPurged
            ? `${message} Account deletion could not be confirmed, so this device’s saved planner remains cleared. Reconnect and try again.`
            : message
      );
      setDeleting(false);
    }
  }

  function handleDeleteDialogOpenChange(nextOpen: boolean) {
    if (!nextOpen && deleting) return;
    setDeleteError(null);
    setDeleteDialogOpen(nextOpen);
  }

  async function saveTimezone(nextTimezone = timezoneInput) {
    const candidate = nextTimezone.trim();
    if (!candidate || timezonePending) return;

    setTimezonePending(true);
    setTimezoneError(null);
    setTimezoneMessage(null);
    setTimezoneInput(candidate);

    try {
      const response = await fetch("/api/preferences", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ timezone: candidate })
      });
      const payload = (await response.json()) as { timezone?: string; error?: string };
      if (!response.ok || !payload.timezone) {
        throw new Error(payload.error ?? "The time zone could not be updated.");
      }

      setSavedTimezone(payload.timezone);
      setTimezoneInput(payload.timezone);
      setTimezoneMessage(`Time zone updated to ${payload.timezone}.`);
      setMismatchDismissed(false);
      router.refresh();
    } catch (timezoneUpdateError) {
      setTimezoneError(
        timezoneUpdateError instanceof Error
          ? timezoneUpdateError.message
          : "The time zone could not be updated."
      );
    } finally {
      setTimezonePending(false);
    }
  }

  function submitTimezone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void saveTimezone();
  }

  return (
    <main className="min-h-dvh bg-stone-50">
      <div className="mx-auto max-w-5xl pb-[max(1.5rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-[max(1.5rem,env(safe-area-inset-top))] sm:pb-[max(2.5rem,env(safe-area-inset-bottom))] sm:pl-[max(1.5rem,env(safe-area-inset-left))] sm:pr-[max(1.5rem,env(safe-area-inset-right))] sm:pt-[max(2.5rem,env(safe-area-inset-top))]">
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
            <form onSubmit={submitTimezone} className="max-w-xl">
              <div className="flex items-center gap-2">
                <Globe2Icon className="size-4 text-muted-foreground" aria-hidden="true" />
                <label htmlFor="profile-timezone" className="text-sm font-medium">
                  Time zone
                </label>
              </div>
              <p id="profile-timezone-description" className="mt-1 text-sm text-muted-foreground">
                Controls planner dates, rollover, and the time-based logo. Use an IANA name such as
                Europe/Zagreb.
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Current: <span className="font-mono">{savedTimezone}</span>
                {savedTimezoneOffset ? ` (${savedTimezoneOffset})` : null}
              </p>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <Input
                  id="profile-timezone"
                  value={timezoneInput}
                  onChange={(event) => {
                    setTimezoneInput(event.currentTarget.value);
                    setTimezoneError(null);
                    setTimezoneMessage(null);
                  }}
                  aria-describedby={[
                    "profile-timezone-description",
                    timezoneError ? "profile-timezone-error" : null,
                    timezoneMessage ? "profile-timezone-status" : null
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  aria-invalid={Boolean(timezoneError)}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={100}
                  disabled={timezonePending}
                  className="font-mono"
                />
                <Button
                  type="submit"
                  disabled={
                    timezonePending ||
                    !timezoneInput.trim() ||
                    timezoneInput.trim() === savedTimezone
                  }
                >
                  {timezonePending ? "Saving…" : "Save time zone"}
                </Button>
              </div>
              {timezoneError ? (
                <p id="profile-timezone-error" className="mt-2 text-sm text-red-700" role="alert">
                  {timezoneError}
                </p>
              ) : null}
              {timezoneMessage ? (
                <p
                  id="profile-timezone-status"
                  className="mt-2 text-sm text-muted-foreground"
                  role="status"
                  aria-live="polite"
                >
                  {timezoneMessage}
                </p>
              ) : null}
            </form>

            {timezoneMismatch && browserTimezone ? (
              <aside className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
                <p className="font-medium">Your device time zone differs</p>
                <p className="mt-1 leading-6">
                  This device reports <span className="font-mono">{browserTimezone}</span>, while
                  Nunc uses <span className="font-mono">{savedTimezone}</span>. Your saved setting
                  stays in place unless you choose to update it.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={timezonePending}
                    onClick={() => void saveTimezone(browserTimezone)}
                  >
                    Use device time zone
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={timezonePending}
                    onClick={() => setMismatchDismissed(true)}
                  >
                    Keep saved time zone
                  </Button>
                </div>
              </aside>
            ) : null}
          </div>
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
          <Dialog
            open={deleteDialogOpen}
            onOpenChange={handleDeleteDialogOpenChange}
            dismissible={!deleting}
          >
            <DialogTrigger className={cn(buttonVariants({ variant: "destructive" }), "mt-5")}>
              <Trash2Icon />
              Delete my account
            </DialogTrigger>
            <DialogContent closeButtonDisabled={deleting}>
              <DialogHeader>
                <DialogTitle>Delete your Nunc account?</DialogTitle>
                <DialogDescription>
                  Your tasks and profile will be permanently removed. This cannot be undone.
                </DialogDescription>
              </DialogHeader>
              {deleteError ? <InlineError>{deleteError}</InlineError> : null}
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
