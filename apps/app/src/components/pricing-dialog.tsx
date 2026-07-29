"use client";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  PricingCard,
  type PricingPlan,
  type PricingPlanKey
} from "@uredan/ui";

import { AppNotificationToaster } from "./app-notification-toaster";

export const PRICING_DIALOG_NOTIFICATION_TOASTER_ID = "pricing-dialog";

const sharedFeatures = [
  "Weekly planner and Braindump",
  "Unlimited tasks and rollover",
  "Responsive desktop and mobile planning"
];

const plans: PricingPlan[] = [
  {
    key: "weekly_eur",
    name: "Weekly",
    price: "€9.99",
    interval: "/ week",
    description: "Flexible access, renewed each week.",
    billingNote: "Billed weekly",
    features: sharedFeatures
  },
  {
    key: "annual_eur",
    name: "Annual",
    price: "€7.99",
    interval: "/ week",
    description: "The same calm planning rhythm, at the best weekly rate.",
    weeklyEquivalent: "€7.99/week",
    billingNote: "€407.49 billed once yearly",
    badge: "Best value",
    features: sharedFeatures
  }
];

type PricingDialogProps = {
  open: boolean;
  loadingPlan: PricingPlanKey | null;
  billingAvailable: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectPlan: (plan: PricingPlanKey) => void | Promise<void>;
};

export function PricingDialog({
  open,
  loadingPlan,
  billingAvailable,
  onOpenChange,
  onSelectPlan
}: PricingDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl overflow-hidden p-0">
        <div className="pointer-events-none absolute inset-0">
          <AppNotificationToaster
            id={PRICING_DIALOG_NOTIFICATION_TOASTER_ID}
            className="pointer-events-auto"
            position="top-right"
          />
        </div>
        <div className="grid max-h-[min(85vh,48rem)] gap-5 overflow-y-auto p-6">
          <DialogHeader className="pr-8">
            <DialogTitle>
              {billingAvailable ? "Keep planning with Uredan" : "Subscriptions are coming soon"}
            </DialogTitle>
            <DialogDescription>
              {billingAvailable
                ? "Your first 3 days are free with no card required. Subscribe whenever you are ready; your tasks stay safe if access becomes read-only."
                : "Billing is not available yet. Your tasks remain safe and readable while subscription checkout is being prepared."}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 sm:grid-cols-2">
            {plans.map((plan) => (
              <PricingCard
                key={plan.key}
                plan={plan}
                loading={loadingPlan === plan.key}
                disabled={!billingAvailable || (loadingPlan !== null && loadingPlan !== plan.key)}
                onSelect={(key) => void onSelectPlan(key)}
              />
            ))}
          </div>

          <p className="text-center text-xs leading-5 text-muted-foreground">
            {billingAvailable
              ? "Prices include applicable product access. Taxes are calculated during checkout. Subscriptions renew until cancelled."
              : "No payment can be created while billing is unavailable."}
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
