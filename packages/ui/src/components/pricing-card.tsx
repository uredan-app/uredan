"use client";

import { CheckIcon } from "lucide-react";

import { cn } from "../lib/utils";
import { Badge } from "./badge";
import { Button } from "./button";

export type PricingPlanKey = "weekly_eur" | "annual_eur";

export type PricingPlan = {
  key: PricingPlanKey;
  name: string;
  price: string;
  interval: string;
  description: string;
  weeklyEquivalent?: string;
  billingNote?: string;
  badge?: string;
  features: string[];
};

export type PricingCardProps = {
  plan: PricingPlan;
  selected?: boolean;
  onSelect?: (plan: PricingPlanKey) => void;
  disabled?: boolean;
  loading?: boolean;
  className?: string;
};

function getPlanBillingSummary(plan: PricingPlan): string {
  return [plan.weeklyEquivalent, plan.billingNote].filter(Boolean).join(" · ");
}

function PricingCard({
  plan,
  selected = false,
  onSelect,
  disabled = false,
  loading = false,
  className
}: PricingCardProps) {
  const billingSummary = getPlanBillingSummary(plan);

  return (
    <article
      data-slot="pricing-card"
      data-selected={selected || undefined}
      className={cn(
        "relative flex h-full flex-col rounded-xl border border-border bg-card p-5 text-card-foreground transition-[border-color,box-shadow] data-[selected]:border-border-strong data-[selected]:shadow-[0_0_0_1px_var(--foreground)]",
        className
      )}
    >
      {plan.badge ? <Badge className="absolute right-4 top-4">{plan.badge}</Badge> : null}
      <div className={cn(plan.badge && "pr-24")}>
        <h3 className="text-base font-semibold">{plan.name}</h3>
        <p className="mt-1 text-sm leading-5 text-muted-foreground">{plan.description}</p>
      </div>

      <div className="mt-6">
        <div className="flex items-end gap-1.5">
          <span className="text-3xl font-semibold tracking-tight">{plan.price}</span>
          <span className="pb-1 text-sm text-muted-foreground">{plan.interval}</span>
        </div>
        {billingSummary ? (
          <p className="mt-1.5 min-h-5 text-xs text-muted-foreground">{billingSummary}</p>
        ) : (
          <div className="min-h-5" />
        )}
      </div>

      <ul className="my-6 space-y-2.5 text-sm">
        {plan.features.map((feature) => (
          <li key={feature} className="flex items-start gap-2">
            <CheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-foreground" />
            <span>{feature}</span>
          </li>
        ))}
      </ul>

      <Button
        type="button"
        variant={selected ? "default" : "outline"}
        disabled={disabled || loading}
        onClick={() => onSelect?.(plan.key)}
        className="mt-auto w-full"
      >
        {loading ? "Opening checkout…" : selected ? "Selected" : "Choose plan"}
      </Button>
    </article>
  );
}

export { PricingCard, getPlanBillingSummary };
