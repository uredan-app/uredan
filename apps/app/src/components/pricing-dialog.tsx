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
} from "@nunc/ui";

const sharedFeatures = [
  "Seven-day planner and Braindump",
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
  onOpenChange: (open: boolean) => void;
  onSelectPlan: (plan: PricingPlanKey) => void | Promise<void>;
};

export function PricingDialog({
  open,
  loadingPlan,
  onOpenChange,
  onSelectPlan
}: PricingDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader className="pr-8">
          <DialogTitle>Keep planning with Nunc</DialogTitle>
          <DialogDescription>
            Your first 3 days are free with no card required. Subscribe whenever you are ready; your
            tasks stay safe if access becomes read-only.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 sm:grid-cols-2">
          {plans.map((plan) => (
            <PricingCard
              key={plan.key}
              plan={plan}
              loading={loadingPlan === plan.key}
              disabled={loadingPlan !== null && loadingPlan !== plan.key}
              onSelect={(key) => void onSelectPlan(key)}
            />
          ))}
        </div>

        <p className="text-center text-xs leading-5 text-muted-foreground">
          Prices include applicable product access. Taxes are calculated during checkout.
          Subscriptions renew until cancelled.
        </p>
      </DialogContent>
    </Dialog>
  );
}
